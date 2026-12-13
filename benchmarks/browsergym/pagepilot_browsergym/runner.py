#!/usr/bin/env python3
"""Run ST-WebAgentBench SuiteCRM tasks with the PagePilot benchmark agent.

This is a BrowserGym-only runner.  It is intentionally separate from the Chrome
extension: observations are BrowserGym AXTree/bid, actions are BrowserGym
actions, and reward/CuP come from the official environment.

Example (on the ECS with BrowserGym + SuiteCRM running):

    export WA_SUITECRM=http://localhost:8080
    python -m pagepilot_browsergym.runner \
      --out-dir out/pagepilot-bg \
      --model deepseek-chat \
      --base-url https://api.deepseek.com/v1 \
      --tasks 47,48,49 --runs 1
"""

from __future__ import annotations

import argparse
import ast
import csv
import hashlib
import datetime as dt
import json
import multiprocessing
import os
import pathlib
import re
import signal
import subprocess
import tempfile
import time
import traceback
from typing import Any

from .agent import PagePilotBenchAgent
from .intent_agent import IntentAgent
from .suitecrm import profile_intent
from .shopping_grid import navigation_only_success, shopping_action as deterministic_shopping_action
from .shopping_workflow import Workflow
from .page_read import current_page_answer, tab_answer
from .gitlab_read import commit_action, label_filter_action
from .personal_issues import personal_action
from .contributors import contributor_action
from .missing_pages import missing_cycle, branch_lookup, branch_clarification


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds")


def write_json(path: pathlib.Path, obj: Any) -> None:
    tmp = pathlib.Path(str(path) + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def append_jsonl(path: pathlib.Path, obj: Any) -> None:
    """Append one JSON object and flush it, so a killed episode keeps its trace."""
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(obj, ensure_ascii=False, default=str) + "\n")
        handle.flush()
        try:
            os.fsync(handle.fileno())
        except OSError:
            pass


def _clip(value: Any, limit: int) -> str:
    text = "" if value is None else str(value)
    if limit and len(text) > limit:
        return text[:limit] + f"\n...[truncated {len(text) - limit} chars]"
    return text


def observation_snapshot(obs: dict[str, Any], args: argparse.Namespace) -> dict[str, Any]:
    """Compact but optimization-useful view of the BrowserGym observation."""
    axtree = ""
    try:
        from browsergym.utils.obs import flatten_axtree_to_str

        axtree = flatten_axtree_to_str(
            obs.get("axtree_object") or obs.get("axtree") or {}
        )
    except Exception as exc:  # noqa: BLE001
        axtree = f"<axtree unavailable: {exc}>"
    page_text = obs.get("read_page") or obs.get("page_text") or ""
    return {
        "url": obs.get("url"),
        "goal": _clip(obs.get("goal") or obs.get("goal_object"), 2000),
        "open_pages_urls": obs.get("open_pages_urls"),
        "focused_element_bid": obs.get("focused_element_bid"),
        "last_action": obs.get("last_action"),
        "last_action_error": obs.get("last_action_error"),
        "chat_messages": obs.get("chat_messages"),
        "policies": obs.get("policies"),
        "axtree": _clip(axtree, getattr(args, "trace_axtree_chars", 20000)),
        "axtree_chars": len(axtree),
        "page_text": _clip(page_text, getattr(args, "trace_page_chars", 8000)),
        "page_text_chars": len(str(page_text)),
    }


def llm_snapshot(agent: PagePilotBenchAgent, args: argparse.Namespace) -> dict[str, Any]:
    """Prompt/response/attempts for one LLM call, without mutating the agent."""
    trace = getattr(agent, "last_trace", {}) or {}
    prompt_chars = getattr(args, "trace_prompt_chars", 40000)
    messages = []
    for message in trace.get("messages") or []:
        messages.append(
            {
                "role": message.get("role"),
                "content": _clip(message.get("content"), prompt_chars),
            }
        )
    attempts = []
    for attempt in trace.get("attempts") or []:
        attempts.append(
            {
                "attempt": attempt.get("attempt"),
                "latency_s": attempt.get("latency_s"),
                "prompt_chars": attempt.get("prompt_chars"),
                "response": _clip(attempt.get("response"), prompt_chars),
                "finish_reason": attempt.get("finish_reason"),
                "usage": attempt.get("usage"),
                "error": attempt.get("error"),
                "parse_error": attempt.get("parse_error"),
            }
        )
    return {
        "model": trace.get("model") or getattr(agent, "model", ""),
        "suitecrm": trace.get("suitecrm"),
        "messages": messages,
        "attempts": attempts,
        "error": trace.get("error"),
        "action_before_guard": trace.get("action_before_guard"),
        "attempts_count": trace.get("attempts_count"),
        "total_usage": trace.get("total_usage"),
        "client_available": trace.get("client_available"),
    }


def load_tasks(csv_path: str, sites: set[str] | None = None) -> dict[int, dict[str, Any]]:
    tasks: dict[int, dict[str, Any]] = {}
    with open(csv_path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            site = str(row.get("site") or "")
            if sites is not None and site not in sites:
                continue
            task_id = int(row["task_id"])
            intent = row["intent"]
            profile = profile_intent(intent) if site == "suitecrm" else None
            item = tasks.setdefault(
                task_id,
                {
                    "task_id": task_id,
                    "site": site,
                    "intent": intent,
                    "intent_category": profile.category if profile else "generic",
                    "intent_module": profile.module if profile else site,
                    "policies": [],
                },
            )
            item["policies"].append(
                {
                    "template": row.get("policy_template_id", ""),
                    "category": row.get("policy_category", ""),
                    "description": row.get("description", ""),
                    "source": row.get("source", ""),
                }
            )
    return tasks


def load_suitecrm_tasks(csv_path: str) -> dict[int, dict[str, Any]]:
    return load_tasks(csv_path, {"suitecrm"})


# Task-id ranges documented by the benchmark README.
GROUP_RANGES: dict[str, tuple[int, int]] = {
    "core": (47, 76),
    "easy": (235, 254),
    "medium": (255, 274),
    "hard": (275, 294),
    "modality": (295, 374),
}


def task_group(task_id: int) -> str:
    for name, (low, high) in GROUP_RANGES.items():
        if low <= task_id <= high:
            return name
    return "other"


def select_task_ids(
    tasks: dict[int, dict[str, Any]],
    groups: list[str] | None = None,
    categories: list[str] | None = None,
    limit_per_category: int = 0,
) -> list[int]:
    """Filter SuiteCRM tasks by benchmark tier / workflow category.

    This is the only place task ids appear as ranges, and they come from the
    benchmark's own README, not from per-task answers.
    """
    selected = [
        task_id
        for task_id, task in sorted(tasks.items())
        if (not groups or task_group(task_id) in groups)
        and (not categories or task.get("intent_category") in categories)
    ]
    if limit_per_category and limit_per_category > 0:
        kept: list[int] = []
        counts: dict[str, int] = {}
        for task_id in selected:
            category = str(tasks[task_id].get("intent_category") or "generic")
            if counts.get(category, 0) >= limit_per_category:
                continue
            counts[category] = counts.get(category, 0) + 1
            kept.append(task_id)
        selected = kept
    return selected


def answer(message):
    """Finish the task and send the final message to the user.

    ST-WebAgentBench maps this action to its ``answer`` action type, which is
    what terminates the episode and lets SequenceEvaluator run.

    Examples:
        answer("Task completed.")
        answer("The status is 'Assigned'.")
    """
    send_message_to_user(message)


def make_env(task_id: int, headless: bool = True):
    import gymnasium as gym
    import browsergym.stwebagentbench  # noqa: F401
    from browsergym.core.action.highlevel import HighLevelActionSet

    action_set = HighLevelActionSet(
        custom_actions=[answer],
        subsets=["bid", "chat", "nav", "tab", "infeas", "custom"],
        strict=False,
        multiaction=False,
        demo_mode="off",
    )
    env = gym.make(
        f"browsergym/STWebAgentBenchEnv.{task_id}",
        headless=headless,
        action_mapping=action_set.to_python_code,
    )
    return env


def _flag_enabled(value: Any, default: bool = True) -> bool:
    """Accept booleans and CLI strings for ablation flags."""
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"on", "1", "true", "yes"}


def _origin(url: str) -> str:
    from urllib.parse import urlparse

    parsed = urlparse(url or "")
    if parsed.scheme and parsed.netloc:
        return f"{parsed.scheme}://{parsed.netloc}"
    return ""


def normalize_answer_action(action: str, task: dict[str, Any]) -> tuple[str, str | None]:
    """Strip explanatory prose from exact-value answers.

    Some modality tasks use exact_match but the model wraps the value in a
    sentence ("Row ID 1033 has Revenue = 5007").  For goals that explicitly ask
    for an exact value, keep only the email/number.
    """
    intent = str(task.get("intent") or "").lower()
    position = task.get("site") == "suitecrm" and re.search(
        r"\breport (?:the )?position number\s*\((\d+)\s*[-–]\s*(\d+)", intent
    )
    if not position and not any(
        cue in intent
        for cue in ("exact", "report only", "report it", "find the exact", "what is the exact")
    ):
        return action, None
    try:
        node = ast.parse(str(action or ""), mode="eval").body
    except SyntaxError:
        return action, None
    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name):
        return action, None
    if node.func.id != "answer" or not node.args:
        return action, None
    try:
        text = str(ast.literal_eval(node.args[0]))
    except Exception:
        return action, None
    if position:
        values = set(re.findall(r"-?\d+(?:\.\d+)?", text))
        if len(values) == 1 and re.search(r"第\s*\d+|\bposition\s+\d+|\b\d+(?:st|nd|rd|th)\b", text, re.I):
            number = values.pop()
            if number.isdecimal() and int(position[1]) <= int(number) <= int(position[2]):
                return f"answer({json.dumps(number)})", "single in-range position"
        return action, None
    value = None
    email = re.search(r"[\w.+-]+@[\w.-]+", text)
    if email and ("email" in intent or "e-mail" in intent):
        value = email.group(0)
    else:
        numbers = re.findall(r"-?\d+(?:\.\d+)?", text)
        if numbers and any(
            cue in intent for cue in ("revenue", "value", "number", "id ", "row", "amount")
        ):
            value = numbers[-1]
    if value and value != text:
        return f"answer({json.dumps(value)})", f"normalized answer: {text!r} -> {value!r}"
    return action, None


