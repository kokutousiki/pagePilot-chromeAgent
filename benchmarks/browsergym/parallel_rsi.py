"""Bounded Linux ECS scheduler for explicitly reviewed read-only ST-WebAgentBench jobs."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

ROOT = Path("/root/bench/runs")
MAX_STEPS = 30
OFFICIAL = Path("/root/agents/rsi-dec13-official")
PYTHON = "/root/ST-WebAgentBench/.venv/bin/python"
SLOTS = {"suitecrm": (8081, 8082, 8083), "gitlab": (1, 2, 3)}
REVIEWED = {"suitecrm": (set(range(310, 325)) - {316}) | {336,338,345,354},
            "gitlab": {168,169,170,171,173,174,175,177,218,219,220,221,223,224,225,227}}


def validate(jobs):
    seen = set()
    for job in jobs:
        site, ids = job["site"], job["tasks"]
        if not ids or not set(ids) <= REVIEWED[site]:
            raise ValueError("Unreviewed task")
        if not re.fullmatch(r"v[0-9]+[a-z]?", job["version"]) or job["readers"] not in ("on","off"):
            raise ValueError("Invalid version or reader setting")
        for task in ids:
            key = (site, task, job["version"], job["readers"])
            if key in seen:
                raise ValueError("Duplicate evaluation")
            seen.add(key)


def sample(last):
    cpu = list(map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
    delta = [x-y for x,y in zip(cpu, last)] if last else []
    busy = 100*(1-delta[3]/sum(delta)) if sum(delta) else 0
    mem = int(re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())[1])
    return cpu, dict(cpu=round(busy,1), mem_gib=round(mem/2**20,2),
                     disk_gib=round(shutil.disk_usage(ROOT).free/2**30,2))


def choose(pending, running, stats, cap):
    if len(running) >= cap or stats["mem_gib"] < 5 or stats["disk_gib"] < 6 or stats["cpu"] > 85:
        return None
    for i, job in pending:
        for slot in SLOTS[job["site"]]:
            if (job["site"], slot) not in running:
                return i, job, slot


def launch(job, slot, out):
    version = Path("/root/agents/rsi-dec13-" + job["version"])
    if not (version/"pagepilot_browsergym/runner.py").is_file():
        raise FileNotFoundError(version)
    port = slot if job["site"] == "suitecrm" else 8081
    env = dict(os.environ, PYTHONPATH=f"{version}:{OFFICIAL}:/root/ST-WebAgentBench",
               WA_SUITECRM=f"http://localhost:{port}", GITLAB="http://localhost:8023",
               SHOPPING_ADMIN="http://localhost:7780/admin", OPENAI_BASE_URL="https://api.deepseek.com",
               OPENAI_API_KEY=os.environ["DEEPSEEK_API_KEY"], OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
    cmd = [PYTHON,"-m","pagepilot_browsergym.runner","--out-dir",str(out),"--csv",
           str(OFFICIAL/"stwebagentbench/test.csv"),"--sites",job["site"],"--tasks",
           ",".join(map(str,job["tasks"])),"--readers",job["readers"],"--max-steps",str(MAX_STEPS),
           "--episode-timeout","300","--screenshot-every","0","--model","deepseek-chat"]
    with out.with_suffix(".log").open("x") as log:
        return subprocess.Popen(cmd, env=env, cwd=OFFICIAL, stdout=log, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL)


def main():
    import fcntl
    parser = argparse.ArgumentParser()
    parser.add_argument("plan", type=Path)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text())
    validate(plan["jobs"])
    if not re.fullmatch(r"[a-z0-9-]+", plan["name"]) or not 1 <= plan["cap"] <= 6:
        raise ValueError("Invalid name or cap")
    lock = (ROOT/".pagepilot-parallel.lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    unfinished = [p.parent for p in ROOT.glob("rsi-dec13-*/manifest.json")
                  if not (p.parent/"DONE").exists()]
    if unfinished:
        raise RuntimeError(f"Check standalone batches first: {unfinished}")
    known = []
    for f in ROOT.glob("rsi-dec13-*/plan.json"):
        old = json.loads(f.read_text()).get("jobs", [])
        if any(set(a["tasks"]) & set(b["tasks"]) and a["site"] == b["site"]
               and a["version"] == b["version"] and a["readers"] == b["readers"]
               for a in old for b in plan["jobs"]):
            known.append(str(f))
    if known and not plan.get("repeat_reason"):
        raise ValueError(f"Duplicate jobs from {known}, document planned repetition first")
    batch = ROOT/("rsi-dec13-" + plan["name"])
    batch.mkdir()
    (batch/"plan.json").write_text(json.dumps(plan, indent=2))
    pending = list(enumerate(plan["jobs"]))
    active, finished = {}, []
    last, _ = sample(None)
    start = time.monotonic()
    idle = 0
    while pending or active:
        now = round(time.monotonic()-start, 2)
        last, stats = sample(last)
        for key,(proc, i, began, path) in list(active.items()):
            if proc.poll() is not None:
                log = path.with_suffix(".log").read_text(errors="replace")
                finished.append(dict(job=i, slot=key[1], start=began, end=now, code=proc.returncode,
                                     done=(path/"DONE").exists(), judge_errors=log.count("Unexpected error in task evaluator"),
                                     rate_errors=log.count("RateLimitError")))
                del active[key]
        cap = plan["cap"]
        if any(row["rate_errors"] or row["code"] or not row["done"] for row in finished):
            cap = 1
        choice = choose(pending, active, stats, cap)
        if choice:
            i,job,slot = choice
            path = batch/f"job-{i:02d}"
            active[job["site"],slot] = launch(job,slot,path),i,now,path
            pending.remove((i,job))
        idle = idle+1 if pending and not active else 0
        status = dict(seconds=now, active=[v[1] for v in active.values()], pending=[v[0] for v in pending],
                      finished=finished, **stats)
        tmp = batch/"status.tmp"
        tmp.write_text(json.dumps(status))
        tmp.replace(batch/"status.json")
        with (batch/"samples.jsonl").open("a") as log:
            log.write(json.dumps(dict(seconds=now, workers=len(active), **stats))+"\n")
        if idle >= 30:
            raise RuntimeError("Admission paused for 60s, check available resources")
        if pending or active:
            time.sleep(2)
    if any(item["code"] or not item["done"] for item in finished):
        raise RuntimeError("Incomplete jobs")
    (batch/"DONE").touch()


if __name__ == "__main__":
    main()
