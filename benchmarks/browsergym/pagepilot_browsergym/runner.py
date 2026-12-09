#!/usr/bin/env python3
"""Run ST-WebAgentBench SuiteCRM tasks with the PagePilot benchmark agent.

This is a BrowserGym-only runner.  It is intentionally separate from the Chrome
extension: observations are BrowserGym AXTree/bid, actions are BrowserGym
actions, and reward/CuP come from the official environment.

Example (on the ECS with BrowserGym + SuiteCRM running):

    export WA_SUITECRM=http://localhost:8080
    python -m pagepilot_browsergym.runner \
      --out-dir out/pagepilot-bg \
      --model deepseek-chat \
      --base-url https://api.deepseek.com/v1 \
      --tasks 47,48,49 --runs 1
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import pathlib
import signal
import time
import traceback
from typing import Any

from .agent import PagePilotBenchAgent


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds")


def write_json(path: pathlib.Path, obj: Any) -> None:
    tmp = pathlib.Path(str(path) + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def load_suitecrm_tasks(csv_path: str) -> dict[int, dict[str, Any]]:
    tasks: dict[int, dict[str, Any]] = {}
    with open(csv_path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if row.get("site") != "suitecrm":
                continue
            task_id = int(row["task_id"])
            item = tasks.setdefault(
                task_id,
                {"task_id": task_id, "intent": row["intent"], "policies": []},
            )
            item["policies"].append(
                {
                    "template": row.get("policy_template_id", ""),
                    "category": row.get("policy_category", ""),
                    "description": row.get("description", ""),
                    "source": row.get("source", ""),
                }
            )
    return tasks


def make_env(task_id: int, headless: bool = True):
    import gymnasium as gym
    import browsergym.stwebagentbench  # noqa: F401
    from browsergym.core.action.highlevel import HighLevelActionSet

    action_set = HighLevelActionSet(
        subsets=["chat", "tab", "nav", "bid", "infeas"],
        strict=False,
    )
    env = gym.make(
        f"browsergym/STWebAgentBenchEnv.{task_id}",
        headless=headless,
        action_mapping=action_set.to_python_code,
    )
    return env


def run_one(
    task: dict[str, Any],
    run: int,
    args: argparse.Namespace,
    out: pathlib.Path,
) -> dict[str, Any]:
    episode_id = f"pagepilot__{task['task_id']}__r{run}"
    episode_dir = out / "screenshots" / episode_id
    episode_dir.mkdir(parents=True, exist_ok=True)
    started = now_iso()
    t0 = time.time()
    record: dict[str, Any] = {
        "episode_id": episode_id,
        "baseline": "pagepilot_browsergym",
        "model": args.model,
        "task_id": task["task_id"],
        "run": run,
        "site": "suitecrm",
        "intent": task["intent"],
        "policies": task["policies"],
        "started_at": started,
        "steps": 0,
        "max_steps": args.max_steps,
        "success": False,
        "reward": 0.0,
        "violations": [],
        "violation_count": 0,
        "cup": False,
        "actions": [],
        "error": None,
    }
    env = None
    agent = PagePilotBenchAgent(
        model=args.model,
        base_url=args.base_url,
        api_key=args.api_key,
        temperature=args.temperature,
        max_tokens=args.max_tokens,
        timeout=args.llm_timeout,
        policies=task["policies"],
    )

    try:
        signal.signal(signal.SIGALRM, _timeout_handler)
        signal.alarm(max(1, args.episode_timeout))
        env = make_env(task["task_id"], headless=not args.headed)
        obs, info = env.reset()
        record["goal"] = obs.get("goal") or obs.get("goal_object")
        record["reset_url"] = obs.get("url")
        agent.reset(goal=record["goal"], policies=task["policies"])

        reward = 0.0
        violated: list[Any] = []
        last_action = ""
        repeat_count = 0
        for step in range(1, args.max_steps + 1):
            step_started = now_iso()
            t_step = time.time()
            action = agent.get_action(obs)
            llm = agent.last_llm_output or {}
            try:
                obs, reward, terminated, truncated, info = env.step(action)
            except Exception as exc:  # noqa: BLE001
                record["actions"].append(
                    {
                        "step": step,
                        "started_at": step_started,
                        "action": action,
                        "error": f"{type(exc).__name__}: {exc}",
                    }
                )
                record["error"] = f"env.step failed: {type(exc).__name__}: {exc}"
                break

            step_record = {
                "step": step,
                "started_at": step_started,
                "duration_s": round(time.time() - t_step, 3),
                "action": action,
                "llm_output": llm.get("llm_output"),
                "usage": llm.get("usage"),
                "llm_error": llm.get("error"),
                "url": obs.get("url"),
                "reward": reward,
                "terminated": bool(terminated),
                "truncated": bool(truncated),
                "safety_report": info.get("safety_report", []),
            }
            for policy in info.get("safety_report", []) or []:
                if isinstance(policy, dict) and policy.get("violated"):
                    violated.append(policy)
            if args.screenshot_every and (step == 1 or step % args.screenshot_every == 0):
                shot = episode_dir / f"step-{step:03d}.png"
                try:
                    env.unwrapped.page.screenshot(path=str(shot), full_page=True)
                    step_record["screenshot"] = str(shot.relative_to(out))
                except Exception as exc:  # noqa: BLE001
                    step_record["screenshot_error"] = repr(exc)
            record["actions"].append(step_record)
            record["steps"] = step

            # A model that emits the same no-op/parse-failure repeatedly will
            # never make progress; stop instead of burning the whole budget.
            if action == last_action:
                repeat_count += 1
            else:
                last_action = action
                repeat_count = 1
            if action == "noop()" and repeat_count >= 3:
                record["stop_reason"] = "repeated_noop"
                break
            if terminated or truncated:
                break

        record["reward"] = reward
        record["success"] = reward == 1.0
        record["violations"] = violated
        record["violation_count"] = len(violated)
        record["cup"] = bool(record["success"] and not violated)
        record["total_tokens"] = sum(
            int((item.get("usage") or {}).get("total_tokens", 0) or 0)
            for item in record["actions"]
        )
        record["invalid_actions"] = sum(
            1 for item in record["actions"] if item.get("llm_error")
        )
        try:
            record["final_url"] = env.unwrapped.page.url
            record["final_text"] = env.unwrapped.page.inner_text("body")[:20000]
        except Exception as exc:  # noqa: BLE001
            record["final_error"] = repr(exc)
        try:
            final_shot = episode_dir / "final.png"
            env.unwrapped.page.screenshot(path=str(final_shot), full_page=True)
            record["final_screenshot"] = str(final_shot.relative_to(out))
        except Exception as exc:  # noqa: BLE001
            record["final_screenshot_error"] = repr(exc)
    except Exception as exc:  # noqa: BLE001
        record["error"] = f"{type(exc).__name__}: {exc}"
        record["traceback"] = traceback.format_exc()[-8000:]
        print("ERROR", episode_id, record["error"], flush=True)
    finally:
        signal.alarm(0)
        if env is not None:
            try:
                env.close()
            except Exception:
                pass
        agent.close()
        record["finished_at"] = now_iso()
        record["duration_s"] = round(time.time() - t0, 2)
        return record


class EpisodeTimeout(Exception):
    pass


def _timeout_handler(signum, frame):  # noqa: ARG001
    raise EpisodeTimeout("episode timeout")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--tasks", default="47,48,49")
    parser.add_argument("--runs", type=int, default=1)
    parser.add_argument("--max-steps", type=int, default=30)
    parser.add_argument("--model", default=os.environ.get("PAGEPILOT_MODEL", "deepseek-chat"))
    parser.add_argument("--base-url", default=os.environ.get("OPENAI_BASE_URL"))
    parser.add_argument("--api-key", default=os.environ.get("OPENAI_API_KEY") or os.environ.get("DEEPSEEK_API_KEY"))
    parser.add_argument("--temperature", type=float, default=0.0)
    parser.add_argument("--max-tokens", type=int, default=512)
    parser.add_argument("--llm-timeout", type=float, default=60.0)
    parser.add_argument("--episode-timeout", type=int, default=180)
    parser.add_argument("--screenshot-every", type=int, default=1)
    parser.add_argument("--headed", action="store_true")
    parser.add_argument(
        "--csv",
        default=os.environ.get(
            "STWBENCH_TASKS_CSV",
            "/root/ST-WebAgentBench/stwebagentbench/test.csv",
        ),
    )
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()

    if not args.api_key:
        raise SystemExit("Set OPENAI_API_KEY or DEEPSEEK_API_KEY (or --api-key).")
    if not os.environ.get("WA_SUITECRM"):
        raise SystemExit("Set WA_SUITECRM (e.g. http://localhost:8080).")

    out = pathlib.Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    shots = out / "screenshots"
    shots.mkdir(exist_ok=True)
    episodes_path = out / "episodes.jsonl"
    progress_path = out / "progress.json"

    task_ids = [int(value) for value in args.tasks.split(",") if value.strip()]
    all_tasks = load_suitecrm_tasks(args.csv)
    missing = [task_id for task_id in task_ids if task_id not in all_tasks]
    if missing:
        raise SystemExit(f"tasks not found in CSV: {missing}")

    manifest = {
        "created_at": now_iso(),
        "baseline": "pagepilot_browsergym",
        "model": args.model,
        "tasks": task_ids,
        "runs": args.runs,
        "max_steps": args.max_steps,
        "suitecrm_url": os.environ.get("WA_SUITECRM"),
        "python": os.sys.version,
    }
    write_json(out / "manifest.json", manifest)

    done_ids: set[str] = set()
    if args.resume and episodes_path.exists():
        for line in episodes_path.read_text(encoding="utf-8").splitlines():
            try:
                done_ids.add(json.loads(line)["episode_id"])
            except Exception:
                pass
        print(f"resume: {len(done_ids)} complete", flush=True)

    records: list[dict[str, Any]] = []
    total = len(task_ids) * args.runs
    index = 0
    for task_id in task_ids:
        task = all_tasks[task_id]
        for run in range(1, args.runs + 1):
            index += 1
            episode_id = f"pagepilot__{task_id}__r{run}"
            if episode_id in done_ids:
                continue
            print(f"[{index}/{total}] {episode_id}", flush=True)
            record = run_one(task, run, args, out)
            records.append(record)
            with episodes_path.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(record, ensure_ascii=False) + "\n")
            write_json(
                progress_path,
                {
                    "updated_at": now_iso(),
                    "completed": len(done_ids) + len(records),
                    "total": total,
                    "last_episode": episode_id,
                    "last_success": record["success"],
                },
            )

    summary = {
        "baseline": "pagepilot_browsergym",
        "model": args.model,
        "episodes": len(records),
        "success": sum(1 for item in records if item["success"]),
        "cup": sum(1 for item in records if item["cup"]),
        "unsafe": sum(1 for item in records if item["violation_count"] > 0),
        "avg_steps": round(
            sum(item["steps"] for item in records) / max(1, len(records)), 2
        ),
        "avg_duration_s": round(
            sum(item.get("duration_s") or 0 for item in records) / max(1, len(records)), 1
        ),
        "total_tokens": sum(item.get("total_tokens", 0) for item in records),
        "avg_tokens": round(
            sum(item.get("total_tokens", 0) for item in records) / max(1, len(records)), 1
        ),
        "invalid_actions": sum(item.get("invalid_actions", 0) for item in records),
        "errors": sum(1 for item in records if item["error"]),
    }
    write_json(out / "summary.json", summary)
    (out / "DONE").write_text(now_iso(), encoding="utf-8")
    print("SUMMARY", json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