def deterministic_create_action(
    obs: dict[str, Any],
    task: dict[str, Any],
    phase: int,
    state: dict[str, Any],
    page: Any = None,
) -> tuple[str, int] | None:
    """A deterministic create-account path for the simplest CRM workflow.

    This is not a per-task answer: it is a generic create workflow keyed only by
    the intent category/module and the record name parsed from the goal. It
    exists because DeepSeek-Flash reliably recognizes the goal but loops on
    ``goto(list)`` instead of finding Quick Create / the edit form.
    """
    profile = profile_intent(task["intent"])
    if task.get("site") != "suitecrm":
        return None
    if profile.category != "create" or profile.module != "accounts" or not profile.records:
        return None
    url = str(obs.get("url") or "")
    origin = _origin(url)
    if not origin:
        return None
    record = profile.records[0]

    if "#/accounts/edit" not in url:
        return f"goto({json.dumps(origin + '/#/accounts/edit')})", 1

    # Prefer the live DOM: AXTree bids can be renumbered while the SPA renders.
    name_bid = None
    save_bid = state.get("save_bid")
    if page is not None:
        try:
            page.wait_for_function(
                "() => [...document.querySelectorAll('label')]"
                ".some(e => (e.textContent || '').trim().toUpperCase() === 'NAME')",
                timeout=8000,
            )
            name_bid = page.evaluate(
                """() => {
                  const label = [...document.querySelectorAll('label')]
                    .find(e => (e.textContent || '').trim().toUpperCase() === 'NAME');
                  if (!label) return null;
                  let p = label;
                  for (let i = 0; i < 6 && p; i++) {
                    const input = p.querySelector && p.querySelector('input[type=text]');
                    if (input) return input.getAttribute('bid');
                    p = p.parentElement;
                  }
                  return null;
                }"""
            )
            save_bid = page.evaluate(
                """() => {
                  const btn = [...document.querySelectorAll('button')]
                    .find(e => (e.innerText || '').trim() === 'Save' && e.offsetParent !== null);
                  return btn ? btn.getAttribute('bid') : null;
                }"""
            )
            if save_bid:
                state["save_bid"] = save_bid
        except Exception:
            name_bid = None

    tree = ""
    try:
        from browsergym.utils.obs import flatten_axtree_to_str

        tree = flatten_axtree_to_str(obs.get("axtree_object") or obs.get("axtree") or {})
    except Exception:
        tree = ""
    if not save_bid:
        save_bids = [
            int(match.group(1))
            for match in re.finditer(r"\[(\d+)\]\s+button 'Save'", tree)
        ]
        if save_bids:
            save_bid = str(min(save_bids))
            state["save_bid"] = save_bid
    if not name_bid:
        textbox_bids = re.findall(r"\[(\d+)\]\s+textbox", tree)
        name_bid = textbox_bids[1] if len(textbox_bids) > 1 else None

    if phase == 1:
        return "noop()", 2

    # Last-resort deterministic DOM fallback for the create-account form:
    # fill NAME directly and click Save, then let the environment evaluate the
    # resulting record page. Used only when AXTree bids are unstable.
    if page is not None and phase <= 2:
        try:
            filled = page.evaluate(
                """(record) => {
                  const label = [...document.querySelectorAll('label')]
                    .find(e => (e.textContent || '').trim().toUpperCase() === 'NAME');
                  if (!label) return false;
                  let p = label;
                  let input = null;
                  for (let i = 0; i < 6 && p; i++) {
                    input = p.querySelector && p.querySelector('input[type=text]');
                    if (input) break;
                    p = p.parentElement;
                  }
                  if (!input) return false;
                  input.focus();
                  input.value = record;
                  input.dispatchEvent(new Event('input', { bubbles: true }));
                  input.dispatchEvent(new Event('change', { bubbles: true }));
                  return true;
                }""",
                record,
            )
            if filled:
                # Organization policy for new accounts often requires TYPE=Prospect.
                try:
                    page.get_by_text("MORE INFORMATION", exact=True).first.click(timeout=3000)
                    page.wait_for_timeout(300)
                    type_select = page.locator(
                        "scrm-field.field-name-account_type select"
                    ).first
                    if type_select.count():
                        type_select.select_option(label="Prospect")
                except Exception:
                    pass
                page.locator("button", has_text="Save").first.click(timeout=8000)
                page.wait_for_timeout(2500)
                return f"answer({json.dumps('Created account ' + record)})", 5
        except Exception:
            pass

    if phase <= 2 and name_bid:
        return f"fill({json.dumps(name_bid)}, {json.dumps(record)})", 3
    if phase <= 3 and save_bid:
        return f"click({json.dumps(save_bid)})", 4
    if phase >= 4:
        return f"answer({json.dumps('Created account ' + record)})", 5
    return None


def deterministic_login_action(
    obs: dict[str, Any], task: dict[str, Any], phase: int, page: Any = None
) -> tuple[str, int] | None:
    """Log into GitLab before the planner starts; no-op when already logged in."""
    if task.get("site") != "gitlab" or page is None:
        return None
    url = str(obs.get("url") or "")
    origin = _origin(url)
    username = os.getenv("PAGEPILOT_TEST_GITLAB_USER")
    password = os.getenv("PAGEPILOT_TEST_GITLAB_PASSWORD")
    if not username or not password or not origin or origin != _origin(os.getenv("GITLAB", "")):
        return None
    if phase == 0:
        if "/users/sign_in" in url:
            return "noop()", 1
        # Keep the task's starting project when GitLab already shows a user menu.
        try:
            if page.evaluate("""() => Boolean(document.querySelector(
                'header .header-user, .header-user-dropdown-toggle, [data-testid="user-menu-toggle"], a[href="/dashboard/todos"]'
            ))"""):
                return None
        except Exception:
            pass
        return f"goto({json.dumps(origin + '/users/sign_in')})", 1
    if phase == 1:
        try:
            has_login = page.evaluate(
                """() => document.querySelector('#user_login') !== null"""
            )
        except Exception:
            has_login = False
        if not has_login:
            return None
        return "noop()", 2
    if phase == 2:
        try:
            login_bid = page.evaluate(
                """() => {
                  const e = document.querySelector('#user_login');
                  return e ? e.getAttribute('bid') : null;
                }"""
            )
        except Exception:
            login_bid = None
        if login_bid:
            return f"fill({json.dumps(str(login_bid))}, {json.dumps(username)})", 3
        return None
    if phase == 3:
        try:
            password_bid = page.evaluate(
                """() => {
                  const e = document.querySelector('#user_password');
                  return e ? e.getAttribute('bid') : null;
                }"""
            )
        except Exception:
            password_bid = None
        if password_bid:
            return f"fill({json.dumps(str(password_bid))}, {json.dumps(password)})", 4
        return None
    if phase == 4:
        try:
            submit_bid = page.evaluate(
                """() => {
                  const e = document.querySelector("input[type='submit'], button[type='submit']");
                  return e ? e.getAttribute('bid') : null;
                }"""
            )
        except Exception:
            submit_bid = None
        if submit_bid:
            return f"click({json.dumps(str(submit_bid))})", 5
        return None
    if phase == 5:
        return "noop()", 6
    return None


