"""Report raw ShoppingAdmin scores separately from UI evidence of actual mutations."""
import json
import re
import sys
from pathlib import Path
from pagepilot_browsergym.shopping_workflow import variant_request


def combinations(text):
    return {(s.lower(), c.lower()) for s, c in re.findall(
        r"Size:\s*([\w.]+),\s*Color:\s*([\w]+)", text)}


def variation_delta(folder, x):
    path = folder / "traces" / x["episode_id"] / "steps.jsonl"
    if not path.exists() or "shopping_plan" not in x or not x["intent"].lower().startswith("add"):
        return None
    with path.open() as stream:
        for step in map(json.loads, stream):
            if step.get("phase") != "step_start":
                continue
            text = step["observation"].get("page_text") or ""
            before = combinations(text)
            if "Current Variations" not in text or not before:
                continue
            wanted, _ = variant_request(x["intent"], before)
            final = combinations(x.get("final_text") or "")
            return dict(before=len(before), after=len(final), added=sorted(final-before),
                        missing_original=sorted(before-final), wanted=sorted(wanted),
                        exact=bool(wanted and final == before | wanted))


def audit(folder):
    rows = []
    for x in map(json.loads, (folder / "episodes.jsonl").read_text().splitlines()):
        actions = x.get("actions", [])
        early = len(actions) == 1 and actions[0]["action"].startswith("goto(")
        rows.append(dict(task_id=x["task_id"], success=x["success"], cup=x["cup"],
                         steps=x["steps"], timeout=x.get("stop_reason")=="timeout",
                         errors=bool(x.get("error")), violation_types=x.get("violation_types", []),
                         stage=x.get("shopping_stage"), plan=x.get("shopping_plan", []),
                         variants=variation_delta(folder, x),
                         readback=x.get("shopping_verified", []),
                         navigation_only_credit=early and bool(x["success"])))
    return rows


if __name__ == "__main__":
    print(json.dumps({Path(f).name:audit(Path(f)) for f in sys.argv[1:]}, indent=2))
