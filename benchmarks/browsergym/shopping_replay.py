"""Read-only replay on archived shopping grids. Never scores official CR or CuP."""
import argparse
import csv
import json
from pathlib import Path

from pagepilot_browsergym.shopping_grid import exact_targets, product_term


def archived_rows(text):
    rows = []
    for line in text.splitlines():
        cols = line.split("\t")
        if len(cols) > 7 and cols[1].strip().isdigit() and cols[4].endswith(" Product"):
            rows.append(dict(name=cols[3], type=cols[4], sku=cols[6]))
    return rows


def replay(tasks, rows):
    results = []
    for tid, goal in sorted(tasks.items()):
        term = product_term(goal)
        first = next((r for r in rows if term and term.lower() in r["name"].lower()), None)
        resolved = exact_targets(goal, rows)
        results.append(dict(task_id=tid, term=term, first_substring=first["sku"] if first else None,
                            matched=[dict(sku=r["sku"], delta=delta) for r, delta in resolved]))
    return results


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("csv", type=Path)
    p.add_argument("archive", type=Path)
    args = p.parse_args()
    with args.csv.open(encoding="utf8") as src:
        tasks = {int(r["task_id"]): r["intent"] for r in csv.DictReader(src) if r["site"] == "shopping_admin"}
    with args.archive.open(encoding="utf8") as src:
        snapshot = json.loads(next(src))
    rows = archived_rows(snapshot["final_text"])
    print(json.dumps(dict(source=args.archive.parent.name, source_task=snapshot["task_id"],
                          rows=len(rows), cases=replay(tasks, rows)), indent=2))
