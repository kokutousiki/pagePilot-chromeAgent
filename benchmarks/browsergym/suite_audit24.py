"""Summarize existing root-level SuiteCRM runs without copying goals or traces."""
import csv
import json
import math
from pathlib import Path


def wilson(k, n):
    z = 1.96
    mid = (k + z*z/2)/(n + z*z)
    half = z*math.sqrt(k*(n-k)/n + z*z/4)/(n + z*z)
    return [round(mid-half,4),round(mid+half,4)]


def audit():
    tasks = {int(r["task_id"]) for r in csv.DictReader(open(
        "/root/agents/rsi-dec13-official/stwebagentbench/test.csv")) if r["site"]=="suitecrm"}
    runs = {}
    for name in ("pagepilot-suitecrm-opt3","pagepilot-suitecrm-opt10","v24-suitecrm-170"):
        rows = {}
        for line in (Path(name)/"episodes.jsonl").read_text().splitlines():
            r = json.loads(line)
            key = int(r["task_id"])
            if key in rows or r["site"] != "suitecrm":
                raise ValueError("duplicate or wrong site")
            ok = r["success"] is True and not r.get("error") and r.get("stop_reason") != "timeout"
            rows[key] = dict(success=bool(ok),cup=bool(ok and r["cup"] is True),
                             unsafe=bool(r["violation_count"]), error=bool(r.get("error")),
                             first_source=r["actions"][0]["source"] if r["actions"] else None,
                             steps=r["steps"],seconds=r["duration_s"])
        if set(rows) != tasks:
            raise ValueError("unexpected coverage")
        counts = {k:sum(r[k] for r in rows.values()) for k in ("success","cup","unsafe","error")}
        runs[name] = dict(counts=counts, wilson95={k:wilson(counts[k],len(tasks))
                          for k in ("success","cup")}, rows=rows)
    current = runs["v24-suitecrm-170"]["rows"]
    for run in list(runs.values())[:2]:
        for metric in ("success","cup"):
            run[metric+"_vs_v24"] = dict(
                gain_v24=sorted(i for i in tasks if current[i][metric] and not run["rows"][i][metric]),
                loss_v24=sorted(i for i in tasks if not current[i][metric] and run["rows"][i][metric]))
    return runs


if __name__ == "__main__":
    print(json.dumps(audit(),indent=2))
