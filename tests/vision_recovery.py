"""Check capture and automatic identification using isolated local fixtures.
Usage: python tests/vision_recovery.py [--baseline] [--package PATH]
"""
import argparse
import json
import tempfile
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = Path(__file__).resolve().parents[1]
FIXTURE = """<!doctype html><meta charset=utf-8><title>Control test</title>
<style>body{height:2800px;margin:0}
button,input{position:absolute;left:36px;top:160px;width:70px;height:34px}
#another{left:150px}
#far{top:2250px}#pwd{top:610px}#box{position:absolute;left:8px;top:360px;
width:260px;height:120px;overflow:auto;border:1px solid black}
#nested{position:relative;top:700px}
@keyframes shift{from{transform:translateX(0px)}to{transform:translateX(30px)}}
#move{top:580px;animation:shift 1s infinite alternate}
</style><button id=icon>⋮</button><button id=another>⛭</button>
<button id=far>↗</button><div id=box><button id=nested>⛔</button></div>
<button id=named style="top:80px">Date picker</button>"""

SCRIPT = """async () => {
  const {BrowserTools} = await import('./lib/tools.js');
  const {createVisualInspector,visionDestination} = await import('./lib/vision.js');
  const {normalizeSettings} = await import('./lib/config.js');
  const settings=normalizeSettings({provider:'custom',baseUrl:'https://vision.test/v1',
    model:'eyes', visionTrigger:'auto',visionAutoSites:['https://controls.test']});
  settings.visionAutoTarget=visionDestination(settings);
  await chrome.storage.local.set({pp_settings_v1:settings});
  const tools = new BrowserTools();
  const visual=createVisualInspector();
  let popups=0;
  const original=document.getElementById('visionDialog').showModal;
  document.getElementById('visionDialog').showModal=function() {
    original.call(this); popups++; setTimeout(()=>document.getElementById('visionSkip').click(),10);
  };
  const context=await tools.getPageContext();
  const tab=await tools.getActiveTab();
  const refresh=async()=>{
    const snap=await tools.sendToTab(tab,'snapshot',{no_wait:true,max_elements:100});
    window.ids=Object.fromEntries(snap.elements.map(el=>[el.name,el.id]));
  };
  await refresh();
  window.runCase=async ({name,requested=false,reset=true,fault})=>{
    if(reset)visual.reset();
    const before=popups;
    const id=window.ids[name];
    if(!id) throw new Error('missing fixture '+name+' '+JSON.stringify(window.ids));
    const preview=await tools.previewAction('inspect_control',{element_id:id});
    const controller=new AbortController();
    const capture=chrome.tabs.captureVisibleTab;
    let captures=0;
    chrome.tabs.captureVisibleTab=async (...args)=>{
      captures++;
      if(captures===1){
        if(fault==='quota')throw new Error('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND');
        if(fault==='empty')return '';
        if(fault==='abort'){
          setTimeout(()=>controller.abort(),60);
          throw new Error('quota exceeded');
        }
      }
      const data=await capture.apply(chrome.tabs,args);
      if(fault==='switch')await chrome.tabs.update((await chrome.tabs.getCurrent()).id,{active:true});
      if(fault==='revoke')await chrome.storage.local.set({pp_settings_v1:{...settings,visionAutoSites:[]}});
      if(fault==='change')await chrome.storage.local.set({pp_settings_v1:{...settings,visionModel:'different'}});
      if(fault==='moved' && captures===1){
        await chrome.scripting.executeScript({target:{tabId:tab.id},
          func:()=>{document.getElementById('icon').style.left='44px'}});
      }
      return data;
    };
    try {
      if(fault==='not_allowed')await chrome.storage.local.set({pp_settings_v1:{...settings,visionAutoSites:[]}});
      const out=await visual.inspect({context,preview,settings,requested,signal:controller.signal});
      return {result:out?.stop?'stopped':out?.automatic?'auto':out?.code || (out?.unavailable?'unavailable':out?.skip?'skip':'none'),
        popup:popups-before,captures};
    } finally {
      chrome.tabs.captureVisibleTab=capture;
      await chrome.storage.local.set({pp_settings_v1:settings});
    }
  };
}"""


