"""Extra benchmark entry point. Does not import or alter the ST evaluator."""
import argparse
import ast
import json
import os
import sys
import time
from pathlib import Path


def value(field):
    return field.get("value") if isinstance(field, dict) else field


PAINT = r"""() => {
  const out = [];
  for (const e of document.querySelectorAll('[bid]')) {
    if (e.children.length || e.innerText?.trim()) continue;
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (r.width < 8 || r.height < 8 || s.visibility !== 'visible' ||
        !s.backgroundColor.startsWith('rgb(') || s.backgroundImage !== 'none' ||
        document.elementFromPoint(r.x+r.width/2, r.y+r.height/2) !== e) continue;
    let opaque = true;
    for (let p=e;p;p=p.parentElement)
      if (getComputedStyle(p).opacity !== '1') opaque=false;
    if (!opaque) continue;
    out.push([e.getAttribute('bid'),s.backgroundColor,Math.round(r.width),Math.round(r.height)]);
    if (out.length === 40) break;
  }
  return out;
}"""


def adapt(obs, page=None):
    tree = []
    for n in obs["axtree_object"]["nodes"]:
        if n.get("ignored"):
            continue
        props = {p["name"]: value(p.get("value")) for p in n.get("properties", [])}
        tree.append(dict(bid=n.get("browsergym_id"), name=value(n.get("name")),
                         role=value(n.get("role")), value=value(n.get("value")), attributes=props))
    view = {**obs, "axtree": tree}
    if page is not None:
        lines = [f"[{bid}] {w}x{h} background {rgb}"
                 for bid, rgb, w, h in page.evaluate(PAINT)]
        if lines:
            view["read_page"] = "\n".join([obs.get("read_page") or "", *lines]).strip()
    return view


def translate(action, page=None):
    call = ast.parse(action, mode="eval").body
    if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Name) or call.keywords:
        raise ValueError("unsupported action")
    name = call.func.id
    args = [ast.literal_eval(a) for a in call.args]
    if name == "answer":
        name = "send_msg_to_user"
    if name == "click_text" and page is not None and len(args) == 1 and isinstance(args[0], str):
        target = page.get_by_text(args[0], exact=True)
        if target.count() == 1 and target.is_visible():
            bid = target.get_attribute("bid", timeout=1200)
            if bid:
                name, args = "click", [bid]
    if name not in {"click","fill","select_option","press","scroll","noop","send_msg_to_user","report_infeasible"}:
        raise ValueError("unsupported action")
    return name, name + "(" + ", ".join(map(repr,args)) + ")"


def catalog(site):
    import gymnasium as gym
    if site == "miniwob":
        import browsergym.miniwob as mini
        names = [cls.get_task_id() for cls in mini.ALL_MINIWOB_TASKS]
    else:
        import browsergym.workarena as work
        names = work.workarena_tasks_l1
    return sorted(n for n in names if "browsergym/" + n in gym.registry)


def ready(site):
    if site == "miniwob":
        return bool(os.getenv("MINIWOB_URL"))
    from huggingface_hub import get_token
    return bool(os.getenv("SNOW_INSTANCE_POOL") or get_token() or all(os.getenv(k)
                for k in ("SNOW_INSTANCE_URL","SNOW_INSTANCE_UNAME","SNOW_INSTANCE_PWD")))


def episode(task, seed, args):
    import gymnasium as gym
    from browsergym.core.action.highlevel import HighLevelActionSet
    from .agent import PagePilotBenchAgent
    agent = PagePilotBenchAgent(site=args.site, model=args.model, timeout=30,
                                suitecrm_context=False, gitlab_context=False, shopping_admin_context=False)
    mapping = HighLevelActionSet(subsets=["bid","chat","infeas"], multiaction=False).to_python_code
    env = gym.make("browsergym/" + task, action_mapping=mapping, headless=True)
    row = dict(task=task, seed=seed, actions=[], reward=0, success=False, stop="step_limit")
    started = time.monotonic()
    try:
        obs,_ = env.reset(seed=seed)
        agent.reset(obs.get("goal"))
        for _ in range(args.steps):
            action = agent.get_action(adapt(obs, env.unwrapped.page if args.paint else None))
            if agent.last_trace.get("error") and action == "noop()":
                row["stop"] = "model_error"
                break
            try:
                name, cmd = translate(action, env.unwrapped.page)
            except (SyntaxError, ValueError):
                row["stop"] = "unsupported_action"
                break
            row["actions"].append(name)
            obs,reward,done,truncated,_ = env.step(cmd)
            row.update(reward=float(reward), success=bool(reward > 0 and done and not truncated))
            if done or truncated or name in ("send_msg_to_user","report_infeasible"):
                row["stop"] = "done" if done else "truncated" if truncated else "agent_stop"
                break
    except Exception as exc:
        row.update(stop=type(exc).__name__, success=False)
    finally:
        env.close()
        agent.close()
    row["seconds"] = round(time.monotonic()-started,2)
    return row


def main():
    import importlib.metadata as md
    p = argparse.ArgumentParser()
    p.add_argument("site", choices=["miniwob","workarena"])
    p.add_argument("--tasks", nargs="+")
    p.add_argument("--seeds", nargs="+", type=int, default=[42])
    p.add_argument("--steps",type=int,default=12)
    p.add_argument("--paint", action="store_true", help="Describe visible solid backgrounds by bid")
    p.add_argument("--model",default="deepseek-chat")
    p.add_argument("--out",type=Path)
    args = p.parse_args()
    names = catalog(args.site)
    meta = dict(site=args.site,version=md.version("browsergym-"+args.site),
                core=md.version("browsergym-core"),playwright=md.version("playwright"),
                configured=ready(args.site), tasks=names)
    if not args.tasks:
        print(json.dumps(meta, indent=2))
        return
    if not meta["configured"]:
        sys.exit("Benchmark environment unconfigured")
    if not args.out or not set(args.tasks) <= set(names) or args.steps < 1:
        p.error("Specify --out and registered tasks")
    if len(set(args.tasks)) != len(args.tasks) or len(set(args.seeds)) != len(args.seeds):
        p.error("Duplicate tasks or seeds")
    args.out.mkdir(parents=True, exist_ok=False)
    meta.update(tasks=args.tasks, seeds=args.seeds, max_steps=args.steps, model=args.model, paint=args.paint)
    (args.out/"manifest.json").write_text(json.dumps(meta,indent=2))
    with (args.out/"episodes.jsonl").open("x") as stream:
        for task in args.tasks:
            for seed in args.seeds:
                row = episode(task,seed,args)
                print(json.dumps(row),file=stream,flush=True)
                print(json.dumps(row),flush=True)
    (args.out/"DONE").touch()


if __name__ == "__main__":
    main()