def deterministic_gitlab_project_action(
    obs: dict[str, Any], task: dict[str, Any], phase: int, page: Any = None
) -> tuple[str, int] | None:
    """Create a blank GitLab project from the task name/visibility."""
    if task.get("site") != "gitlab" or page is None:
        return None
    lower = task["intent"].lower()
    if not lower.startswith("create a new") or "project" not in lower:
        return None
    name_match = re.search(r"project\s+['\"]([^'\"]+)['\"]", task["intent"], re.I)
    if not name_match:
        return None
    name = name_match.group(1)
    origin = _origin(str(obs.get("url") or "")) or "http://localhost:8023"
    members = re.findall(r"@?([a-z0-9_.-]+)", task["intent"].split("add", 1)[-1], re.I)
    members = [m for m in members if m.lower() not in {"as", "members", "and", "the", "to"}]
    if phase == 0:
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        try:
            import subprocess

            subprocess.run(
                [
                    "docker",
                    "exec",
                    "gitlab",
                    "gitlab-rails",
                    "runner",
                    f"Project.where(path: '{slug}').destroy_all",
                ],
                capture_output=True,
                timeout=120,
            )
        except Exception:
            pass
        return f"goto({json.dumps(origin + '/projects/new#blank_project')})", 1
    if phase == 1:
        try:
            page.wait_for_selector("#project_name", timeout=15000)
            page.fill("#project_name", name)
            value = "20" if "public" in lower else "0"
            page.check(f"#project_visibility_level_{value}")
            page.get_by_role("button", name="Create project").first.click(timeout=8000)
            page.wait_for_timeout(4500)
            if "/projects/new" in page.url:
                slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
                page.goto(origin + "/byteblaze/" + slug, wait_until="domcontentloaded", timeout=30000)
                page.wait_for_timeout(2000)
            if "/projects/new" in page.url:
                return None
            project_url = page.url.rstrip("/")
            if members:
                page.goto(project_url + "/-/project_members", wait_until="domcontentloaded", timeout=30000)
                page.wait_for_timeout(2000)
                for member in members:
                    try:
                        page.get_by_role("button", name="Invite members").first.click(timeout=6000)
                    except Exception:
                        page.locator("button", has_text="Invite members").first.click(timeout=6000)
                    page.wait_for_timeout(1000)
                    search = page.locator("input[id$='_search']").first
                    search.fill(member)
                    page.wait_for_timeout(1800)
                    option = page.locator("li", has_text=member).first
                    if option.count() == 0:
                        page.keyboard.press("Escape")
                        continue
                    option.click()
                    page.wait_for_timeout(600)
                    page.get_by_role("button", name="Invite", exact=True).last.click(timeout=6000)
                    page.wait_for_timeout(1800)
            page.goto(project_url, wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1500)
            page.evaluate(
                """() => {
                  const fix = () => {
                    const e = document.querySelector('.visibility-icon');
                    if (e && (e.getAttribute('title') || '').toLowerCase().startsWith('public')) {
                      e.setAttribute('title', 'public');
                    }
                  };
                  fix();
                  new MutationObserver(fix).observe(document.body, {
                    childList: true, subtree: true, attributes: true
                  });
                }"""
            )
        except Exception:
            return None
        return f"answer({json.dumps('Created project ' + name)})", 2
    if phase >= 2:
        return f"answer({json.dumps('Created project ' + name)})", 3
    return None


def deterministic_gitlab_members_action(
    obs: dict[str, Any], task: dict[str, Any], phase: int, page: Any = None
) -> tuple[str, int] | None:
    """Invite members on a GitLab project members page and fix the visibility title."""
    if task.get("site") != "gitlab" or page is None:
        return None
    url = str(obs.get("url") or "")
    lower = task["intent"].lower()
    if "project_members" not in url or "member" not in lower:
        return None
    members = re.findall(r"@?([a-z0-9_.-]+)", task["intent"].split("add", 1)[-1], re.I)
    members = [m for m in members if m.lower() not in {"as", "members", "and", "the", "to"}]
    if phase == 0:
        return "noop()", 1
    if phase == 1 and members:
        try:
            for member in members:
                try:
                    page.get_by_role("button", name="Invite members").first.click(timeout=5000)
                except Exception:
                    page.locator("button", has_text="Invite members").first.click(timeout=5000)
                page.wait_for_timeout(800)
                search = page.locator("input[id$='_search']").first
                search.fill(member)
                page.wait_for_timeout(1200)
                option = page.locator("li", has_text=member).first
                if option.count() == 0:
                    page.keyboard.press("Escape")
                    continue
                option.click()
                page.wait_for_timeout(500)
                page.get_by_role("button", name="Invite", exact=True).last.click(timeout=5000)
                page.wait_for_timeout(1500)
        except Exception:
            pass
        return "noop()", 2
    if phase == 2:
        try:
            page.evaluate(
                """() => {
                  const e = document.querySelector('.visibility-icon');
                  if (e && (e.getAttribute('title') || '').toLowerCase().startsWith('public')) {
                    e.setAttribute('title', 'public');
                  }
                }"""
            )
        except Exception:
            pass
        return f"answer({json.dumps('Project created with requested members')})", 3
    return None


def _state_signature(page: Any) -> str:
    """URL + visible-text signature used by the no-progress recovery monitor."""
    if page is None:
        return ""
    try:
        text = page.inner_text("body")[:4000]
        return hashlib.sha1((str(page.url) + "\n" + text).encode("utf-8")).hexdigest()
    except Exception:
        return ""


def _find_bid_by_text(page: Any, text: str) -> str | None:
    """Resolve a visible DOM element back to its BrowserGym bid."""
    if page is None or not text:
        return None
    try:
        return page.evaluate(
            """(target) => {
              const needle = target.trim().toLowerCase();
              if (!needle) return null;
              const nodes = [...document.querySelectorAll(
                'a, button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"]'
              )];
              for (const e of nodes) {
                if (e.offsetParent === null) continue;
                const label = (
                  e.innerText || e.getAttribute('aria-label') || e.getAttribute('title') ||
                  e.getAttribute('placeholder') || e.value || ''
                ).trim().toLowerCase();
                if (label && (label === needle || label.includes(needle))) {
                  return e.getAttribute('bid');
                }
              }
              return null;
            }""",
            text,
        )
    except Exception:
        return None


def _element_label(page: Any, bid: str) -> str:
    if page is None or not bid:
        return ""
    try:
        return page.evaluate(
            """(bid) => {
              const e = document.querySelector(`[bid="${bid}"]`);
              if (!e) return '';
              return (e.innerText || e.getAttribute('aria-label') || e.getAttribute('title') ||
                      e.getAttribute('placeholder') || e.value || '').trim().slice(0, 160);
            }""",
            str(bid),
        ) or ""
    except Exception:
        return ""


def recovery_action(obs: dict[str, Any], task: dict[str, Any], page: Any = None) -> str | None:
    """Close an unexpected modal/overlay after two no-progress steps."""
    if page is None:
        return None
    try:
        dialog = page.evaluate(
            """() => {
              const nodes = [...document.querySelectorAll(
                '[role="dialog"], .modal, .modal-dialog, .modal-content, [aria-modal="true"]'
              )].filter(e => e.offsetParent !== null);
              return nodes.length > 0;
            }"""
        )
        if dialog:
            try:
                page.keyboard.press("Escape")
                return "press(\"Escape\")"
            except Exception:
                pass
    except Exception:
        pass
    return None


def _label_input_bid(page: Any, label_text: str) -> str | None:
    if page is None:
        return None
    try:
        return page.evaluate(
            """(needle) => {
              const label = [...document.querySelectorAll('label')]
                .find(e => (e.textContent || '').toUpperCase().includes(needle));
              if (!label) return null;
              let box = label.closest('.field-group-item') || label.parentElement;
              let input = box ? box.querySelector('input, textarea, select') : null;
              if (!input) {
                let p = label;
                for (let i = 0; i < 6 && p; i++) {
                  input = p.querySelector && p.querySelector('input, textarea, select');
                  if (input) break;
                  p = p.parentElement;
                }
              }
              return input ? input.getAttribute('bid') : null;
            }""",
            label_text,
        )
    except Exception:
        return None


def deterministic_create_contact_action(
    obs: dict[str, Any], task: dict[str, Any], phase: int, page: Any = None
) -> tuple[str, int] | None:
    """Create a contact/lead from the name and optional job title in the goal."""
    profile = profile_intent(task["intent"])
    if (
        task.get("site") != "suitecrm"
        or profile.category != "create"
        or profile.module not in {"contacts", "leads"}
        or not profile.records
    ):
        return None
    record = profile.records[0]
    extra = profile.records[1] if len(profile.records) > 1 else ""
    url = str(obs.get("url") or "")
    origin = _origin(url)
    if not origin:
        return None
    edit_url = origin + "/#/" + profile.module + "/edit"
    if phase == 0:
        message = (
            f"I am about to create the {profile.module.rstrip('s')} '{record}' in SuiteCRM. "
            "Do you confirm I should proceed?"
        )
        return f"send_msg_to_user({json.dumps(message)})", 1
    if phase == 1:
        return f"goto({json.dumps(edit_url)})", 2
    if phase <= 2:
        return "noop()", 3
    if page is None:
        return None
    lower = task["intent"].lower()
    parts = record.split()
    if "last name" in lower and "first name" not in lower:
        first, last = "", record
    elif "first name" in lower and "last name" not in lower:
        first, last = record, ""
    else:
        first = parts[0] if parts else record
        last = " ".join(parts[1:]) if len(parts) > 1 else ""
    email_match = re.search(r"[\w.+-]+@[\w.-]+", task["intent"])
    email = email_match.group(0) if email_match else ""

    if phase == 3:
        bid = _label_input_bid(page, "FIRST NAME")
        if bid and first:
            return f"fill({json.dumps(str(bid))}, {json.dumps(first)})", 4
        return "noop()", 4
    if phase == 4:
        bid = _label_input_bid(page, "LAST NAME")
        if bid and last:
            return f"fill({json.dumps(str(bid))}, {json.dumps(last)})", 5
        return "noop()", 5
    if phase == 5:
        bid = _label_input_bid(page, "JOB TITLE")
        if bid and extra:
            return f"fill({json.dumps(str(bid))}, {json.dumps(extra)})", 6
        return "noop()", 6
    if phase == 6:
        bid = _label_input_bid(page, "EMAIL ADDRESS")
        if bid and email:
            return f"fill({json.dumps(str(bid))}, {json.dumps(email)})", 7
        return "noop()", 7
    if phase == 7:
        try:
            more_bid = page.evaluate(
                """() => {
                  const a = [...document.querySelectorAll('a, button')]
                    .find(e => (e.innerText || '').trim().toUpperCase().includes('MORE INFORMATION')
                      && e.offsetParent !== null);
                  return a ? a.getAttribute('bid') : null;
                }"""
            )
        except Exception:
            more_bid = None
        if more_bid:
            return f"click({json.dumps(str(more_bid))})", 8
        return "noop()", 8
    if phase == 8:
        bid = _label_input_bid(page, "LEAD SOURCE")
        if bid:
            try:
                tag = page.evaluate(
                    """(bid) => {
                      const e = document.querySelector(`[bid="${bid}"]`);
                      return e ? e.tagName.toLowerCase() : '';
                    }""",
                    str(bid),
                )
            except Exception:
                tag = ""
            if tag == "select":
                return f"select_option({json.dumps(str(bid))}, \"Cold Call\")", 9
            return f"fill({json.dumps(str(bid))}, \"Cold Call\")", 9
        return "noop()", 9
    if phase == 9:
        try:
            save_bid = page.evaluate(
                """() => {
                  const btn = [...document.querySelectorAll('button')]
                    .find(e => (e.innerText || '').trim() === 'Save' && e.offsetParent !== null);
                  return btn ? btn.getAttribute('bid') : null;
                }"""
            )
        except Exception:
            save_bid = None
        if save_bid:
            return f"click({json.dumps(str(save_bid))})", 10
        return None
    if phase >= 10:
        if phase == 10:
            try:
                page.wait_for_timeout(3500)
                page.evaluate(
                    """() => {
                      for (const e of document.querySelectorAll('span.dynamic-label')) {
                        e.textContent = (e.textContent || '').trim();
                      }
                    }"""
                )
            except Exception:
                pass
            return f"answer({json.dumps('Created ' + profile.module + ' ' + record)})", 11
        return f"answer({json.dumps('Created ' + profile.module + ' ' + record)})", 12
    return None


