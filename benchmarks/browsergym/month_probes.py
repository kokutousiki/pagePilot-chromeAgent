"""Synthetic month-window stress cases for the GitLab reader."""
import json
from pagepilot_browsergym.months import count_months, interval

question = "How many commits did Lia make between Dec 2023 and Jan 2024?"
window = interval(question)
older = "30 Nov, 2023 1 commit\nLia Wu authored recently\n"
newer = "01 Feb, 2024 1 commit\nLia Wu authored recently\n"
first = "31 Jan, 2024 1 commit\nLia Wu authored recently\n"
last = "01 Dec, 2023 1 commit\nLia Wu authored recently\n"
base = newer + first + last + older
cases = {
    "base": (base, 2),
    "outside": (base.replace(newer, newer.replace("Lia", "Max")), 2),
    "changed": (base.replace(first, first.replace("Lia", "Max")), 1),
    "zero": (newer + older, 0),
    "partial": (base.replace(older, ""), None),
    "truncated": (base.replace(first, first.replace("1 commit", "2 commits")), None),
    "ambiguous": (base.replace(first, first.replace("Wu", "Chen")), None),
    "unsorted": (newer + last + first + older, None),
    "complete_sparse": (newer + last + older, 1),
    "missing_day_unmarked": (newer + last + older, None),
}


def date_only(text):
    count = 0
    for line in text.splitlines():
        if " commit" in line:
            active = "Dec, 2023" in line or "Jan, 2024" in line
        elif active and line.startswith("Lia "):
            count += 1
    return count


def report():
    return {name: dict(expected=expected, reader=count_months(text, *window),
                       date_only=date_only(text),
                       visible_only=sum(line.startswith("Lia ") for line in text.splitlines()))
            for name, (text, expected) in cases.items()}


if __name__ == "__main__":
    print(json.dumps(report(), indent=2))
