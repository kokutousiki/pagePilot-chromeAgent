"""Synthetic GitLab chart cases. No reference benchmark answers used."""
import json
import re
from pagepilot_browsergym.contributors import peak

header = "Contributors\nCommits to release\nLimited to 6,000 commits.\n"
a = "Lin\n\n8 commits\nCommits\n0\n50\nAvg: 3m ? Max: 20\n"
b = "Jo\n\n12 commits\nCommits\n0\n10\n"
cases = [
    ("base", header+a+b, "Jo", "12"),
    ("reorder", header+b+a, "Jo", "12"),
    ("axis", header+a.replace("50", "5000")+b, "Jo", "12"),
    ("changed", header+a.replace("8 commits", "18 commits")+b, "Lin", "18"),
    ("tie", header+a.replace("8 commits", "12 commits")+b, None, "12"),
    ("branch", header.replace("release", "other")+a+b, None, None),
    ("loading", header+a+"Loading", None, None),
    ("partial", header+a+"Jo\n12 comm", None, None),
]


def report():
    rows = []
    for name, text, who, value in cases:
        first = re.search(r"(?m)^([^\n]+)\n\n(\d+) commits", text)
        rows.append(dict(case=name, expected=[who, value],
                         first=list(first.groups()), reader=[peak(text, "release", n) for n in (False, True)]))
    return rows


if __name__ == "__main__":
    print(json.dumps(report(), indent=2))
