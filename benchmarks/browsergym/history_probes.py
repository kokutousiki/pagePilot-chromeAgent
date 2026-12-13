"""Independent synthetic commit-history probes. No real repositories or models."""
import json
from pagepilot_browsergym.gitlab_read import count_day

BEFORE = "13 Apr, 2024 1 commit\nNotes\nLee authored yesterday\n"
TARGET = "12 Apr, 2024 1 commit\nChange\nAri Chen authored yesterday\n"
AFTER = "11 Apr, 2024 1 commit\nReview\nSam authored yesterday\n"
DATE = [4, 12, 2024]
CASES = [
    ("positive", BEFORE + TARGET + AFTER, 1),
    ("irrelevant_toolbar", "Help\nSettings\nNotifications\n" + BEFORE + TARGET + AFTER, 1),
    ("different_author", BEFORE + TARGET.replace("Ari Chen", "Nia Cole") + AFTER, 0),
    ("absent_inside", BEFORE + AFTER, 0),
    ("absent_outside", BEFORE, None),
    ("loading_gap", BEFORE + "Loading...\n" + AFTER, None),
    ("reverse_order", AFTER + BEFORE, None),
    ("truncated_group", BEFORE + TARGET.replace("1 commit", "2 commits") + AFTER, None),
    ("repeated_day", BEFORE + TARGET + TARGET + AFTER, None),
]


def evaluate():
    items = []
    for name, text, expected in CASES:
        actual = count_day(text, DATE, ["Ari"])
        items.append(dict(case=name, expected=expected, observed=actual, correct=actual == expected))
    return items


if __name__ == "__main__":
    print(json.dumps(evaluate(), indent=2))
