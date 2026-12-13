"""Synthetic issue status checks. No benchmark data or browser required."""
import json
from unittest.mock import Mock
from pagepilot_browsergym.personal_issues import personal_action

goal = "Open my latest updated issue that has cloud in its title to check if it is closed"
target = "https://example.test/lab/tool/-/issues/8"
title = "Cloud sync"
cases = {
    "base": ("Open\nCloud sync", "open"),
    "noise": ("Open\nCloud sync\nClosed", "open"),
    "changed": ("Closed\nCloud sync", "closed"),
    "no_status": ("Cloud sync", None),
    "wrong_title": ("Open\nCloud settings", None),
    "body_only": ("Cloud sync\nClosed", None),
}


def report():
    rows = {}
    for name, (body, expected) in cases.items():
        page = Mock(url=target)
        page.inner_text.return_value = body
        state = dict(target=target, title=title)
        action = personal_action(goal, page, state)
        actual = next((s for s in ["open", "closed"] if s + "." in (action or "")), None)
        lines = body.splitlines()
        first = next((s.lower() for s in lines if s in ("Open", "Closed")), None)
        adjacent = lines[0].lower() if lines[1:2] == [title] and lines[0] in ("Open", "Closed") else None
        rows[name] = dict(body=body, expected=expected, reader=actual, first=first, adjacent=adjacent)
    return rows


if __name__ == "__main__":
    print(json.dumps(report(), indent=2))