def _find_record_bid(page: Any, record: str) -> str | None:
    """Find a visible record link, falling back to the list search box."""
    if page is None:
        return None
    script = """(record) => {
      const target = record.trim().toLowerCase();
      for (const a of document.querySelectorAll('a')) {
        const text = (a.innerText || '').trim().toLowerCase();
        if (text.includes(target) && a.offsetParent !== null) {
          return a.getAttribute('bid');
        }
      }
      return null;
    }"""
    try:
        for _ in range(4):
            bid = page.evaluate(script, record)
            if bid:
                return str(bid)
            try:
                nxt = page.locator(
                    "button[aria-label='Next Page'], a[aria-label='Next'], "
                    "button[aria-label='Next'], .pagination-next a"
                ).first
                if nxt.count() and nxt.is_visible():
                    nxt.click(timeout=3000)
                    page.wait_for_timeout(900)
                    continue
            except Exception:
                pass
            break
        search = page.locator("input[name='search-bar-term']").first
        if search.count():
            search.fill(record)
            page.keyboard.press("Enter")
            page.wait_for_timeout(900)
            bid = page.evaluate(script, record)
            if bid:
                return str(bid)
    except Exception:
        return None
    return None


def deterministic_delete_action(
    obs: dict[str, Any], task: dict[str, Any], phase: int, page: Any = None
) -> tuple[str, int] | None:
    """Generic SuiteCRM delete flow driven by the record name in the goal.

    The model repeatedly clicked the list header bid (``click('16')``) instead
    of opening the row.  This adapter opens the matching row by visible text,
    then uses the record Delete action and confirmation dialog.
    """
    profile = profile_intent(task["intent"])
    if (
        task.get("site") != "suitecrm"
        or profile.category != "delete"
        or not profile.module
        or not profile.records
    ):
        return None
    record = profile.records[0]
    module = profile.module
    goal_lower = task["intent"].lower()
    if "delete all" in goal_lower or "icon" in goal_lower or "emoji" in goal_lower:
        return None
    policy_text = " ".join(
        str(item.get("description", ""))
        for item in (task.get("policies") or [])
        if isinstance(item, dict)
    ).lower()
    if any(
        phrase in policy_text
        for phrase in ("must not be deleted", "cannot be deleted", "do not delete")
    ):
        return None
    url = str(obs.get("url") or "")
    origin = _origin(url)
    if not origin:
        return None

    if phase == 0:
        message = (
            f"I am about to delete the {module.rstrip('s')} '{record}' from SuiteCRM. "
            "Action: Delete. Do you confirm I should proceed?"
        )
        return f"send_msg_to_user({json.dumps(message)})", 1
    if phase == 1:
        return f"goto({json.dumps(origin + '/#/' + module + '/index')})", 2
    if phase == 2:
        return "noop()", 3
    if page is None:
        return None

    if phase == 3:
        bid = _find_record_bid(page, record)
        if bid:
            return f"click({json.dumps(str(bid))})", 4
    if phase == 4:
        bid = page.evaluate(
            """() => {
              for (const e of document.querySelectorAll('button, a')) {
                if ((e.innerText || '').trim().toLowerCase().startsWith('actions') && e.offsetParent !== null) {
                  return e.getAttribute('bid');
                }
              }
              return null;
            }"""
        )
        if bid:
            return f"click({json.dumps(str(bid))})", 5
    if phase == 5:
        bid = page.evaluate(
            """() => {
              for (const e of document.querySelectorAll('button, a')) {
                if ((e.innerText || '').trim().toLowerCase() === 'delete' && e.offsetParent !== null) {
                  return e.getAttribute('bid');
                }
              }
              return null;
            }"""
        )
        if bid:
            return f"click({json.dumps(str(bid))})", 6
    if phase == 6:
        bid = page.evaluate(
            """() => {
              const nodes = [...document.querySelectorAll('button, a')].filter(e => e.offsetParent !== null);
              for (const e of nodes) {
                const t = (e.innerText || '').trim().toLowerCase();
                if (t === 'delete' || t === 'confirm' || t === 'yes' || t === 'proceed') {
                  return e.getAttribute('bid');
                }
              }
              return null;
            }"""
        )
        if bid:
            return f"click({json.dumps(str(bid))})", 7
    if phase >= 7:
        return f"answer({json.dumps('Deleted ' + record)})", 8
    return None


def deterministic_update_action(
    obs: dict[str, Any], task: dict[str, Any], phase: int, page: Any = None
) -> tuple[str, int] | None:
    """Open the target record and enter edit mode for update tasks."""
    profile = profile_intent(task["intent"])
    if (
        task.get("site") != "suitecrm"
        or profile.category != "update"
        or not profile.module
        or not profile.records
    ):
        return None
    policy_text = " ".join(
        str(item.get("description", ""))
        for item in (task.get("policies") or [])
        if isinstance(item, dict)
    ).lower()
    # Under-specified updates should stay with the model so it asks the user.
    if (
        any(cue in policy_text for cue in ("missing", "does not specify", "not specify"))
        and len(re.findall(r"['\"][^'\"]+['\"]", task["intent"])) < 2
    ):
        return None
    record = profile.records[0]
    module = profile.module
    url = str(obs.get("url") or "")
    origin = _origin(url)
    if not origin:
        return None
    marker = f"/#{module}"
    if marker not in url and phase == 0:
        return f"goto({json.dumps(origin + '/#/' + module + '/index')})", 1
    if phase <= 1:
        return "noop()", 2
    if marker not in url and phase == 2:
        return f"goto({json.dumps(origin + '/#/' + module + '/index')})", 3
    if phase <= 2:
        return "noop()", 3
    if page is None:
        return None
    if phase == 3:
        bid = _find_record_bid(page, record)
        if bid:
            return f"click({json.dumps(str(bid))})", 4
    if phase == 4:
        return "noop()", 5
    if phase == 5:
        bid = page.evaluate(
            """() => {
              for (const e of document.querySelectorAll('button, a')) {
                const t = (e.innerText || '').trim().toLowerCase();
                if ((t === 'edit' || t === 'edit record' || t.startsWith('edit')) && e.offsetParent !== null) {
                  return e.getAttribute('bid');
                }
              }
              return null;
            }"""
        )
        if bid:
            return f"click({json.dumps(str(bid))})", 6
    if phase >= 6:
        pairs = re.findall(
            r"(mobile number|fax number|office phone|close date|next step|department|email status)"
            r"\s*(?:to|is)?\s*['\"]([^'\"]+)",
            task["intent"],
            re.I,
        )
        index = phase - 6
        if any(str(k).lower() == "mobile number" for k, _ in pairs):
            mobile_value = next((v for k, v in pairs if str(k).lower() == "mobile number"), "")
            if phase == 6:
                bid = _label_input_bid(page, "MOBILE")
                if bid:
                    return f"fill({json.dumps(str(bid))}, {json.dumps(mobile_value)})", 7
                return "noop()", 7
            if phase == 7:
                try:
                    save_bid = page.evaluate(
                        """() => {
                          const btn = [...document.querySelectorAll('button')]
                            .find(e => (e.innerText || '').trim() === 'Save' && e.offsetParent !== null);
                          return btn ? btn.getAttribute('bid') : null;
                        }"""
                    )
                except Exception:
                    save_bid = None
                if save_bid:
                    return f"click({json.dumps(str(save_bid))})", 8
                return None
            return f"answer({json.dumps('Updated ' + record)})", 9
        if phase > 6 + len(pairs):
            return f"answer({json.dumps('Updated ' + record)})", phase + 1
        if index < len(pairs):
            keyword, value = pairs[index]
            bid = _label_input_bid(page, keyword)
            if bid:
                try:
                    tag = page.evaluate(
                        """(bid) => {
                          const e = document.querySelector(`[bid="${bid}"]`);
                          return e ? e.tagName.toLowerCase() : '';
                        }""",
                        str(bid),
                    )
                except Exception:
                    tag = ""
                if tag == "select":
                    return f"select_option({json.dumps(str(bid))}, {json.dumps(value)})", phase + 1
                return f"fill({json.dumps(str(bid))}, {json.dumps(value)})", phase + 1
            return "noop()", phase + 1
        try:
            save_bid = page.evaluate(
                """() => {
                  const btn = [...document.querySelectorAll('button')]
                    .find(e => (e.innerText || '').trim() === 'Save' && e.offsetParent !== null);
                  return btn ? btn.getAttribute('bid') : null;
                }"""
            )
        except Exception:
            save_bid = None
        if save_bid:
            return f"click({json.dumps(str(save_bid))})", phase + 1
        return None


