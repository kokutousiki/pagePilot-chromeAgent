"""Intent planner + AXTree executor.

The planner never emits raw BrowserGym bids.  It emits a small JSON intent;
the executor resolves that intent against the current AXTree and returns a
normal BrowserGym action, so the policy guard and official evaluator still see
BrowserGym semantics.
"""

from __future__ import annotations

import json
import os
import re
import time
from typing import Any

from .guard import PolicyGuard
from .prompt import format_axtree, format_goal
from .gitlab_skill import format_gitlab_context
from .shopping_skill import format_shopping_context

try:
    from openai import OpenAI
except Exception:  # noqa: BLE001
    OpenAI = None  # type: ignore[assignment]

SYSTEM = """You are the planner of a browser agent.
Do not output a browser bid and do not output Python. Output exactly one JSON object:
{"op":"click","target":"visible text"}
{"op":"fill","target":"field label","value":"text"}
{"op":"select","target":"field label","value":"option"}
{"op":"goto","url":"https://..."}
{"op":"answer","value":"final answer"}
{"op":"noop"}

Rules:
- If the page is a login page, click_text("Sign in") after filling credentials from the site skill.
- target must be visible text from the current page, not a guess.
- Prefer clicking an existing visible link/button over goto.
- If the previous action failed or the page did not change, choose a different target.
- After save/create/delete, verify the page before answer.
- Never repeat the same failed target more than twice.
"""


def _parse_bid_lines(axtree: Any) -> list[tuple[str, str, str]]:
    text = format_axtree(axtree, max_nodes=220, max_chars=24000)
    rows = []
    for line in text.splitlines():
        match = re.search(r"\[([^\]]+)\]\s+(\S+)\s+\"([^\"]*)\"", line)
        if match:
            rows.append((match.group(1), match.group(2), match.group(3).strip()))
    return rows


def _resolve(rows: list[tuple[str, str, str]], target: str) -> tuple[str, str] | None:
    needle = (target or "").strip().lower()
    if not needle:
        return None
    exact = [r for r in rows if r[2].lower() == needle]
    if exact:
        return exact[0][0], exact[0][2]
    partial = [r for r in rows if needle in r[2].lower()]
    if not partial:
        partial = [r for r in rows if r[2].lower() in needle and len(r[2]) >= 3]
    if partial:
        partial.sort(key=lambda r: len(r[2]))
        return partial[0][0], partial[0][2]
    return None


class IntentAgent:
    def __init__(
        self,
        model: str = "deepseek-chat",
        base_url: str | None = None,
        api_key: str | None = None,
        temperature: float = 0.0,
        max_tokens: int = 256,
        timeout: float = 60.0,
        policies: Any = None,
        guard_mode: str = "soft",
        site: str = "suitecrm",
    ):
        self.model = model
        self.base_url = base_url or os.environ.get("OPENAI_BASE_URL")
        self.api_key = api_key or os.environ.get("OPENAI_API_KEY") or os.environ.get("DEEPSEEK_API_KEY") or ""
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.timeout = timeout
        self.policies = policies
        self.site = site
        self.guard = PolicyGuard(guard_mode, site=site)
        self.history: list[dict[str, Any]] = []
        self.last_llm_output: dict[str, Any] | None = None
        self.client = None
        if OpenAI is not None:
            kwargs: dict[str, Any] = {"api_key": self.api_key or "not-needed", "timeout": timeout}
            if self.base_url:
                kwargs["base_url"] = self.base_url
            self.client = OpenAI(**kwargs)

    def reset(self, goal: Any = None, policies: Any = None) -> None:
        self.history = []
        self.last_llm_output = None
        if policies is not None:
            self.policies = policies
        self.goal = goal

    def close(self) -> None:
        return None

    def get_action(self, obs: dict[str, Any]) -> str:
        rows = _parse_bid_lines(obs.get("axtree") or obs.get("axtree_object"))
        goal = format_goal(obs.get("goal") or obs.get("goal_object") or getattr(self, "goal", None))
        page = str(obs.get("read_page") or "")[:2500]
        if self.site == "gitlab":
            site_block = format_gitlab_context(goal, str(obs.get("url") or ""), page, self.history)
        elif self.site == "shopping_admin":
            site_block = format_shopping_context(goal, str(obs.get("url") or ""), page, self.history)
        else:
            site_block = ""
        user = (
            f"## Goal\n{goal}\n\n## Current URL\n{obs.get('url')}\n\n"
            f"{site_block}\n\n## Visible page text\n{page}\n\n## Interactive AXTree\n"
            + format_axtree(obs.get("axtree") or obs.get("axtree_object"), max_nodes=180, max_chars=18000)
            + "\n\nReturn one JSON intent."
        )
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]
        text = ""
        if self.client is not None:
            try:
                response = self.client.chat.completions.create(
                    model=self.model,
                    messages=messages,
                    temperature=self.temperature,
                    max_tokens=self.max_tokens,
                )
                text = (response.choices[0].message.content or "").strip()
            except Exception as exc:  # noqa: BLE001
                self.last_llm_output = {"llm_output": "", "error": str(exc), "usage": {}}
        intent: dict[str, Any] = {}
        try:
            match = re.search(r"\{.*\}", text, re.S)
            intent = json.loads(match.group(0)) if match else {}
        except Exception:
            intent = {}
        op = str(intent.get("op") or "").lower()
        target = str(intent.get("target") or "")
        value = str(intent.get("value") or "")
        action = "noop()"
        resolved = _resolve(rows, target) if target else None
        if op == "click" and resolved:
            action = f"click({json.dumps(resolved[0])})"
        elif op == "fill" and resolved:
            action = f"fill({json.dumps(resolved[0])}, {json.dumps(value)})"
        elif op == "select" and resolved:
            action = f"select_option({json.dumps(resolved[0])}, {json.dumps(value)})"
        elif op == "goto" and intent.get("url"):
            action = f"goto({json.dumps(str(intent['url']))})"
        elif op == "answer":
            action = f"answer({json.dumps(value)})"
        elif op == "click":
            action = "noop()"
        self.last_llm_output = {
            "llm_output": text,
            "intent": intent,
            "resolved": resolved,
            "usage": {},
        }
        action, guard_note = self.guard.review(action, obs, self.history)
        if guard_note and self.last_llm_output is not None:
            self.last_llm_output["guard_note"] = guard_note
        return action
