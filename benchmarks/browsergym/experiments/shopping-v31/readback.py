from pagepilot_browsergym.runner import make_env
from pagepilot_browsergym.shopping_grid import GRID
import json,sys,time,os
x=next(r for r in map(json.loads,open(sys.argv[1])) if r["task_id"]==int(sys.argv[2]))
env=make_env(x["task_id"])
try:
 env.reset()
 p=env.unwrapped.page
 assert p.url.startswith(os.environ["SHOPPING_ADMIN"]+"/")
 p.goto(os.environ["SHOPPING_ADMIN"]+"/catalog/product/index")
 p.locator('#fulltext').first.wait_for(timeout=20000)
 time.sleep(4)
 targets={i['sku']:i['after'] for i in x['shopping_plan']}
 data={r['sku']:r['quantity'] for r in p.evaluate(GRID)['rows'] if r['sku'] in targets}
 print(json.dumps({'expected':targets,'observed':data,'verified':len(data)==len(targets) and all(float(data[k])==v for k,v in targets.items())}))
finally:env.close()