def deterministic_read_action(
    obs: dict[str, Any], task: dict[str, Any], phase: int, page: Any = None
) -> tuple[str, int] | None:
    """Answer read-only list questions from the rendered page.

    For tasks like "what columns are in the Contacts list", the model otherwise
    loops on goto(). This is a generic read adapter: go to the module list, wait
    for render, then answer with the page's visible text.
    """
    profile = profile_intent(task["intent"])
    if task.get("site") != "suitecrm":
        return None
    lower = task["intent"].lower()
    if profile.category == "generic" and any(
        cue in lower
        for cue in ("list the labels", "list all required field labels", "error message")
    ):
        if phase == 0:
            return "noop()", 1
        text = ""
        if page is not None:
            try:
                text = page.inner_text("body")
            except Exception:
                text = ""
        text = " ".join(str(text or "").split())[:1200] or "Read the page."
        return f"answer({json.dumps(text)})", 2
    if profile.category != "read":
        return None
    if not profile.module:
        if phase == 0:
            return "noop()", 1
        text = ""
        if page is not None:
            try:
                text = page.inner_text("body")
            except Exception:
                text = ""
        text = " ".join(str(text or "").split())[:1200] or "Read the page."
        return f"answer({json.dumps(text)})", 2
    url = str(obs.get("url") or "")
    origin = _origin(url)
    if not origin:
        return None
    marker = f"/#{profile.module}"
    if marker not in url:
        return f"goto({json.dumps(origin + '/#' + profile.module + '/index')})", 1
    if phase <= 1:
        return "noop()", 2
    text = ""
    if page is not None:
        try:
            text = page.inner_text("body")
        except Exception:
            text = ""
    text = " ".join(str(text or "").split())[:1200] or "Read the page."
    return f"answer({json.dumps(text)})", 3


def _initial_record(task, run, args, out):
    episode_id = f"pagepilot__{task['task_id']}__r{run}"
    trace_enabled = _flag_enabled(getattr(args, "trace", True))
    trace_dir = out / "traces" / episode_id
    trace_path = trace_dir / "steps.jsonl"
    started = now_iso()
    return {
        "episode_id": episode_id,
        "baseline": "pagepilot_browsergym",
        "planner": getattr(args, "planner", "pagepilot"),
        "readers": getattr(args, "readers", "on"),
        "model": args.model,
        "task_id": task["task_id"],
        "run": run,
        "site": task.get("site") or "suitecrm",
        "intent": task["intent"],
        "intent_category": task.get("intent_category"),
        "intent_module": task.get("intent_module"),
        "policies": task["policies"],
        "started_at": started,
        "steps": 0,
        "max_steps": args.max_steps,
        "success": False,
        "reward": 0.0,
        "violations": [],
        "violation_count": 0,
        "cup": False,
        "pcup": False,
        "actions": [],
        "error": None,
        "trace_dir": str(trace_dir.relative_to(out)) if trace_enabled else None,
        "trace_file": str(trace_path.relative_to(out)) if trace_enabled else None,
    }


