"""Synthetic paired snapshots. None means hand control back to the planner."""
import json
from pagepilot_browsergym.months import history_action, count_months, interval

period = interval("How many commits did Ren make in June 2024?")
url = "https://example.test/project/x/-/commits/main"
top = "04 Jul, 2024 1 commit\nRen A authored recently\naaaa0001\n"
hit = "05 Jun, 2024 1 commit\nRen A authored recently\nbbbb0002\n"
tail = "30 May, 2024 1 commit\nJo B authored recently\ncccc0003\n"
cases = {
    "base": (top + hit + tail, 1),
    "banner": ("Menu\n" + top + hit + tail, 1),
    "author": (top + hit.replace("Ren A", "Jo B") + tail, 0),
    "replaced": (hit + tail, None),
    "different_branch": (top.replace("aaaa0001", "dddd0004") + hit + tail, None),
    "lost_id": (top + hit.replace("bbbb0002", "") + tail, None),
    "duplicate": (top + hit.replace("bbbb0002", "aaaa0001") + tail, None),
    "unchanged": (top, None),
}


def report():
    rows = {}
    for label, (snapshot, expected) in cases.items():
        state = {}
        first = history_action(top, period, state, url)
        action = history_action(snapshot, period, state, url)
        value = int(json.loads(action[7:-1])) if action and action.startswith("answer") else None
        rows[label] = dict(expected=expected, last_only=count_months(snapshot, *period),
                           reader=value, first=first, second=action)
    return rows


if __name__ == "__main__":
    print(json.dumps(report(), indent=2))
