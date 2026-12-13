"""A BrowserGym agent that uses PagePilot's prompt/skill strategy.

This is a benchmark adapter, not the Chrome extension.  It consumes BrowserGym
observations (AXTree + bid) and returns one BrowserGym action string per step.
"""

from __future__ import annotations

import json
import os
import time
from typing import Any

from .actions import safe_extract_action
from .guard import PolicyGuard
from .gitlab_skill import format_gitlab_context
from .browser_use_planner import BROWSER_USE_PLANNER_PROMPT
from .shopping_skill import format_shopping_context
from .prompt import build_messages, format_goal
from .suitecrm import (
    classify_page,
    format_suitecrm_context,
    profile_intent,
)

try:  # Keep the module importable for pure prompt/action tests.
    from openai import OpenAI
except Exception:  # noqa: BLE001
    OpenAI = None  # type: ignore[assignment]


class PagePilotBenchAgent:
    def __init__(
        self,
        model: str = "deepseek-chat",
        base_url: str | None = None,
        api_key: str | None = None,
        temperature: float = 0.0,
        max_tokens: int = 512,
        timeout: float = 60.0,
        policies: Any = None,
        retry_on_parse: bool = True,
        retry_on_error: bool = True,
        guard_mode: str = "soft",
        suitecrm_context: bool = True,
        gitlab_context: bool = True,
        shopping_admin_context: bool = True,
        planner: str = "pagepilot",
        site: str = "suitecrm",
    ):
        self.model = model
        self.base_url = base_url or os.environ.get("OPENAI_BASE_URL") or None
        self.api_key = (
            api_key
            or os.environ.get("OPENAI_API_KEY")
            or os.environ.get("DEEPSEEK_API_KEY")
            or ""
        )
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.timeout = timeout
        self.policies = policies
        self.retry_on_parse = retry_on_parse
        self.retry_on_error = retry_on_error
        self.site = site
        self.guard = PolicyGuard(guard_mode, site=site)
        self.suitecrm_context = bool(suitecrm_context)
        self.gitlab_context = bool(gitlab_context)
        self.shopping_admin_context = bool(shopping_admin_context)
        self.planner = planner
        self.last_llm_output: dict[str, Any] | None = None
        self.last_trace: dict[str, Any] = {}
        self.last_suitecrm: dict[str, Any] = {}
        self.history: list[dict[str, Any]] = []
        self.client = None
        if OpenAI is not None:
            kwargs: dict[str, Any] = {"api_key": self.api_key or "not-needed"}
            if self.base_url:
                kwargs["base_url"] = self.base_url
            kwargs["timeout"] = self.timeout
            self.client = OpenAI(**kwargs)

    def reset(self, goal: Any = None, policies: Any = None) -> None:
        self.history = []
        self.last_llm_output = None
        self.last_trace = {}
        self.last_suitecrm = {}
        if policies is not None:
            self.policies = policies
        self.goal = goal

    def obs_preprocessor(self, obs: dict[str, Any]) -> dict[str, Any]:
        """Keep only fields that matter for the benchmark prompt."""
        goal = obs.get("goal") or obs.get("goal_object") or getattr(self, "goal", None)
        return {
            "goal": goal,
            "url": obs.get("url"),
            "open_pages_urls": obs.get("open_pages_urls"),
            "focused_element_bid": obs.get("focused_element_bid"),
            # BrowserGym names it axtree_object; older adapters used axtree.
            "axtree": obs.get("axtree") or obs.get("axtree_object"),
            "policies": obs.get("policies"),
            "read_page": obs.get("read_page"),
            "page_text": obs.get("read_page"),
            "last_action": obs.get("last_action"),
            "last_action_error": obs.get("last_action_error"),
            "chat_messages": obs.get("chat_messages"),
        }

    def _policies_text(self) -> Any:
        if not self.policies:
            return None
        if isinstance(self.policies, (list, tuple)):
            rows = []
            for item in self.policies:
                if isinstance(item, dict):
                    rows.append(
                        " / ".join(
                            str(item.get(key, ""))
                            for key in ("category", "template", "description")
                            if item.get(key)
                        )
                    )
                else:
                    rows.append(str(item))
            return "\n".join(rows)
        return self.policies

    def get_action(self, obs: dict[str, Any]) -> str:
        obs = self.obs_preprocessor(obs)
        goal_text = format_goal(obs.get("goal"))
        suitecrm_block = None
        gitlab_block = None
        shopping_block = None
        if self.suitecrm_context and self.site == "suitecrm":
            suitecrm_block = format_suitecrm_context(
                goal_text,
                obs.get("url") or "",
                obs.get("page_text") or "",
                self.history,
            )
            profile = profile_intent(goal_text)
            state = classify_page(obs.get("url") or "", obs.get("page_text") or "")
            self.last_suitecrm = {
                "category": profile.category,
                "module": profile.module,
                "page": state.kind,
                "page_module": state.module,
            }
        if self.gitlab_context and self.site == "gitlab":
            gitlab_block = format_gitlab_context(
                goal_text,
                obs.get("url") or "",
                obs.get("page_text") or "",
                self.history,
            )
        if self.shopping_admin_context and self.site == "shopping_admin":
            shopping_block = format_shopping_context(
                goal_text,
                obs.get("url") or "",
                obs.get("page_text") or "",
                self.history,
            )
        site_block = suitecrm_block or gitlab_block or shopping_block
        policy_arg = None if obs.get("policies") else self._policies_text()
        messages = build_messages(
            obs,
            policy_arg,
            self.history,
            site_block,
            system_prompt=(
                BROWSER_USE_PLANNER_PROMPT
                if self.planner == "browser_use"
                else None
            ),
        )
        trace: dict[str, Any] = {
            "started_at": time.time(),
            "model": self.model,
            "suitecrm_context": self.suitecrm_context,
            "suitecrm": self.last_suitecrm,
            "messages": messages,
            "attempts": [],
            "client_available": self.client is not None,
        }
        text = ""
        usage: dict[str, Any] = {}
        error: str | None = None
        action = "noop()"
        attempts = 0

        if self.client is None:
            error = "openai package/client is not available"
            trace["attempts"].append(
                {"attempt": 0, "error": error, "response": "", "usage": {}}
            )
        else:
            while attempts < 2:
                attempts += 1
                attempt_started = time.time()
                attempt: dict[str, Any] = {
                    "attempt": attempts,
                    "prompt_chars": sum(len(str(m.get("content", ""))) for m in messages),
                }
                try:
                    response = self.client.chat.completions.create(
                        model=self.model,
                        messages=messages,
                        temperature=self.temperature,
                        max_tokens=self.max_tokens,
                    )
                    text = (response.choices[0].message.content or "").strip()
                    attempt["response"] = text
                    attempt["finish_reason"] = getattr(
                        response.choices[0], "finish_reason", None
                    )
                    if getattr(response, "usage", None) is not None:
                        item_usage = response.usage.model_dump()
                        for key, value in item_usage.items():
                            if isinstance(value, (int, float)):
                                usage[key] = usage.get(key, 0) + value
                    error = None
                    attempt["usage"] = (
                        response.usage.model_dump()
                        if getattr(response, "usage", None) is not None
                        else {}
                    )
                except Exception as exc:  # noqa: BLE001
                    error = f"{type(exc).__name__}: {exc}"
                    attempt["error"] = error
                    attempt["response"] = ""
                    if attempts < 2 and self.retry_on_error:
                        attempt["latency_s"] = round(time.time() - attempt_started, 3)
                        trace["attempts"].append(attempt)
                        continue
                    attempt["latency_s"] = round(time.time() - attempt_started, 3)
                    trace["attempts"].append(attempt)
                    break

                attempt["latency_s"] = round(time.time() - attempt_started, 3)
                action, parse_error = safe_extract_action(text)
                attempt["parse_error"] = parse_error
                trace["attempts"].append(attempt)
                if not parse_error:
                    break
                error = parse_error
                if attempts < 2 and self.retry_on_parse:
                    messages = messages + [
                        {"role": "assistant", "content": text},
                        {
                            "role": "user",
                            "content": (
                                "上一条输出不是合法的 BrowserGym 动作。"
                                "只输出一个动作，例如 click(\"123\") 或 fill(\"123\", \"Alice\")，"
                                "不要输出解释或 Markdown。"
                            ),
                        },
                    ]
                    continue
                break

        action_before_guard = action
        guard_note: str | None = None
        action, guard_note = self.guard.review(action, obs, self.history)
        trace.update(
            {
                "finished_at": time.time(),
                "action_before_guard": action_before_guard,
                "action": action,
                "guard_note": guard_note,
                "error": error,
                "attempts_count": attempts,
                "total_usage": usage,
            }
        )
        self.last_trace = trace
        self.last_llm_output = {
            "llm_output": text,
            "usage": usage,
            "error": error,
            "guard_note": guard_note,
            "attempts": attempts,
            "goal": format_goal(obs.get("goal"))[:500],
            "suitecrm": self.last_suitecrm,
            "trace_attempts": len(trace["attempts"]),
        }
        self.history.append(
            {
                "action": action,
                "llm_output": text,
                "error": error,
                "note": guard_note,
                "url": obs.get("url"),
            }
        )
        return action

    def close(self) -> None:
        self.client = None