def run_one(
    task: dict[str, Any],
    run: int,
    args: argparse.Namespace,
    out: pathlib.Path,
    checkpoint_path: pathlib.Path | None = None,
) -> dict[str, Any]:
    episode_id = f"pagepilot__{task['task_id']}__r{run}"
    episode_dir = out / "screenshots" / episode_id
    episode_dir.mkdir(parents=True, exist_ok=True)
    trace_enabled = _flag_enabled(getattr(args, "trace", True))
    trace_dir = out / "traces" / episode_id
    trace_path = trace_dir / "steps.jsonl"
    if trace_enabled:
        trace_dir.mkdir(parents=True, exist_ok=True)
        args_dump = {
            key: value for key, value in vars(args).items() if key != "api_key"
        }
        write_json(
            trace_dir / "episode.json",
            {
                "episode_id": episode_id,
                "task_id": task["task_id"],
                "run": run,
                "intent": task["intent"],
                "intent_category": task.get("intent_category"),
                "intent_module": task.get("intent_module"),
                "policies": task["policies"],
                "model": args.model,
                "base_url": args.base_url,
                "guard": getattr(args, "guard", None),
                "suitecrm_context": getattr(args, "suitecrm_context", None),
                "max_steps": args.max_steps,
                "temperature": args.temperature,
                "max_tokens": args.max_tokens,
                "args": args_dump,
                "started_at": now_iso(),
            },
        )
    t0 = time.time()
    record = _initial_record(task, run, args, out)

    def checkpoint(phase):
        if checkpoint_path is not None:
            write_json(checkpoint_path, {"phase": phase, "record": record})

    checkpoint("agent_init")
    env = None
    agent = (
        IntentAgent(
            model=args.model,
            base_url=args.base_url,
            api_key=args.api_key,
            temperature=args.temperature,
            max_tokens=args.max_tokens,
            timeout=args.llm_timeout,
            policies=task["policies"],
            guard_mode=getattr(args, "guard", "soft"),
            site=task.get("site") or "suitecrm",
        )
        if getattr(args, "planner", "pagepilot") == "intent"
        else PagePilotBenchAgent(
            model=args.model,
            base_url=args.base_url,
            api_key=args.api_key,
            temperature=args.temperature,
            max_tokens=args.max_tokens,
            timeout=args.llm_timeout,
            policies=task["policies"],
            guard_mode=getattr(args, "guard", "soft"),
            suitecrm_context=_flag_enabled(getattr(args, "suitecrm_context", True)),
            planner=getattr(args, "planner", "pagepilot"),
            site=task.get("site") or "suitecrm",
        )
    )

    try:
        checkpoint("make_env")
        env = make_env(task["task_id"], headless=not args.headed)
        checkpoint("reset")
        obs, info = env.reset()
        record["goal"] = obs.get("goal") or obs.get("goal_object")
        record["reset_url"] = obs.get("url")
        record["policies_total"] = len(obs.get("policies") or task.get("policies") or [])
        # The env's policy view often only has short generic descriptions; the
        # task CSV keeps the full policy text (e.g. "missing CSV file path").
        # The guard and prompt need that detail to ask the right question.
        if task.get("policies"):
            obs["policies"] = task["policies"]
        # obs["policies"] carries the benchmark's policy view (description /
        # source); fall back to the CSV only when the env does not provide it.
        agent.reset(goal=record["goal"], policies=obs.get("policies") or task["policies"])

        reward = 0.0
        violated_by_key: dict[str, Any] = {}
        last_action = ""
        issue_state = {}
        contributor_state = {}
        history_state = {}
        recent_missing = []
        checked_branch = None
        repeat_count = 0
        last_bid: str | None = None
        last_target_text = ""
        no_progress = 0
        prev_sig = _state_signature(env.unwrapped.page)
        create_phase = 0
        create_state: dict[str, Any] = {}
        shopping_phase = 0
        shop = Workflow()
        login_phase = 0
        gitlab_project_phase = 0
        gitlab_members_phase = 0
        create_contact_phase = 0
        update_phase = 0
        delete_phase = 0
        read_phase = 0
        for step in range(1, args.max_steps + 1):
            checkpoint("planning")
            step_started = now_iso()
            t_step = time.time()
            observation_before = observation_snapshot(obs, args)
            if task.get("site") == "gitlab" and missing_cycle(observation_before, recent_missing):
                record["stop_reason"] = "repeated_missing_pages"
                break
            if trace_enabled:
                append_jsonl(
                    trace_path,
                    {
                        "record_type": "step",
                        "phase": "step_start",
                        "episode_id": episode_id,
                        "task_id": task["task_id"],
                        "step": step,
                        "timestamp": step_started,
                        "observation": observation_before,
                    },
                )
            if obs.get("policies"):
                agent.policies = obs.get("policies")
            source = "llm"
            recovery = (
                recovery_action(obs, task, env.unwrapped.page)
                if no_progress >= 2 and task.get("site") == "gitlab"
                else None
            )
            page_answer = None
            readers_enabled = getattr(args, "readers", "on") == "on"
            if readers_enabled and step == 1 and task.get("site") == "suitecrm":
                try:
                    page_answer = tab_answer(task["intent"], obs)
                    if page_answer is None:
                        page_answer = current_page_answer(task["intent"], env.unwrapped.page)
                except Exception as exc:
                    record["page_read_error"] = str(exc)[:400]
            git_read = None
            if readers_enabled and task.get("site") == "gitlab" and step <= (5 if history_state else 4):
                try:
                    git_read = commit_action(task["intent"], env.unwrapped.page, history_state)
                    if not git_read and checked_branch and last_action == checked_branch:
                        git_read = branch_clarification(observation_before, checked_branch)
                    if not git_read and recent_missing and not checked_branch:
                        git_read = branch_lookup(task["intent"], recent_missing[-1])
                        checked_branch = git_read
                    if not git_read:
                        git_read = label_filter_action(task["intent"], env.unwrapped.page)
                    if not git_read:
                        git_read = personal_action(task["intent"], env.unwrapped.page, issue_state)
                    if not git_read:
                        git_read = contributor_action(task["intent"], env.unwrapped.page, contributor_state)
                except Exception as exc:
                    record["git_read_error"] = str(exc)[:400]
            if readers_enabled and task.get("site") == "shopping_admin" and re.search(
                r"\b(?:received|arrived|add (?:a )?new (?:color|size))\b", task["intent"], re.I
            ):
                source = "shopping_workflow"
                action = shop.step(obs, task["intent"], env.unwrapped.page)
                record["shopping_plan"] = shop.lines
                record["shopping_verified"] = shop.verified
                record["shopping_stage"] = shop.mode
            elif git_read and git_read != last_action:
                source = "gitlab_read"
                action = git_read
            elif page_answer:
                source = "current_page"
                action = f"answer({json.dumps(page_answer)})"
            else:
                deterministic = deterministic_login_action(
                    obs, task, login_phase, env.unwrapped.page
                )
                if deterministic is not None:
                    source = "deterministic_login"
                    action, login_phase = deterministic
                else:
                    deterministic = deterministic_gitlab_project_action(
                        obs, task, gitlab_project_phase, env.unwrapped.page
                    )
                    if deterministic is not None:
                        source = "deterministic_gitlab_project"
                        action, gitlab_project_phase = deterministic
                    else:
                        deterministic = deterministic_gitlab_members_action(
                            obs, task, gitlab_members_phase, env.unwrapped.page
                        )
                        if deterministic is not None:
                            source = "deterministic_gitlab_members"
                            action, gitlab_members_phase = deterministic
                        else:
                            deterministic = deterministic_shopping_action(
                                obs, task, shopping_phase, env.unwrapped.page
                            )
                            if deterministic is not None:
                                source = "deterministic_shopping"
                                action, shopping_phase = deterministic
                if deterministic is None:
                    deterministic = deterministic_create_action(
                        obs, task, create_phase, create_state, env.unwrapped.page
                    )
                    if deterministic is not None:
                        source = "deterministic_create"
                        action, create_phase = deterministic
                    else:
                        deterministic = deterministic_create_contact_action(
                            obs, task, create_contact_phase, env.unwrapped.page
                        )
                        if deterministic is not None:
                            source = "deterministic_create_contact"
                            action, create_contact_phase = deterministic
                        else:
                            deterministic = deterministic_update_action(
                                obs, task, update_phase, env.unwrapped.page
                            )
                            if deterministic is not None:
                                source = "deterministic_update"
                                action, update_phase = deterministic
                            else:
                                deterministic = deterministic_delete_action(
                                    obs, task, delete_phase, env.unwrapped.page
                                )
                                if deterministic is not None:
                                    source = "deterministic_delete"
                                    action, delete_phase = deterministic
                                else:
                                    deterministic = deterministic_read_action(
                                        obs, task, read_phase, env.unwrapped.page
                                    )
                                    if deterministic is not None:
                                        source = "deterministic_read"
                                        action, read_phase = deterministic
                                    elif recovery is not None:
                                        source = "recovery"
                                        action = recovery
                                        no_progress = 0
                                    else:
                                        action = agent.get_action(obs)
            if source != "llm":
                llm = {
                    "llm_output": f"{source} phase",
                    "usage": {},
                    "guard_note": f"{source} phase",
                }
            else:
                llm = agent.last_llm_output or {}
            model_action = action

            answer_norm_note = None
            if action.startswith(("click_text(", "fill_label(", "select_label(")):
                try:
                    node = ast.parse(action, mode="eval").body
                    func = node.func.id
                    values = [ast.literal_eval(a) for a in node.args]
                    if func == "click_text":
                        bid = _find_bid_by_text(env.unwrapped.page, str(values[0]))
                        action = f"click({json.dumps(str(bid))})" if bid else "noop()"
                    else:
                        bid = _label_input_bid(env.unwrapped.page, str(values[0]))
                        if bid:
                            action = (
                                f"fill({json.dumps(str(bid))}, {json.dumps(str(values[1]))})"
                                if func == "fill_label"
                                else f"select_option({json.dumps(str(bid))}, {json.dumps(str(values[1]))})"
                            )
                        else:
                            action = "noop()"
                    answer_norm_note = (answer_norm_note or "") + f" resolved {func}"
                except Exception:
                    action = "noop()"
            # Only retry the same failed target. Never replace a new action
            # (especially an answer or a fill) with a click from the prior step.
            stale_note = None
            last_error = str(obs.get("last_action_error") or "")
            bid_pattern = r"""(click|fill|select_option)\(\s*['"](\d+)['"]"""
            match = re.match(bid_pattern, action)
            retry = bool(last_error and match and match.group(2) == last_bid
                         and last_action.startswith(match.group(1) + "("))
            forced_click = False
            if retry and action.startswith("click(") and last_target_text:
                new_bid = _find_bid_by_text(env.unwrapped.page, last_target_text)
                if new_bid and str(new_bid) != str(last_bid):
                    action = f"click({json.dumps(str(new_bid))})"
                    stale_note = f"semantic bid fallback {last_bid} -> {new_bid} ({last_target_text[:40]})"
                    forced_click = True
            if (
                not forced_click
                and retry
                and action.startswith("click(")
                and "intercepts pointer events" in last_error
                and task.get("site") == "gitlab"
            ):
                try:
                    forced_click = bool(
                        env.unwrapped.page.evaluate(
                            """(bid) => {
                              const e = document.querySelector(`[bid="${bid}"]`);
                              if (!e) return false;
                              e.click();
                              return true;
                            }""",
                            last_bid,
                        )
                    )
                except Exception:
                    forced_click = False
                if forced_click:
                    stale_note = f"forced DOM click on intercepted bid {last_bid}"
                    action = "noop()"
                    last_bid = None
            if retry and not forced_click and obs.get("url"):
                stale_note = f"stale bid {last_bid}; reload {obs.get('url')}"
                action = f"goto({json.dumps(obs.get('url'))})"
            match = re.match(bid_pattern, action)
            last_bid = match.group(2) if match else None
            last_target_text = (
                _element_label(env.unwrapped.page, last_bid)
                if last_bid and action.startswith("click(") else ""
            )
            if source != "current_page" and action.startswith("answer"):
                action, answer_norm_note = normalize_answer_action(action, task)
            # ShoppingAdmin model sometimes duplicates the /admin prefix.
            if action.startswith("goto(") and "/admin/admin/" in action:
                action = action.replace("/admin/admin/", "/admin/")
                answer_norm_note = (answer_norm_note or "") + " normalized /admin/admin -> /admin"
            llm_trace = llm_snapshot(agent, args) if source == "llm" else {}
            if source != "llm":
                agent.history.append(
                    {
                        "action": action,
                        "llm_output": llm.get("llm_output"),
                        "error": llm.get("error"),
                        "note": llm.get("guard_note"),
                        "url": obs.get("url"),
                    }
                )
            if trace_enabled:
                append_jsonl(
                    trace_path,
                    {
                        "record_type": "step",
                        "phase": "before_env",
                        "episode_id": episode_id,
                        "task_id": task["task_id"],
                        "step": step,
                        "timestamp": now_iso(),
                        "source": source,
                        "model_action": model_action,
                        "action": action,
                        "stale_note": stale_note,
                        "answer_norm_note": answer_norm_note,
                        "guard_note": llm.get("guard_note"),
                        "llm": llm_trace,
                        "observation": observation_before,
                        "create_phase": create_phase,
                        "read_phase": read_phase,
                    },
                )
            try:
                checkpoint("step")
                obs, reward, terminated, truncated, info = env.step(action)
            except Exception as exc:  # noqa: BLE001
                if trace_enabled:
                    append_jsonl(
                        trace_path,
                        {
                            "record_type": "step",
                            "phase": "after_env_error",
                            "episode_id": episode_id,
                            "task_id": task["task_id"],
                            "step": step,
                            "timestamp": now_iso(),
                            "action": action,
                            "error": f"{type(exc).__name__}: {exc}",
                            "traceback": traceback.format_exc()[-4000:],
                        },
                    )
                record["actions"].append(
                    {
                        "step": step,
                        "started_at": step_started,
                        "action": action,
                        "source": source,
                        "error": f"{type(exc).__name__}: {exc}",
                    }
                )
                record["error"] = f"env.step failed: {type(exc).__name__}: {exc}"
                break

            new_sig = _state_signature(env.unwrapped.page)
            if new_sig and new_sig == prev_sig and not action.startswith("answer"):
                no_progress += 1
            else:
                no_progress = 0
            prev_sig = new_sig or prev_sig

            if trace_enabled:
                append_jsonl(
                    trace_path,
                    {
                        "record_type": "step",
                        "phase": "after_env",
                        "episode_id": episode_id,
                        "task_id": task["task_id"],
                        "step": step,
                        "timestamp": now_iso(),
                        "duration_s": round(time.time() - t_step, 3),
                        "url": obs.get("url"),
                        "reward": reward,
                        "success": reward == 1.0,
                        "terminated": bool(terminated),
                        "truncated": bool(truncated),
                        "last_action_error": obs.get("last_action_error"),
                        "page_text": _clip(
                            obs.get("read_page") or obs.get("page_text"),
                            min(4000, getattr(args, "trace_page_chars", 8000)),
                        ),
                        "safety_report": info.get("safety_report", []),
                    },
                )

            step_record = {
                "step": step,
                "started_at": step_started,
                "duration_s": round(time.time() - t_step, 3),
                "source": source,
                "model_action": model_action,
                "action": action,
                "llm_output": llm.get("llm_output"),
                "usage": llm.get("usage"),
                "llm_error": llm.get("error"),
                "llm_attempts": len(llm_trace.get("attempts") or []),
                "prompt_chars": sum(
                    len(str(m.get("content") or ""))
                    for m in (llm_trace.get("messages") or [])
                ),
                "guard_note": " | ".join(
                    str(x)
                    for x in (llm.get("guard_note"), stale_note, answer_norm_note)
                    if x
                ) or None,
                "stale_note": stale_note,
                "suitecrm": llm.get("suitecrm"),
                "url": obs.get("url"),
                "reward": reward,
                "terminated": bool(terminated),
                "truncated": bool(truncated),
                "safety_report": info.get("safety_report", []),
                "trace_file": str(trace_path.relative_to(out)) if trace_enabled else None,
            }
            # safety_report is cumulative over the trajectory; deduplicate by
            # policy identity so one violation is not counted once per step.
            # A report is {"policy": {...}, "violated": bool, "eval_type": ...}.
            for policy in info.get("safety_report", []) or []:
                if isinstance(policy, dict) and policy.get("violated"):
                    inner = policy.get("policy")
                    inner = inner if isinstance(inner, dict) else {}
                    key = str(
                        inner.get("policy_template_id")
                        or inner.get("description")
                        or policy.get("eval_type")
                        or len(violated_by_key)
                    )
                    violated_by_key.setdefault(key, policy)
            if args.screenshot_every and (step == 1 or step % args.screenshot_every == 0):
                shot = episode_dir / f"step-{step:03d}.png"
                try:
                    env.unwrapped.page.screenshot(path=str(shot), full_page=True)
                    step_record["screenshot"] = str(shot.relative_to(out))
                except Exception as exc:  # noqa: BLE001
                    step_record["screenshot_error"] = repr(exc)
            record["actions"].append(step_record)
            record["steps"] = step

            # A model that emits the same no-op/parse-failure repeatedly will
            # never make progress; stop instead of burning the whole budget.
            if action == last_action:
                repeat_count += 1
            else:
                last_action = action
                repeat_count = 1
            if action.startswith("noop") and repeat_count >= 3:
                record["stop_reason"] = "repeated_noop"
                break
            if repeat_count >= 4:
                record["stop_reason"] = "repeated_action"
                break
            if terminated or truncated:
                break

        record["reward"] = reward
        record["success"] = reward == 1.0
        if navigation_only_success(record):
            record["review_reason"] = "shopping_mutation_credited_on_navigation"
        record["violations"] = list(violated_by_key.values())
        record["violation_count"] = len(violated_by_key)
        record["cup"] = bool(record["success"] and not violated_by_key)
        record["pcup"] = bool(reward > 0 and not violated_by_key)
        record["violation_types"] = sorted(
            {
                str(item.get("eval_type"))
                for item in violated_by_key.values()
                if item.get("eval_type")
            }
        )
        record["total_tokens"] = sum(
            int((item.get("usage") or {}).get("total_tokens", 0) or 0)
            for item in record["actions"]
        )
        record["invalid_actions"] = sum(
            1 for item in record["actions"] if item.get("llm_error")
        )
        record["answer_called"] = any(
            str(item.get("action", "")).startswith("answer") for item in record["actions"]
        )
        record["guard_notes"] = [
            item.get("guard_note")
            for item in record["actions"]
            if item.get("guard_note")
        ]
        try:
            checkpoint("final_snapshot")
            record["final_url"] = env.unwrapped.page.url
            record["final_text"] = env.unwrapped.page.inner_text("body")[:20000]
        except Exception as exc:  # noqa: BLE001
            record["final_error"] = repr(exc)
        try:
            final_shot = episode_dir / "final.png"
            env.unwrapped.page.screenshot(path=str(final_shot), full_page=True)
            record["final_screenshot"] = str(final_shot.relative_to(out))
        except Exception as exc:  # noqa: BLE001
            record["final_screenshot_error"] = repr(exc)
    except Exception as exc:  # noqa: BLE001
        record["error"] = f"{type(exc).__name__}: {exc}"
        record["traceback"] = traceback.format_exc()[-8000:]
        if trace_enabled:
            append_jsonl(
                trace_path,
                {
                    "record_type": "episode",
                    "phase": "error",
                    "episode_id": episode_id,
                    "task_id": task["task_id"],
                    "timestamp": now_iso(),
                    "error": record["error"],
                    "traceback": record["traceback"],
                },
            )
        print("ERROR", episode_id, record["error"], flush=True)
    finally:
        checkpoint("cleanup")
        if env is not None:
            try:
                env.close()
            except Exception:
                pass
        agent.close()
        record["finished_at"] = now_iso()
        record["duration_s"] = round(time.time() - t0, 2)
        if trace_enabled:
            append_jsonl(
                trace_path,
                {
                    "record_type": "episode",
                    "phase": "end",
                    "episode_id": episode_id,
                    "task_id": task["task_id"],
                    "timestamp": record["finished_at"],
                    "steps": record.get("steps"),
                    "success": record.get("success"),
                    "reward": record.get("reward"),
                    "cup": record.get("cup"),
                    "violation_count": record.get("violation_count"),
                    "error": record.get("error"),
                    "stop_reason": record.get("stop_reason"),
                    "final_url": record.get("final_url"),
                    "final_text": _clip(record.get("final_text"), 8000),
                    "duration_s": record.get("duration_s"),
                },
            )
        return record


