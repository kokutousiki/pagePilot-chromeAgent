"""Date expression probes on a fixed synthetic history, run with versioned PYTHONPATH."""
import json
from pagepilot_browsergym.months import interval, count_months

history = """01 Mar, 2025 1 commit
Ren Z authored today
31 Dec, 2024 1 commit
Ren Z authored recently
29 Feb, 2024 2 commits
Ren Z authored recently
Ren Z authored recently
31 Jan, 2024 1 commit
Jo B authored recently
30 Dec, 2023 1 commit
Ren Z authored recently
"""
cases = [
    ("in February 2024", 2), ("in 02/2024", 2), ("in 2024/2", 2),
    ("in 2024-02", 2), ("during 2024", 3), ("in 2024/1", 0),
    ("between 2024-02 and 2024-12", 3), ("in 2024-13", None),
    ("after 2024", None), ("in 02/24", None), ("in 2024 Q1", 2),
    ("in 2024-02-29", 2),
]


def run():
    rows = []
    for phrase, expected in cases:
        span = interval("How many commits did Ren make " + phrase + "?")
        answer = count_months(history, *span) if span else None
        rows.append(dict(phrase=phrase, expected=expected, answer=answer, correct=expected == answer))
    return rows


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))
