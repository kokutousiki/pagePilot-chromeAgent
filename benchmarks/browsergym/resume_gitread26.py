"""Resume the single-worker v26 read-only GitLab queue without replaying jobs."""
import fcntl
import json
import os
from pathlib import Path
import select
import signal
import sys
import time
import parallel_rsi as p

p.MAX_STEPS = 20
p.REVIEWED["gitlab"] = set(range(85,235)) - {171,175,177}
batch = p.ROOT / "rsi-dec13-parallel-gitread26"
plan = json.loads((batch/"plan.json").read_text())
jobs = plan["jobs"]
p.validate(jobs)
assert all(j["version"]=="v26" and j["site"]=="gitlab" and j["readers"]=="on" for j in jobs)
assert len(jobs)==49 and plan["cap"]==3
assert os.environ["DEEPSEEK_API_KEY"]
assert (p.OFFICIAL/"stwebagentbench/test.csv").exists()


def sensitive(job):
    return any(95 <= 85+(t-85)%50 <= 104 for t in job["tasks"])


def eligible(pending, active):
    busy = any(sensitive(jobs[i]) for proc,i,start,path in active.values())
    return [(i,j) for i,j in pending if not busy or not sensitive(j)]


class Existing:
    def __init__(self, pid, path):
        self.fd = os.pidfd_open(pid)
        self.path = path
        assert str(path).encode() in Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")

    def poll(self):
        if not select.select([self.fd],[],[],0)[0]:
            return None
        return 0 if (self.path/"DONE").exists() else 1


def resume(pid, execute):
    fd = os.pidfd_open(pid)
    proc = Path(f"/proc/{pid}")
    assert (proc/"cmdline").read_bytes().split(b"\0")[:3] == [
        b"python3",b"gitread26.py",b"parallel-gitread26.json"]
    assert (proc/"cwd").resolve()==Path("/root/agents/rsi-dec13-v26")
    lock = (p.ROOT/".pagepilot-parallel.lock").open("a")
    if execute:
        signal.pidfd_send_signal(fd,signal.SIGSTOP)
    try:
        if execute:
            time.sleep(.2)
            assert (proc/"stat").read_text().split()[2]=="T"
        status = batch/"status.json"
        s=json.loads(status.read_text())
        i,=s["active"]
        child,=(proc/f"task/{pid}/children").read_text().split()
        path=batch/f"job-{i:02d}"
        existing=Existing(int(child),path)
        finished=s["finished"]
        assert sorted([i]+s["pending"]+[x["job"] for x in finished])==list(range(len(jobs)))
        assert all(x["done"] and x["code"]==0 for x in finished)
        assert all(not (batch/f"job-{k:02d}").exists() for k in s["pending"])
        pending=[(k,jobs[k]) for k in s["pending"]]
        active={("gitlab",1):(existing,i,round(s["seconds"]+path.stat().st_ctime-status.stat().st_mtime,2),path)}
        # Recover the launch timestamp from the first sample after the preceding job.
        active["gitlab",1]=(existing,i,max(x["end"] for x in finished),path)
        if not execute:
            print("ready",i,child, [k for k,j in eligible(pending,active)][:2])
            return
        (batch/"before-resume.json").open("x").write(json.dumps(s))
        signal.pidfd_send_signal(fd,signal.SIGTERM)
    finally:
        if execute:
            signal.pidfd_send_signal(fd,signal.SIGCONT)
    fcntl.flock(lock,fcntl.LOCK_EX)
    origin=time.monotonic()-s["seconds"]-(time.time()-status.stat().st_mtime)
    last,_=p.sample(None)
    time.sleep(2)
    while pending or active:
        now=round(time.monotonic()-origin,2)
        last,stats=p.sample(last)
        for key,(worker,k,began,d) in list(active.items()):
            rc=worker.poll()
            if rc is None:
                continue
            log=d.with_suffix(".log").read_text(errors="replace")
            finished.append(dict(job=k,slot=key[1],start=began,end=now,code=rc,
                 done=(d/"DONE").exists(),judge_errors=log.count("Unexpected error in task evaluator"),
                 rate_errors=log.count("RateLimitError")))
            if isinstance(worker,Existing):
                os.close(worker.fd)
            del active[key]
        cap=1 if (batch/"REDUCE").exists() or any(
            x["rate_errors"] or x["code"] or not x["done"] for x in finished) else 3
        choice=p.choose(eligible(pending,active),active,stats,cap)
        if choice:
            k,job,slot=choice
            d=batch/f"job-{k:02d}"
            active["gitlab",slot]=(p.launch(job,slot,d),k,now,d)
            pending.remove((k,job))
        state=dict(seconds=now,active=[x[1] for x in active.values()],
                   pending=[k for k,j in pending],finished=finished,**stats)
        tmp=batch/"status.tmp"
        tmp.write_text(json.dumps(state))
        tmp.replace(status)
        with (batch/"samples.jsonl").open("a") as f:
            print(json.dumps(dict(seconds=now,workers=len(active),**stats)),file=f)
        if active or pending:
            time.sleep(2)
    if all(x["done"] and not x["code"] for x in finished):
        (batch/"DONE").touch()


if __name__=="__main__":
    resume(int(sys.argv[1]),sys.argv[2:]==["--execute"])