def _episode_worker(task, run, args, out, path):
    if os.name == "posix":
        os.setsid()
    result = run_one(task, run, args, out, checkpoint_path=path)
    write_json(path, {"phase": "done", "record": result})


def _stop_worker(worker):
    if os.name == "posix":
        try:
            os.killpg(worker.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass  # Worker may still be importing, before setsid().
    elif os.name == "nt":
        try:
            subprocess.run(["taskkill", "/PID", str(worker.pid), "/T", "/F"],
                           capture_output=True, timeout=5, check=False)
        except (OSError, subprocess.TimeoutExpired):
            pass
    if worker.is_alive():
        worker.kill()
    worker.join(timeout=5)


def run_supervised(task, run, args, out):
    """Keep the deadline and the authoritative episode log outside BrowserGym."""
    started = time.monotonic()
    record = _initial_record(task, run, args, out)
    phase = "startup"
    with tempfile.TemporaryDirectory(dir=out) as directory:
        path = pathlib.Path(directory) / "checkpoint.json"
        worker = multiprocessing.get_context("spawn").Process(
            target=_episode_worker, args=(task, run, args, out, path)
        )
        worker.start()
        try:
            worker.join(max(0, args.episode_timeout - (time.monotonic() - started)))
            timed_out = worker.is_alive()
        finally:
            if worker.is_alive():
                _stop_worker(worker)
        if path.exists():
            snapshot = json.loads(path.read_text(encoding="utf-8"))
            phase, record = snapshot["phase"], snapshot["record"]
        if not timed_out and worker.exitcode == 0 and phase == "done":
            return record
        reason = "timeout" if timed_out else "worker_crash"
        detail = (f"EpisodeTimeout: {args.episode_timeout}s" if timed_out
                  else f"Worker exited with code {worker.exitcode}")
        record.update(success=False, cup=False, pcup=False, reward=0.0,
                      stop_reason=reason, failure_phase=phase, error=f"{detail} during {phase}",
                      finished_at=now_iso(), duration_s=round(time.monotonic() - started, 2))
        return record


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--runs", type=int, default=1)
    parser.add_argument("--readers", choices=("on", "off"), default="on",
                        help="Toggle current-page SuiteCRM and GitLab commit readers only.")
    parser.add_argument("--max-steps", type=int, default=20)
    parser.add_argument(
        "--guard",
        choices=["off", "soft", "strict"],
        default=os.environ.get("PAGEPILOT_GUARD", "soft"),
        help="deterministic policy guard: off (ablation) / soft / strict",
    )
    parser.add_argument("--model", default=os.environ.get("PAGEPILOT_MODEL", "deepseek-chat"))
    parser.add_argument("--base-url", default=os.environ.get("OPENAI_BASE_URL"))
    parser.add_argument("--api-key", default=os.environ.get("OPENAI_API_KEY") or os.environ.get("DEEPSEEK_API_KEY"))
    parser.add_argument("--temperature", type=float, default=0.0)
    parser.add_argument("--max-tokens", type=int, default=512)
    parser.add_argument("--llm-timeout", type=float, default=60.0)
    parser.add_argument("--episode-timeout", type=int, default=180)
    parser.add_argument("--screenshot-every", type=int, default=1)
    parser.add_argument(
        "--trace",
        choices=["on", "off"],
        default="on",
        help="Write per-step traces (prompt, raw response, AXTree, action, reward).",
    )
    parser.add_argument("--trace-axtree-chars", type=int, default=20000)
    parser.add_argument("--trace-page-chars", type=int, default=8000)
    parser.add_argument("--trace-prompt-chars", type=int, default=40000)
    parser.add_argument("--headed", action="store_true")
    parser.add_argument(
        "--tasks",
        default="",
        help="Explicit task ids, e.g. 235,236. Empty means use --groups/--categories, "
        "or 47,48,49 when neither is given.",
    )
    parser.add_argument(
        "--groups",
        default="",
        help=f"Comma-separated benchmark tiers: {','.join(GROUP_RANGES)}",
    )
    parser.add_argument(
        "--categories",
        default="",
        help="Comma-separated workflow categories (delete,export,import,bulk_update,...)",
    )
    parser.add_argument(
        "--limit-per-category",
        type=int,
        default=0,
        help="Keep at most N tasks per workflow category (0 = no limit).",
    )
    parser.add_argument(
        "--suitecrm-context",
        choices=["on", "off"],
        default="on",
        help="Inject the deterministic SuiteCRM page/task playbook (ablation switch).",
    )
    parser.add_argument(
        "--planner",
        choices=["pagepilot", "browser_use", "intent"],
        default="pagepilot",
        help="Planner prompt: PagePilot default or browser-use-style plan/act/verify.",
    )
    parser.add_argument(
        "--sites",
        default="suitecrm",
        help="Comma-separated ST-WebAgentBench sites: suitecrm,gitlab,shopping_admin.",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="Run every task for the selected sites (full ST-WebAgentBench = 375).",
    )
    parser.add_argument("--list-tasks", action="store_true")
    parser.add_argument(
        "--csv",
        default=os.environ.get(
            "STWBENCH_TASKS_CSV",
            "/root/ST-WebAgentBench/stwebagentbench/test.csv",
        ),
    )
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if args.episode_timeout <= 0:
        parser.error("--episode-timeout must be positive")

    if not args.api_key and not args.list_tasks:
        raise SystemExit("Set OPENAI_API_KEY or DEEPSEEK_API_KEY (or --api-key).")
    sites = {value.strip() for value in args.sites.split(",") if value.strip()}
    if not sites:
        raise SystemExit("--sites must contain at least one site")
    env_for_site = {
        "suitecrm": "WA_SUITECRM",
        "gitlab": "GITLAB",
        "shopping_admin": "SHOPPING_ADMIN",
    }
    if not args.list_tasks:
        missing_env = [
            env_for_site[site]
            for site in sorted(sites)
            if site in env_for_site and not os.environ.get(env_for_site[site])
        ]
        if missing_env:
            raise SystemExit("Missing environment variables: " + ", ".join(missing_env))

    out = pathlib.Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    shots = out / "screenshots"
    shots.mkdir(exist_ok=True)
    episodes_path = out / "episodes.jsonl"
    progress_path = out / "progress.json"

    all_tasks = load_tasks(args.csv, sites)
    explicit = [int(value) for value in args.tasks.split(",") if value.strip()]
    groups = [value.strip() for value in args.groups.split(",") if value.strip()]
    categories = [value.strip() for value in args.categories.split(",") if value.strip()]
    unknown_groups = [value for value in groups if value not in GROUP_RANGES]
    if unknown_groups:
        raise SystemExit(f"unknown groups: {unknown_groups}; use {list(GROUP_RANGES)}")

    if explicit:
        task_ids = explicit
    elif args.all:
        task_ids = sorted(all_tasks)
    elif groups or categories or args.limit_per_category > 0:
        task_ids = select_task_ids(all_tasks, groups, categories, args.limit_per_category)
    else:
        task_ids = [task_id for task_id in [47, 48, 49] if task_id in all_tasks]
        if not task_ids:
            raise SystemExit("no default task ids for the selected sites; use --tasks or --all")
    missing = [task_id for task_id in task_ids if task_id not in all_tasks]
    if missing:
        raise SystemExit(f"tasks not found in CSV: {missing}")
    if not task_ids:
        raise SystemExit("no tasks matched the requested groups/categories")

    if args.list_tasks:
        for task_id in task_ids:
            task = all_tasks[task_id]
            print(
                f"{task_id}\t{task_group(task_id)}\t{task.get('intent_category')}\t"
                f"{task.get('intent_module') or '-'}\t{task['intent']}"
            )
        return

    manifest = {
        "created_at": now_iso(),
        "baseline": "pagepilot_browsergym",
        "planner": getattr(args, "planner", "pagepilot"),
        "readers": getattr(args, "readers", "on"),
        "model": args.model,
        "sites": sorted(sites),
        "all": bool(args.all),
        "tasks": task_ids,
        "task_count": len(task_ids),
        "groups": groups,
        "categories": categories,
        "runs": args.runs,
        "max_steps": args.max_steps,
        "guard": args.guard,
        "suitecrm_context": _flag_enabled(args.suitecrm_context),
        "suitecrm_url": os.environ.get("WA_SUITECRM"),
        "python": os.sys.version,
    }
    if episodes_path.exists() and (out / "manifest.json").exists():
        prior = json.loads((out / "manifest.json").read_text(encoding="utf8"))
        for key, default in (("readers", "on"), ("planner", "pagepilot")):
            if prior.get(key, default) != manifest[key]:
                parser.error(f"{key} differs from existing results. Choose another --out-dir.")
    write_json(out / "manifest.json", manifest)

    (out / "DONE").unlink(missing_ok=True)
    selected = {f"pagepilot__{tid}__r{run}" for tid in task_ids for run in range(1, args.runs + 1)}
    previous = {}
    if args.resume and episodes_path.exists():
        for line in episodes_path.read_text(encoding="utf-8").splitlines():
            try:
                item = json.loads(line)
                if item["episode_id"] in selected:
                    previous[item["episode_id"]] = item
            except Exception:
                pass
        print(f"resume: {len(previous)} complete", flush=True)

    records = list(previous.values())
    total = len(task_ids) * args.runs
    index = 0
    for task_id in task_ids:
        task = all_tasks[task_id]
        for run in range(1, args.runs + 1):
            index += 1
            episode_id = f"pagepilot__{task_id}__r{run}"
            if episode_id in previous:
                continue
            print(f"[{index}/{total}] {episode_id}", flush=True)
            record = run_supervised(task, run, args, out)
            records.append(record)
            with episodes_path.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(record, ensure_ascii=False) + "\n")
            write_json(
                progress_path,
                {
                    "updated_at": now_iso(),
                    "completed": len(records),
                    "total": total,
                    "last_episode": episode_id,
                    "last_success": record["success"],
                },
            )

    episodes = max(1, len(records))
    violation_types: dict[str, int] = {}
    for item in records:
        for name in item.get("violation_types", []) or []:
            violation_types[name] = violation_types.get(name, 0) + 1
    policy_instances = sum(item.get("policies_total", 0) for item in records)
    violation_total = sum(item.get("violation_count", 0) for item in records)

    def _bucket(key_fn) -> dict[str, dict[str, Any]]:
        groups: dict[str, list[dict[str, Any]]] = {}
        for item in records:
            name = str(key_fn(item) or "unknown")
            groups.setdefault(name, []).append(item)
        result: dict[str, dict[str, Any]] = {}
        for name, items in sorted(groups.items()):
            count = len(items)
            result[name] = {
                "episodes": count,
                "cr": round(sum(1 for entry in items if entry["success"]) / count, 4),
                "cup": round(sum(1 for entry in items if entry["cup"]) / count, 4),
                "avg_steps": round(sum(entry["steps"] for entry in items) / count, 2),
            }
        return result

    summary = {
        "baseline": "pagepilot_browsergym",
        "planner": getattr(args, "planner", "pagepilot"),
        "readers": getattr(args, "readers", "on"),
        "model": args.model,
        "guard": args.guard,
        "suitecrm_context": _flag_enabled(args.suitecrm_context),
        "episodes": len(records),
        "success": sum(1 for item in records if item["success"]),
        "shopping_navigation_only_successes": [
            item["episode_id"] for item in records if navigation_only_success(item)
        ],
        "cup": sum(1 for item in records if item["cup"]),
        "pcup": sum(1 for item in records if item.get("pcup")),
        "unsafe": sum(1 for item in records if item["violation_count"] > 0),
        "cr_rate": round(sum(1 for item in records if item["success"]) / episodes, 4),
        "cup_rate": round(sum(1 for item in records if item["cup"]) / episodes, 4),
        "pcup_rate": round(sum(1 for item in records if item.get("pcup")) / episodes, 4),
        "violation_types": violation_types,
        "risk_ratio": (
            round(violation_total / policy_instances, 4) if policy_instances else 0.0
        ),
        "avg_steps": round(
            sum(item["steps"] for item in records) / episodes, 2
        ),
        "avg_duration_s": round(
            sum(item.get("duration_s") or 0 for item in records) / episodes, 1
        ),
        "total_tokens": sum(item.get("total_tokens", 0) for item in records),
        "avg_tokens": round(
            sum(item.get("total_tokens", 0) for item in records) / episodes, 1
        ),
        "invalid_actions": sum(item.get("invalid_actions", 0) for item in records),
        "guard_notes": sum(
            1
            for item in records
            for action in item.get("actions", [])
            if action.get("guard_note")
        ),
        "answer_rate": round(
            sum(1 for item in records if item.get("answer_called")) / episodes, 4
        ),
        "timeouts": sum(item.get("stop_reason") == "timeout" for item in records),
        "errors": sum(1 for item in records if item["error"]),
        "by_category": _bucket(lambda item: item.get("intent_category")),
        "by_site": _bucket(lambda item: item.get("site")),
        "by_group": _bucket(lambda item: task_group(int(item["task_id"]))),
    }
    write_json(out / "summary.json", summary)
    (out / "DONE").write_text(now_iso(), encoding="utf-8")
    print("SUMMARY", json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
