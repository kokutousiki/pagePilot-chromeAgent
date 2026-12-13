"""Per-job metrics and measured wall time. Never combine variants as one score."""
import json
from pathlib import Path
import sys
from compare_runs import paired_report


def summarize(batch):
    if not (batch/"DONE").exists():
        raise ValueError("batch is incomplete")
    jobs = json.loads((batch/"plan.json").read_text())["jobs"]
    state = json.loads((batch/"status.json").read_text())
    samples = [json.loads(x) for x in (batch/"samples.jsonl").read_text().splitlines()]
    costs = []
    results = []
    for i, job in enumerate(jobs):
        folder = batch/f"job-{i:02d}"
        record = paired_report([folder],job["tasks"],1)[folder.name]
        costs.extend(item["duration_s"] or 0 for item in record["items"])
        results.append(dict(job=i, **job, metrics=record))
    return dict(name=batch.name, seconds=state["seconds"], jobs=results,
                peak_workers=max(x["workers"] for x in samples),
                peak_cpu=max(x["cpu"] for x in samples),
                min_available_gib=min(x["mem_gib"] for x in samples),
                min_disk_gib=min(x["disk_gib"] for x in samples),
                episode_seconds=round(sum(costs),2),
                overlap_ratio=round(sum(costs)/state["seconds"],2),
                execution=state["finished"])


if __name__ == "__main__":
    print(json.dumps(summarize(Path(sys.argv[1])),indent=2))
