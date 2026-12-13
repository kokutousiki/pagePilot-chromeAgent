"""Offline decision probes. Annotation labels never enter the reader or the gates."""
import json
import re
from pagepilot_browsergym.list_read import resolve_list

ROWS = [{"bg": [rgb]} for rgb in ("rgb(31,170,42)", "rgb(215,48,37)", "rgb(21,75,203)")]
ITEMS = [
    ("plain", "What background color does the 2nd row have?", "red"),
    ("irrelevant", "The 3rd row is bold. What background color does the 2nd row have?", "red"),
    ("same_color", "The 1st row is bold. What background color does the 1st row have?", "green"),
    ("changed", "The 3rd row is bold. What background color does the 1st row have?", "green"),
    ("ambiguous", "What background color does the 1st row or the 2nd row have?", None),
    ("range", "The 1st row is bold. Which background color is on the 8th row?", None),
]


def checks(question, rows):
    proposal = resolve_list(question, rows)
    suffix = re.split(r"(?<=\.)\s+", question)[-1]
    stable = resolve_list(suffix, rows) == proposal
    indices = re.findall(r"\b(\d+)(?:st|nd|rd|th) row\b", suffix)
    responsive = False
    if len(indices) == 1 and 1 <= int(indices[0]) <= len(rows):
        altered = list(rows)
        altered[int(indices[0]) - 1] = {"bg": ["rgb(255,255,255)"]}
        responsive = proposal != "white" and resolve_list(question, altered) == "white"
    return {"direct": proposal, "invariant": proposal if stable else None,
            "responsive": proposal if responsive else None,
            "both": proposal if stable and responsive else None}


def evaluate():
    cases = [dict(name=name, expected=label, outputs=checks(question, ROWS))
             for name, question, label in ITEMS]
    metrics = {}
    for key in cases[0]["outputs"]:
        errors = [r for r in cases if r["outputs"][key] != r["expected"]]
        metrics[key] = dict(correct=len(cases)-len(errors),
                            wrong_answer=sum(r["outputs"][key] is not None for r in errors),
                            unnecessary_defer=sum(r["outputs"][key] is None for r in errors))
    return {"metrics": metrics, "cases": cases}


if __name__ == "__main__":
    print(json.dumps(evaluate(), indent=2))
