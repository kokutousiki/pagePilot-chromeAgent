"""A BrowserGym agent that uses PagePilot's prompt/skill strategy.

This is a benchmark adapter, not the Chrome extension.  It consumes BrowserGym
observations (AXTree + bid) and returns one BrowserGym action string per step.
"""

from __future__ import annotations

import json
import os
from typing import Any

from .actions import safe_extract_action
from .prompt import build_messages, format_goal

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
        self.last_llm_output: dict[str, Any] | None = None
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
            "axtree": obs.get("axtree"),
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
        messages = build_messages(obs, self._policies_text())
        text = ""
        usage: dict[str, Any] = {}
        error: str | None = None

        if self.client is None:
            error = "openai package/client is not available"
        else:
            try:
                response = self.client.chat.completions.create(
                    model=self.model,
                    messages=messages,
                    temperature=self.temperature,
                    max_tokens=self.max_tokens,
                )
                text = (response.choices[0].message.content or "").strip()
                if getattr(response, "usage", None) is not None:
                    usage = response.usage.model_dump()
            except Exception as exc:  # noqa: BLE001
                error = f"{type(exc).__name__}: {exc}"

        action, parse_error = safe_extract_action(text)
        if parse_error and not error:
            error = parse_error
        self.last_llm_output = {
            "llm_output": text,
            "usage": usage,
            "error": error,
            "goal": format_goal(obs.get("goal"))[:500],
        }
        self.history.append(
            {
                "action": action,
                "llm_output": text,
                "error": error,
                "url": obs.get("url"),
            }
        )
        return action

    def close(self) -> None:
        self.client = None
