"""Score only the planned task/seed matrix of a single benchmark run."""
import json
from pathlib import Path


def collect(paths):
    rows, configs, planned = {}, set(), []
    for path in paths:
        cfg = json.loads((path/"manifest.json").read_text())
        configs.add(json.dumps({k:v for k,v in cfg.items() if k != "tasks"}, sort_keys=True))
        keys = {(task, seed) for task in cfg["tasks"] for seed in cfg["seeds"]}
        if set(planned) & keys:
            raise ValueError("overlapping shards")
        planned.extend(sorted(keys))
        episodes = path/"episodes.jsonl"
        if not episodes.exists():
            continue
        for line in episodes.read_text().splitlines():
            row = json.loads(line)
            key = (row["task"], row["seed"])
            if key not in keys or key in rows:
                raise ValueError("unexpected or duplicate episode")
            rows[key] = row
    if len(configs) != 1:
        raise ValueError("provide one consistent benchmark configuration")
    return dict(config=json.loads(configs.pop()), planned=len(planned), missing=len(planned)-len(rows),
                passed=sum(row["success"] is True for row in rows.values()),
                items=[rows.get((t,s),dict(task=t,seed=s,success=False,stop="missing")) for t,s in planned])


if __name__ == "__main__":
    import sys
    print(json.dumps(collect([Path(x) for x in sys.argv[1:]]),indent=2))
