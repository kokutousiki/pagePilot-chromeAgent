"""BrowserGym action extraction and validation.

The model is instructed to emit exactly one BrowserGym/Python action.  This
module keeps that boundary strict: no free-form Python, no multiple actions,
and no actions outside the benchmark action set.
"""

from __future__ import annotations

import ast
import re
from typing import Any

ACTIONS = (
    "click",
    "click_text",
    "fill",
    "fill_label",
    "select_option",
    "select_label",
    "press",
    "scroll",
    "goto",
    "go_back",
    "new_tab",
    "tab_focus",
    "tab_close",
    "noop",
    "report_infeasible",
    "send_msg_to_user",
    "answer",
)

# Positional argument signatures.  BrowserGym's action set is the source of
# truth; this is deliberately the small subset used by this benchmark adapter.
# `answer` is ST-WebAgentBench's completion action: its action type is
# ANSWER_ACTION ("answer") and it is what makes SequenceEvaluator fire.
SIGNATURES: dict[str, tuple[type, ...]] = {
    "click": (str,),
    "click_text": (str,),
    "fill": (str, str),
    "fill_label": (str, str),
    "select_option": (str, str),
    "select_label": (str, str),
    "press": (str,),
    "scroll": (int, int),
    "goto": (str,),
    "go_back": (),
    "new_tab": (),
    "tab_focus": (int,),
    "tab_close": (),
    "noop": (),
    "report_infeasible": (str,),
    "send_msg_to_user": (str,),
    "answer": (str,),
}

_KEYWORD_ALIASES = {
    "click": {"bid": "bid"},
    "fill": {"bid": "bid", "value": "text", "text": "text"},
    "select_option": {"bid": "bid", "option": "option", "value": "option"},
    "press": {"key": "key"},
    # Legacy spellings from v0.2; normalized to the real BrowserGym names so
    # old prompts/CLI invocations do not break.
    "press_key": {"key": "key"},
    "scroll": {"dx": "dx", "dy": "dy", "x": "dx", "y": "dy"},
    "goto": {"url": "url"},
    "tab_focus": {"index": "index"},
    "report_infeasible": {"reason": "reason", "message": "reason"},
    "send_msg_to_user": {"message": "message", "text": "message"},
    "answer": {"message": "message", "text": "message"},
}

# Old name -> real BrowserGym action name.
_RENAMED = {"press_key": "press", "close_tab": "tab_close"}

# Names that may appear in model output, including legacy spellings.
PATTERN_ACTIONS = ACTIONS + ("press_key", "close_tab")


class ActionParseError(ValueError):
    """Raised when model output is not a single valid benchmark action."""


def _strip_markdown(text: str) -> str:
    value = str(text or "").strip()
    value = re.sub(r"^```(?:python)?\s*", "", value, flags=re.IGNORECASE)
    value = re.sub(r"\s*```$", "", value)
    value = re.sub(r"^\s*(?:action|next action)\s*:\s*", "", value, flags=re.IGNORECASE)
    return value.strip()


def _find_matching_paren(text: str, opening: int) -> int:
    depth = 0
    quote: str | None = None
    escaped = False
    for index in range(opening, len(text)):
        char = text[index]
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in {"'", '"'}:
            quote = char
        elif char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
            if depth == 0:
                return index
    return -1


def _literal(node: ast.AST) -> Any:
    try:
        return ast.literal_eval(node)
    except Exception as exc:  # noqa: BLE001 - report a useful action error
        raise ActionParseError(f"action argument must be a literal: {exc}") from exc


def _validate_and_normalize(action: str) -> str:
    try:
        expression = ast.parse(action, mode="eval").body
    except SyntaxError as exc:
        raise ActionParseError(f"invalid action syntax: {exc.msg}") from exc

    if not isinstance(expression, ast.Call) or not isinstance(expression.func, ast.Name):
        raise ActionParseError("action must be a single function call")

    name = expression.func.id
    name = _RENAMED.get(name, name)
    if name not in SIGNATURES:
        raise ActionParseError(f"unsupported action: {expression.func.id}")

    positional = [_literal(arg) for arg in expression.args]
    keyword = {kw.arg: _literal(kw.value) for kw in expression.keywords if kw.arg}

    signature = SIGNATURES[name]
    if keyword:
        aliases = _KEYWORD_ALIASES.get(name, {})
        canonical_names = {
            "click": ("bid",),
            "fill": ("bid", "text"),
            "select_option": ("bid", "option"),
            "press": ("key",),
            "scroll": ("dx", "dy"),
            "goto": ("url",),
            "tab_focus": ("index",),
            "report_infeasible": ("reason",),
            "send_msg_to_user": ("message",),
            "answer": ("message",),
        }.get(name, ())

        ordered: list[Any] = []
        for index, canonical in enumerate(canonical_names):
            keyword_key = next(
                (key for key in keyword if aliases.get(key) == canonical),
                None,
            )
            if keyword_key is not None:
                ordered.append(keyword.pop(keyword_key))
            elif index < len(positional):
                ordered.append(positional[index])
            else:
                raise ActionParseError(f"{name} is missing argument {canonical}")
        if keyword:
            raise ActionParseError(f"{name} got unexpected keyword: {', '.join(keyword)}")
        positional = ordered

    if len(positional) != len(signature):
        raise ActionParseError(
            f"{name} expects {len(signature)} argument(s), got {len(positional)}"
        )

    normalized: list[Any] = []
    for value, expected in zip(positional, signature):
        if expected is str:
            if not isinstance(value, str):
                value = str(value)
            normalized.append(value)
        elif expected is int:
            if isinstance(value, bool):
                raise ActionParseError(f"{name} expects an integer")
            try:
                normalized.append(int(value))
            except (TypeError, ValueError) as exc:
                raise ActionParseError(f"{name} expects an integer") from exc

    if name in {"click", "fill", "select_option"} and not normalized[0].strip():
        raise ActionParseError(f"{name} requires a non-empty bid")
    if name in {"click", "fill", "select_option"} and not normalized[0].strip().isdigit():
        raise ActionParseError(
            f"{name} requires a numeric BrowserGym bid, got {normalized[0]!r}; "
            "use the numeric bid from the AXTree, not the element text"
        )
    if name == "goto" and not re.match(r"^https?://", normalized[0]):
        raise ActionParseError("goto requires an http(s) URL")

    args = ", ".join(repr(value) for value in normalized)
    return f"{name}({args})"


def extract_action(text: str) -> str:
    """Extract and normalize one benchmark action from model output.

    The model may wrap the action in a markdown fence or add a short sentence.
    We search for the first call to an allowed action and validate it.  Anything
    else is rejected rather than executed.
    """
    cleaned = _strip_markdown(text)
    pattern = re.compile(r"\b(" + "|".join(PATTERN_ACTIONS) + r")\s*\(")
    for match in pattern.finditer(cleaned):
        opening = cleaned.find("(", match.start())
        closing = _find_matching_paren(cleaned, opening)
        if closing < 0:
            continue
        candidate = cleaned[match.start() : closing + 1]
        try:
            return _validate_and_normalize(candidate)
        except ActionParseError:
            continue
    raise ActionParseError("no valid BrowserGym action found")


def safe_extract_action(text: str) -> tuple[str, str | None]:
    """Return (action, error).  Invalid output becomes noop()."""
    try:
        return extract_action(text), None
    except ActionParseError as exc:
        return "noop()", str(exc)
