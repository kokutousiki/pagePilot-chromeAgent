"""Exercise a two-year popup and screenshot retries with no external requests."""
import base64
import json
import struct
import tempfile
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = """<!doctype html><meta charset=utf-8><title>Month range fixture</title>
<style>*{box-sizing:border-box}body{margin:0}
#start{position:absolute;top:170px;left:200px;width:150px}
#icon{position:absolute;top:65px;left:20px}
#popup{position:absolute;left:180px;top:150px;width:900px;background:white;border:1px solid #aaa}
#popup input{width:48%;margin:5px;height:40px}
#years{display:flex}section{width:50%;text-align:center}
h3{margin:0;padding:10px;background:#eee}
.grid{display:grid;grid-template-columns:repeat(3,1fr)}
.cell{padding:17px;cursor:pointer}.selected{background:orange}
#confirm{height:36px;float:right}
#private{position:absolute;top:30px;left:1000px;width:130px;height:42px;background:red}
</style>
<button id=icon>⋮</button><input id=private value="MASK-ME">
<input id=start placeholder="起始日期"><div id=popup role=dialog>
<input id=from value="2022-06"><input id=to value="2022-01">
<div id=years></div><button id=confirm>确定</button></div><output id=result></output>
<script>
const q=s=>document.querySelector(s);
window.clicks=[];
q('#to').oninput=()=>{q('#from').value=q('#to').value;q('#to').value='2022-01'};
function draw(){
  q('#years').innerHTML='';
  for(const y of [2018,2022]){
    const side=document.createElement('section');
    side.innerHTML='<h3>'+y+'</h3><div class=grid></div>';
    for(let m=1;m<=12;m++){
      const iso=y+'-'+String(m).padStart(2,'0');
      const cell=document.createElement('div');
      cell.className='cell'+(m===1?' selected':'');
      cell.textContent=m+'月';
      cell.addEventListener('click',()=>{
        window.clicks.push(iso);
        q(y===2018?'#from':'#to').value=iso;
        draw();
      });
      side.lastChild.append(cell);
    }
    q('#years').append(side);
  }
}
draw();
q('#confirm').onclick=()=>{q('#result').textContent=q('#from').value+' to '+q('#to').value};
</script>"""

INIT = """async () => {
 const {BrowserTools}=await import('./lib/tools.js');
 const {createVisualInspector,visionDestination}=await import('./lib/vision.js');
 const {normalizeSettings}=await import('./lib/config.js');
 const site='https://month.test';
 const settings=normalizeSettings({provider:'custom',baseUrl:'https://eyes.test/v1',model:'eye',
   visionTrigger:'auto',visionAutoSites:[site]});
 settings.visionAutoTarget=visionDestination(settings);
 window.setWide=async allow=>{
   settings.visionViewportSites=allow?[site]:[];
   await chrome.storage.local.set({pp_settings_v1:settings});
 };
 await setWide(false);
 const tools=new BrowserTools(), inspector=createVisualInspector();
 const tab=await tools.getActiveTab(), context=await tools.getPageContext();
 window.refreshIds=async()=>{
   const s=await tools.sendToTab(tab,'snapshot',{no_wait:true});
   window.ids=Object.fromEntries(s.elements.map(el=>[el.name,el.id]));
   return s.month_ranges;
 };
 window.previewId=async id=>tools.previewAction('click_element',{element_id:id});
 let captures=0, popped=0;
 const capture=chrome.tabs.captureVisibleTab;
 chrome.tabs.captureVisibleTab=async (...args)=>{
   captures++;
   return capture.apply(chrome.tabs,args);
 };
 document.getElementById('visionDialog').showModal=()=>{popped++;document.getElementById('visionSkip').click()};
 window.look=async ({name,fault})=>{
   inspector.reset();
   const preview=await tools.previewAction('inspect_control',{element_id:ids[name]});
   if(!preview?.approvalId)throw Error('No preview: '+name+' '+JSON.stringify(ids));
   const before=captures;
   const out=await inspector.inspect({context,preview,settings,signal:new AbortController().signal,requested:true,
     onStatus:t=>{if(fault==='revoke' && t.includes('复核网页'))chrome.storage.local.set({pp_settings_v1:{...settings,visionViewportSites:[]}})}});
   return {...out,captures:captures-before,popped};
 };
 window.actOn=async ({name,command='click',text})=>{
   const id=ids[name], preview=await previewId(id);
   if(!preview.approvalId)return preview.code;
   try{
    const result=await tools.sendToTab(tab,command,{element_id:id,text},
      {approvalId:preview.approvalId,url:context.url,tabId:context.tabId,confirmed:true});
    return result.ok;
   }catch(e){return e.code}
 };
}"""


