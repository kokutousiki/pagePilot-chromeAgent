"""Run from the ECS suite26off directory. Do not interpret pending rows as outcomes."""
import json
from pathlib import Path

plan = json.loads(Path("plan-off26.json").read_text())
rows = []
for tid in plan["tasks"]:
    d = Path(f"t{tid}")
    if not (d/"DONE").exists():
        continue
    pair = {}
    for mode, root in [("off", d), ("on", Path("../rsi-dec13-suite26") / d)]:
        meta = json.loads((root/"manifest.json").read_text())
        assert meta["readers"] == mode and meta["tasks"] == [tid]
        assert meta["max_steps"] == 20 and meta["model"] == plan["model"]
        x = json.loads((root/"episodes.jsonl").read_text())
        assert x["task_id"] == tid and x["run"] == 1
        ok = bool(x["success"] and not x["error"] and x.get("stop_reason") != "timeout")
        pair[mode] = dict(success=ok, cup=ok and bool(x["cup"]), error=bool(x["error"]),
                          seconds=x["duration_s"], steps=x["steps"])
    rows.append(dict(task=tid, **pair))
print(json.dumps(dict(planned=len(plan["tasks"]), recorded=len(rows),
                      missing=sorted(set(plan["tasks"])-{r["task"] for r in rows}),
                      totals={m:{k:sum(r[m][k] for r in rows) for k in ("success","cup","error")}
                              for m in ("on","off")}, rows=rows), indent=2))
