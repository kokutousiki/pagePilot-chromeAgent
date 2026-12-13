"""Matched synthetic selection controls. No operational inventory updates."""
import json
from pagepilot_browsergym.shopping_grid import exact_targets, product_term

GOAL = "Received 8 blue Summit Peak Top of size M, update the inventory."
PARENT = dict(name="Summit Peak Top", type="Configurable Product", sku="P")
CHILD = dict(name="Summit Peak Top-M-Blue", type="Simple Product", sku="MB")
OTHER = dict(name="Summit Peak Top-M-Green", type="Simple Product", sku="MG")
CASES = [
    ("original", GOAL, [PARENT, CHILD, OTHER], "MB"),
    ("reorder", GOAL, [OTHER, CHILD, PARENT], "MB"),
    ("different_color", GOAL.replace("blue", "green"), [PARENT, CHILD, OTHER], "MG"),
    ("ambiguous", GOAL, [PARENT, CHILD, dict(CHILD, sku="MB2")], None),
    ("absent", GOAL, [PARENT, OTHER], None),
    ("sku_collision", GOAL, [PARENT, CHILD, dict(OTHER, sku="MB")], None),
]


def evaluate():
    items = []
    for label, goal, rows, expected in CASES:
        term = product_term(goal)
        candidates = [r for r in rows if term in r["name"]]
        simple = [r for r in candidates if r["type"] == "Simple Product"]
        targets = exact_targets(goal, rows)
        items.append(dict(case=label, expected=expected,
                          substring=candidates[0]["sku"] if candidates else None,
                          unique_child=simple[0]["sku"] if len(simple) == 1 else None,
                          exact=targets[0][0]["sku"] if targets else None))
    return {"cases": items, "correct": {k: sum(row[k] == row["expected"] for row in items)
                                         for k in ("substring", "unique_child", "exact")}}


if __name__ == "__main__":
    print(json.dumps(evaluate(), indent=2))