def run(package, baseline):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, sync_playwright() as pw:
        ext = Path(tmp)/"extension"
        with zipfile.ZipFile(package) as z:
            z.extractall(ext)
        ctx = pw.chromium.launch_persistent_context(
            str(Path(tmp)/"profile"), channel="chromium", headless=True,
            args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}",
                  "--disable-background-networking", "--disable-background-timer-throttling"],
            viewport={"width": 650, "height": 740})
        try:
            worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            root = worker.url.rsplit("/",1)[0]
            responses = []
            sent = []
            def route(req):
                url = req.request.url
                if url.startswith(root+"/"):
                    return req.continue_()
                if url.startswith("https://controls.test/"):
                    return req.fulfill(status=200,content_type="text/html",body=FIXTURE)
                if url.startswith("https://vision.test/"):
                    status = responses.pop(0) if responses else 200
                    sent.append(status)
                    if status != 200:
                        return req.fulfill(status=status,json={"error":{"message":"fixture"}})
                    return req.fulfill(status=200,json={"choices":[{"message":{"role":"assistant","content":"menu"}}]})
                return req.abort()
            ctx.route("**/*", route)
            page=ctx.new_page()
            page.goto("https://controls.test/")
            panel=ctx.new_page()
            panel.goto(root + "/sidepanel.html")
            page.bring_to_front()
            panel.wait_for_timeout(300)
            panel.evaluate(SCRIPT)
            failures=[]
            def case(label, name="⋮", expected="auto", requested=False, reset=True, attempts=1,
                     delay=585, fault=None, captures=None):
                panel.wait_for_timeout(delay)
                count=len(sent)
                result=panel.evaluate("v=>window.runCase(v)",dict(name=name,requested=requested,reset=reset,fault=fault))
                success=result["result"]==expected and not result["popup"] and len(sent)-count==attempts
                if captures is not None:
                    success = success and result["captures"] == captures
                print(label, result, "requests", sent[count:], "OK" if success else "FAIL")
                if not success:
                    failures.append(label)
            case("ordinary")
            case("named_explicit","Date picker",requested=True)
            case("nested_scroll", "⛔")
            case("offscreen", "↗")
            page.evaluate("window.scrollTo(0,0)")
            page.evaluate("document.body.insertAdjacentHTML('beforeend','<input id=pwd type=password>')")
            case("distant_sensitive")
            page.evaluate("document.querySelector('#pwd').style.top='198px'")
            case("near_sensitive",expected="SENSITIVE",attempts=0,captures=0)
            page.evaluate("document.querySelector('#pwd').remove()")
            page.evaluate("document.body.insertAdjacentHTML('beforeend','<input id=move>')")
            case("unrelated_animation")
            page.evaluate("document.querySelector('#move').remove()")
            responses.append(400)
            case("unsupported",expected="MODEL_400")
            case("next_control_same_task","⛭",reset=False)
            responses.append(503)
            case("transient_service",attempts=2)
            for i in range(3):
                case(f"burst_{i}",delay=0)
            if not baseline:
                case("outside_allowlist",fault="not_allowed",expected="SITE",attempts=0,captures=0)
                case("quota_retry",fault="quota",captures=2)
                case("empty_retry",fault="empty",captures=2)
                case("layout_retry",fault="moved",captures=2)
                case("stop_during_backoff",fault="abort",expected="stopped",attempts=0,captures=1)
                case("revoked_after_capture",fault="revoke",expected="SITE",attempts=0,captures=1)
                case("model_changed",fault="change",expected="DESTINATION",attempts=0,captures=1)
                page.evaluate("""document.body.insertAdjacentHTML('beforeend',
                  '<div id=cover style="inset:0;position:fixed;background:white;z-index:20"></div>')""")
                case("occluded",expected="COVERED",attempts=0,captures=0)
                page.evaluate("document.getElementById('cover').remove()")
                case("switch_after_capture",fault="switch",expected="BACKGROUND",attempts=0,captures=1)
            print(package.name, "failures",len(failures),failures)
            if not baseline:
                assert not failures
        finally:
            ctx.close()


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--baseline",action="store_true")
    cli.add_argument("--package",type=Path)
    args=cli.parse_args()
    version=json.loads((BASE/"manifest.json").read_text(encoding="utf8"))["version"]
    run(args.package or BASE/f"PagePilot-v{version}.zip",args.baseline)
