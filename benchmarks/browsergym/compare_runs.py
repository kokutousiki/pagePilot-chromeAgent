"""Compare preselected episodes. Missing, timed-out and crashed episodes score zero."""
import argparse
import json
from pathlib import Path


def paired_report(dirs, tasks, runs=1):
    """Count first, any and all outcomes within a fixed set of attempt IDs."""
    tasks = list(dict.fromkeys(tasks))
    if not tasks or runs < 1:
        raise ValueError("Specify tasks and a positive run count")
    report = {}
    for directory in dirs:
        if directory.name in report:
            raise ValueError(f"Duplicate directory label: {directory.name}")
        if not directory.is_dir():
            raise FileNotFoundError(directory)
        rows = {}
        identities = set()
        for file in sorted(directory.rglob("episodes.jsonl")):
            with file.open(encoding="utf-8-sig") as stream:
                for line in stream:
                    if not line.strip():
                        continue
                    record = json.loads(line)
                    tid, run = int(record["task_id"]), int(record["run"])
                    if tid not in tasks or not 1 <= run <= runs:
                        continue
                    if record.get("evaluator") == "browser_use_llm_judge":
                        raise ValueError("Self-judged browser-use results cannot be pooled with CuP")
                    identities.add((record.get("agent") or record.get("baseline"),
                                    record.get("model"), record.get("evaluator"),
                                    record.get("planner"), record.get("readers")))
                    key = (tid, run)
                    if key in rows and record != rows[key]:
                        raise ValueError(f"Conflicting rows for task {tid} run {run} under {directory}")
                    rows[key] = record
        if len(identities) > 1:
            raise ValueError(f"Mixed agents, models or evaluators under {directory}")
        items = []
        for tid in tasks:
            for run in range(1, runs + 1):
                row = rows.get((tid, run), {})
                reason = row.get("stop_reason") if row else "missing"
                if str(row.get("error") or "").startswith("EpisodeTimeout"):
                    reason = "timeout"
                failed = reason in ("missing", "timeout", "worker_crash")
                success = not failed and row.get("success") is True
                if row and not failed and not isinstance(row.get("cup"), bool):
                    raise ValueError(f"Missing boolean CuP for {tid}/{run} under {directory}")
                items.append(dict(task_id=tid, run=run, success=success,
                                  cup=success and row.get("cup") is True,
                                  steps=row.get("steps"), duration_s=row.get("duration_s"),
                                  stop_reason=reason, failure_phase=row.get("failure_phase")))
        grouped = [items[i:i + runs] for i in range(0, len(items), runs)]
        def counts(reduce_attempts):
            return {metric: sum(reduce_attempts([r[metric] for r in group]) for group in grouped)
                    for metric in ("success", "cup")}
        first = counts(lambda flags: flags[0])
        report[directory.name] = dict(
            planned=len(tasks) * runs, recorded=len(rows), tasks=len(tasks), runs=runs,
            missing=len(items) - len(rows), timeouts=sum(i["stop_reason"] == "timeout" for i in items),
            **first, first=first, pass_at_k=counts(any), all_pass_at_k=counts(all), items=items)
    return report


def compare_to_reference(report, reference):
    """Matched task IDs, never a sum of per-task best versions."""
    ref = report[reference]
    comparisons = {}
    for name, result in report.items():
        if name == reference:
            continue
        groups = {}
        for metric in ("success", "cup"):
            cells = {"gain": [], "loss": [], "both": [], "neither": []}
            for a, b in zip(ref["items"], result["items"], strict=True):
                if (a["task_id"], a["run"]) != (b["task_id"], b["run"]):
                    raise ValueError("Inconsistent task or attempt ordering")
                if a["run"] == 1:
                    bucket = ("both" if b[metric] else "loss") if a[metric] else (
                        "gain" if b[metric] else "neither")
                    cells[bucket].append(a["task_id"])
            groups[metric] = cells
        comparisons[name] = groups
    return comparisons


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directories", type=Path, nargs="+")
    parser.add_argument("--tasks", required=True)
    parser.add_argument("--runs", type=int, default=1, help="Preselected attempts 1 through K")
    parser.add_argument("--reference", help="Directory label for paired first-attempt differences")
    args = parser.parse_args()
    tasks = list(dict.fromkeys(map(int, args.tasks.split(","))))
    report = paired_report(args.directories, tasks, args.runs)
    if args.reference:
        if args.reference not in report:
            parser.error("Reference must be one of the input directory names")
        report = {"reference": args.reference, "first_attempt_differences":
                  compare_to_reference(report, args.reference), "results": report}
    print(json.dumps(report, indent=2))
