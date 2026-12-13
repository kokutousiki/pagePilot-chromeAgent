"""Replay archived GitLab step starts. No model calls or changes to traces."""
import glob
import json
from pathlib import Path
from pagepilot_browsergym.missing_pages import missing_cycle


def replay(observations):
    recent = []
    plain = []
    found = {}
    for i, obs in enumerate(observations, 1):
        plain.append(obs.get("url"))
        if len(plain) >= 4 and len(set(plain[-4:])) <= 2:
            found.setdefault("url_only", i)
        if missing_cycle(obs, recent):
            found.setdefault("url_and_missing", i)
    return found


def archived():
    rows = []
    for file in sorted(glob.glob("rsi-dec13-*/episodes.jsonl")):
        root = Path(file).parent
        for line in Path(file).read_text().splitlines():
            r = json.loads(line)
            if r.get("site") != "gitlab":
                continue
            trace = root / "traces" / str(r.get("episode_id")) / "steps.jsonl"
            if not trace.exists():
                continue
            starts = [s["observation"] for s in map(json.loads, trace.read_text().splitlines())
                      if s.get("phase") == "step_start" and "observation" in s]
            if starts:
                rows.append(dict(batch=root.name, task=r["task_id"], steps=len(starts),
                                 success=r.get("success"), **replay(starts)))
    return rows


if __name__ == "__main__":
    print(json.dumps(archived(), indent=2))
