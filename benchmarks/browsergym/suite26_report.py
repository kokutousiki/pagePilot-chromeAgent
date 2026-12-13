"""Audit the isolated SuiteCRM v26 run on ECS. Print only task metrics."""
import csv
import json
import time
from pathlib import Path

base = Path("/root/bench/runs/rsi-dec13-suite26")
official = Path("/root/agents/rsi-dec13-official/stwebagentbench/test.csv")
with official.open() as f:
    expected = sorted({int(x["task_id"]) for x in csv.DictReader(f) if x["site"] == "suitecrm"})
lanes = {i: json.loads((base / f"lane{i}.json").read_text()) for i in range(1, 4)}
assert sorted(sum(lanes.values(), [329])) == expected and len(expected) == 170
rows, missing = [], []
for tid in expected:
    d = base / f"t{tid}" if tid != 329 else base.parent / "rsi-dec13-icon26"
    f = d / "episodes.jsonl"
    if not f.exists() or not f.stat().st_size:
        missing.append(tid)
        continue
    m = json.loads((d / "manifest.json").read_text())
    assert (m["tasks"], m["runs"], m["readers"], m["model"], m["guard"], m["max_steps"],
            m["suitecrm_context"], m["planner"]) == ([tid], 1, "on", "deepseek-chat", "soft", 20, True, "pagepilot")
    x = json.loads(f.read_text())
    assert x["task_id"] == tid and x["run"] == 1 and x["site"] == "suitecrm"
    row = {k: x.get(k) for k in ("task_id","success","cup","steps","duration_s","stop_reason","failure_phase")}
    row.update(unsafe=bool(x.get("violation_count")), error=bool(x.get("error")),
               timeout="timeout" in str(x.get("error")).lower() or x.get("stop_reason") == "timeout",
               lane=next((i for i in lanes if tid in lanes[i]), "prior-v26"))
    rows.append(row)
report = dict(at=time.strftime("%Y-%m-%d %H:%M:%S %Z"), planned=len(expected), recorded=len(rows),
              totals={k: sum(bool(r[k]) for r in rows) for k in ("success","cup","unsafe","error","timeout")},
              done=[n for n in lanes if (base / f"lane{n}.done").exists()],
              missing=missing, items=rows)
print(json.dumps(report, indent=2))
