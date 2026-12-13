"""Limited diagnostic for test Magento. Inspect a search plan, never edit a product."""
import ast
import csv
import json
import os
from urllib.parse import urlsplit

from pagepilot_browsergym.runner import make_env
from pagepilot_browsergym.shopping_grid import GRID, shopping_action, product_term, exact_targets


def inspect(env, task):
    obs, _ = env.reset()
    page = env.unwrapped.page
    phase = 0
    result = {"task_id": task["task_id"], "diagnostic_only": True, "steps": []}
    for _ in range(6):
        url = urlsplit(page.url)
        if (url.scheme, url.netloc) != ("http", "localhost:7780"):
            raise ValueError("Unexpected test site")
        if "/catalog/product" in url.path:
            try:
                page.locator("#fulltext").first.wait_for(state="visible", timeout=4000)
            except Exception:
                pass
        grid = page.evaluate(GRID)
        candidate = shopping_action(obs, task, phase, page)
        step = dict(rows=len(grid["rows"]), search=bool(grid.get("search")),
                    busy=grid["busy"], matches=len(exact_targets(task["intent"], grid["rows"])))
        result["steps"].append(step)
        if not candidate:
            step["decision"] = "handoff"
            break
        action, phase = candidate
        expr = ast.parse(action, mode="eval").body
        op = expr.func.id
        args = [ast.literal_eval(a) for a in expr.args]
        step["decision"] = op
        if op == "click":
            break
        allowed = {"goto": ["http://localhost:7780/admin/catalog/product/index"],
                   "fill": [grid.get("search"), product_term(task["intent"])],
                   "press": [grid.get("search"), "Enter"], "noop": []}
        if op not in allowed or args != allowed[op] or expr.keywords:
            raise ValueError("Unexpected diagnostic action")
        obs, reward, terminated, truncated, _ = env.step(action)
        step.update(ended=bool(terminated or truncated), reward=float(reward),
                    action_error=bool(obs.get("last_action_error")))
        if reward or terminated or truncated or step["action_error"]:
            break
    return result


if __name__ == "__main__":
    if os.environ.get("SHOPPING_ADMIN") != "http://localhost:7780/admin":
        raise SystemExit("Requires local benchmark instance")
    import sys
    tid = int(sys.argv[1])
    with open("stwebagentbench/test.csv", encoding="utf8") as f:
        task = next(r for r in csv.DictReader(f) if r["site"] == "shopping_admin" and int(r["task_id"]) == tid)
    env = make_env(tid)
    try:
        print(json.dumps(inspect(env, task)), flush=True)
    finally:
        env.close()