def run():
    version=json.loads((ROOT/"manifest.json").read_text(encoding="utf-8"))["version"]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, sync_playwright() as pw:
        ext=Path(tmp)/"extension"
        with zipfile.ZipFile(ROOT/f"PagePilot-v{version}.zip") as z:
            z.extractall(ext)
        ctx=pw.chromium.launch_persistent_context(str(Path(tmp)/"profile"),channel="chromium",headless=True,
          args=[f"--disable-extensions-except={ext}",f"--load-extension={ext}",
                "--disable-background-networking","--disable-background-timer-throttling"],
          viewport={"width":1280,"height":800})
        try:
            worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            root=worker.url.rsplit("/",1)[0]
            sent, answers, images=[],[],[]
            def serve(route):
                url=route.request.url
                if url.startswith(root+"/"):
                    return route.continue_()
                if url.startswith("https://month.test/"):
                    return route.fulfill(status=200,content_type="text/html",body=HTML)
                if url.startswith("https://eyes.test/"):
                    msg=route.request.post_data_json["messages"][1]["content"]
                    data=msg[1]["image_url"]["url"]
                    raw=base64.b64decode(data.split(",")[1])
                    sent.append(struct.unpack(">II",raw[16:24]))
                    images.append(data)
                    answer=answers.pop(0) if answers else "月份范围选择器"
                    return route.fulfill(status=200,json={"choices":[{"message":{"role":"assistant","content":answer}}]})
                return route.abort()
            ctx.route("**/*",serve)
            page=ctx.new_page()
            page.goto("https://month.test/")
            panel=ctx.new_page()
            panel.goto(root+"/sidepanel.html")
            page.bring_to_front()
            panel.wait_for_timeout(400)
            panel.evaluate(INIT)
            def refresh():
                return panel.evaluate("refreshIds()")[0]
            state=refresh()
            print("DOM",state)
            assert state["layout"]=="左栏2018年、右栏2022年"
            assert state["marked"]==["2018-01","2022-01"]
            assert state["values"]==["2022-06","2022-01"]
            left="左栏 2018-09（9月）"
            right="右栏 2022-06（6月）"
            def check(name,expected,count,captures,fault=None,hidden=False):
                start=len(sent)
                result=panel.evaluate("v=>look(v)",dict(name=name,fault=fault))
                print(name,result,"images",sent[start:])
                assert (result.get("scope") or result.get("code"))==expected
                assert result["captures"]==captures and result["popped"]==0 and len(sent)-start==count
                assert bool(result.get("contextOnly"))==hidden
                if expected=="picker":
                    assert 800<sent[-1][0]<950 and 300<sent[-1][1]<500
                if expected=="viewport":
                    assert sent[-1]==(1280,800)
                    color=panel.evaluate("""async data=>{const image=new Image();image.src=data;await image.decode();
                      const c=document.createElement('canvas');c.width=1;c.height=1;const g=c.getContext('2d');
                      g.drawImage(image,1048,47,1,1,0,0,1,1);return Array.from(g.getImageData(0,0,1,1).data)}""",images[-1])
                    assert color==[105,115,131,255],color
            check(left,"picker",1,2)
            check("起始日期","picker",1,1,hidden=True)
            answers.append("无法确认是否已选中")
            check("⋮","MODEL_UNCLEAR",1,1)
            panel.evaluate("setWide(true)")
            check(left,"viewport",1,2)
            check("起始日期","viewport",1,1,hidden=True)
            answers.append("[UNCLEAR] 截图是纯色")
            check("⋮","viewport",2,2)
            answers.extend(["[UNCLEAR]","[UNCLEAR]"])
            check("⋮","MODEL_UNCLEAR",2,2)
            answers.append("无法判断")
            check("⋮","WIDE_PERMISSION",1,1,fault="revoke")
            panel.evaluate("setWide(true)")
            page.evaluate("document.querySelector('#private').type='password'")
            answers.append("[UNCLEAR]")
            check("⋮","WIDE_SENSITIVE",1,1)
            page.evaluate("document.querySelector('#private').type='text'")
            page.set_viewport_size({"width":640,"height":390})
            refresh()
            narrow=panel.evaluate("v=>look(v)",dict(name=right))
            assert narrow.get("scope")=="viewport" and narrow.get("clipped") and sent[-1]==(640,390),narrow
            assert page.evaluate("window.scrollX>0")
            print("Off-screen month in narrow viewport scrolled into view, incomplete popup flagged OK")
            page.set_viewport_size({"width":1280,"height":800})
            page.evaluate("window.scrollTo(0,0)")
            refresh()
            def action(name,command="click",text=None):
                return panel.evaluate("v=>actOn(v)",dict(name=name,command=command,text=text))
            assert action("结束月份","type_text","2022-06")=="MONTH_RANGE"
            assert refresh()["values"]==["2022-06","2022-01"]
            stale=panel.evaluate("key=>ids[key]",right)
            assert action(left) is True
            assert panel.evaluate("async id=>(await previewId(id)).code",stale)=="STALE_ELEMENT"
            assert refresh()["values"]==["2018-09","2022-01"]
            page.evaluate("document.querySelectorAll('h3')[1].textContent='2023'")
            assert action(right)=="STALE_ELEMENT"
            page.evaluate("document.querySelectorAll('h3')[1].textContent='2022'")
            refresh()
            assert action(right) is True
            assert refresh()["values"]==["2018-09","2022-06"]
            assert action("月份范围 · 确定") is True
            assert page.inner_text("output")=="2018-09 to 2022-06"
            assert page.evaluate("window.clicks")==["2018-09","2022-06"]
            assert "data:image/" not in str(panel.evaluate("()=>chrome.storage.local.get(null)"))
            print("Passed: no cross-write, stale node/year rejected, exactly two month clicks, verified 2018-09 to 2022-06")
        finally:
            ctx.close()

if __name__=="__main__":
    run()
