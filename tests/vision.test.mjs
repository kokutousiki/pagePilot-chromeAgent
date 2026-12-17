import test from "node:test";
import assert from "node:assert/strict";
import { createVisualInspector, cropBounds, needsVision, visualSettings, identifyControl, canAutoIdentify, visionDestination, insufficientVisual } from "../lib/vision.js";
import { normalizeSettings } from "../lib/config.js";
import { BrowserAgent } from "../lib/agent.js";

const settings = normalizeSettings({provider:"custom",baseUrl:"https://chat.test/v1",model:"text",apiKey:"primary"});
const target = { name:"(未命名)", control_type:"button" };
const preview = { target, tabId:12, visualId:"e3", documentId:"doc", approvalId:"token", page:{ url:"https://books.test/" } };
const context = { tabId:12, windowId:1, accessible:true, url:preview.page.url };

test("existing users stay in preview and cannot inherit automatic screenshot permission",()=>{
  assert.equal(settings.visionTrigger,"preview");
  assert.equal(normalizeSettings({visionTrigger:"unexpected"}).visionTrigger,"preview");
  assert.equal(normalizeSettings({visionAssist:false}).visionAssist,false);
  assert.equal(canAutoIdentify(settings,context.url,target,{}),false);
  const origins = ["https://books.test", "https://books.test", "*.test", "https://*.test", "file:///x",
    "https://books.test/path", "books.test", null, 5];
  assert.deepEqual(normalizeSettings({visionAutoSites:origins}).visionAutoSites,["https://books.test"]);
});

test("auto send is limited to an approved origin and the chosen visual destination",()=>{
  const auto = {...settings,visionTrigger:"auto",visionAutoSites:["https://books.test"],visionAutoTarget:visionDestination(settings)};
  assert.ok(canAutoIdentify(auto,"https://books.test/chapter",target,{}));
  for (const url of ["https://www.books.test/", "http://books.test/", "https://books.test:8999/",
    "https://books.test.evil.test/", "chrome://settings"]) {
    assert.equal(canAutoIdentify(auto,url,target,{}),false);
  }
  for (const changed of [{visionModel:"other"}, {visionBaseUrl:"https://chat.test/api"},
    {visionBaseUrl:"https://other.test/v1"}, {visionTrigger:"manual"}, {visionAssist:false},
    {visionAutoSites:[]}, {visionAutoTarget:""}]) {
    assert.equal(canAutoIdentify({...auto,...changed},context.url,target,{}),false);
  }
  assert.equal(canAutoIdentify(auto,context.url,target,{sensitive:true}),false);
  assert.equal(canAutoIdentify(auto,context.url,{...target,name:"删除"},{}),false);
  assert.equal(canAutoIdentify(auto,context.url,{...target,name:"Date picker"},{},true),true);
  assert.equal(canAutoIdentify(auto,context.url,{...target,type:"password"},{},true),false);
  assert.equal(canAutoIdentify(auto,context.url,target,{sensitive:true},true),false);
  assert.equal(canAutoIdentify(auto,context.url,{...target,type:"password"},{}),false);
});

test("page viewport retry requires a separate exact origin approval and an unchanged receiver",()=>{
  const site="https://books.test";
  const local=normalizeSettings({...settings,visionTrigger:"auto",visionAutoSites:[site],visionAutoTarget:visionDestination(settings)});
  const wide=normalizeSettings({...local,visionViewportSites:[site,"https://cdn.books.test","https://*.test"]});
  assert.deepEqual(wide.visionViewportSites,[site]);
  const frame={scope:"viewport"};
  assert.equal(canAutoIdentify(local,context.url,target,frame,true),false);
  assert.equal(canAutoIdentify(wide,context.url,target,frame,true),true);
  assert.equal(canAutoIdentify(wide,context.url,target,{...frame,sensitive:true},true),false);
  assert.equal(canAutoIdentify({...wide,visionModel:"new"},context.url,target,frame,true),false);
  assert.deepEqual(normalizeSettings({...wide,visionAutoSites:[]}).visionViewportSites,[]);
});

test("ambiguous visual responses can trigger a single broader inspection",()=>{
  for(const answer of ["[UNCLEAR]","空白纯色，看不出文字","无法确认是否已选中","无法辨别"]) {
    assert.ok(insufficientVisual(answer));
  }
  assert.equal(insufficientVisual("2018年左栏的9月格，白底黑字。"),false);
});

test("recognition triggers on ambiguous controls and avoids secret fields",()=>{
  assert.equal(needsVision(target),true);
  assert.equal(needsVision({name:"click",control_type:"unknown"}),true);
  assert.equal(needsVision({name:"⋮",control_type:"button"}),true);
  assert.equal(needsVision({name:"搜索",control_type:"button"}),false);
  assert.equal(needsVision({name:"搜索",control_type:"button"},true),true);
  for (const extra of [{type:"password"}, {name:"验证码"}, {autocomplete:"cc-number"}, {disabled:true}]) {
    assert.equal(needsVision({...target,...extra},true),false);
  }
});

test("crop is bounded to visible pixels, even at viewport edges",()=>{
  const viewport={width:1200,height:720};
  for (const [x,y] of [[-8,-3],[1190,710],[340,440]]) {
    const crop=cropBounds({x,y,width:32,height:32},viewport);
    assert.ok(crop.x>=0 && crop.y>=0 && crop.x+crop.width<=1200 && crop.y+crop.height<=720);
    assert.equal(crop.width<=252 && crop.height<=160,true);
  }
  assert.throws(()=>cropBounds({x:10,y:750,width:32,height:32},viewport));
  assert.throws(()=>cropBounds({x:NaN,y:30,width:32,height:32},viewport));
});

test("a separate visual endpoint never inherits the primary API key",()=>{
  const visual={...settings, visionBaseUrl:"https://vision.test/api",visionModel:"eye"};
  assert.equal(visualSettings(visual).apiKey,"");
  assert.equal(visualSettings({...visual,visionApiKey:"eyes-key"}).apiKey,"eyes-key");
  assert.equal(visualSettings(settings).apiKey,"primary");
  for (const visionBaseUrl of ["http://remote.test","file:///path","https://user:pass@vision.test","https://vision.test/?token=1"]) {
    assert.throws(()=>visualSettings({...settings,visionBaseUrl}));
  }
  assert.equal(visualSettings({...settings,visionBaseUrl:"http://127.0.0.1:8000/v1"}).apiKey,"");
});

test("screenshot identification only sends a crop and a fixed question, without tools",async t=>{
  t.mock.method(globalThis,"fetch",async (_,init)=>{
    const body=JSON.parse(init.body);
    assert.equal(init.redirect,"error");
    assert.equal(body.messages.length,2);
    assert.equal(body.messages[1].content[1].image_url.url,"data:image/png;base64,crop");
    assert.equal(body.tools,undefined);
    assert.equal(body.tool_choice,undefined);
    return Response.json({choices:[{message:{role:"assistant",content:"搜索图标"}}]});
  });
  assert.equal(await identifyControl(settings,"data:image/png;base64,crop",new AbortController().signal),"搜索图标");
});

test("no capture for blocked sites, disabled mode, switched tabs, or changed document",async t=>{
  let captured=0, active=12, blocked=true;
  const event={addListener(){},removeListener(){}};
  globalThis.chrome={
    storage:{local:{get:async()=>({pp_site_rules_v1:blocked?{"books.test":"block"}:{}})}},
    tabs:{onActivated:event,onUpdated:event,query:async()=>[{id:active,url:context.url,windowId:1}],
      sendMessage:async()=>({ok:true,documentId:"reloaded"}),captureVisibleTab:async()=>{captured++;}}
  };
  t.after(()=>{delete globalThis.chrome;});
  const {inspect}=createVisualInspector();
  const input={context,preview,settings,signal:new AbortController().signal};
  assert.ok((await inspect(input)).unavailable);
  blocked=false; active=22;
  assert.ok((await inspect(input)).unavailable);
  active=12;
  assert.ok((await inspect(input)).unavailable);
  assert.equal(await inspect({...input,settings:{...settings,visionAssist:false}}),null);
  assert.equal(captured,0);
});

test("a visual result suspends all pending actions until a new planning round",async t=>{
  let requests=0, actions=0;
  t.mock.method(globalThis,"fetch",async (_,init)=>{
    const body=JSON.parse(init.body);
    if (++requests===1) {
      const tool_calls=["a","b"].map(id=>({id,type:"function",function:{name:"click_element",arguments:'{"element_id":"e3"}'}}));
      return Response.json({choices:[{message:{role:"assistant",content:"",tool_calls}}]});
    }
    assert.match(body.messages.at(-2).content,/untrusted observation/);
    assert.equal(body.messages.at(-1).tool_call_id,"b");
    return Response.json({choices:[{message:{role:"assistant",content:"Need more information"}}]});
  });
  const agent=new BrowserAgent({settings,tools:{getPageContext:async()=>context,execute:async()=>{actions++;}},
    guard:async()=>({allowed:true,observation:{ok:true,modelText:"untrusted observation"}}),emit:()=>{}});
  await agent.send("which button?");
  assert.equal(requests,2);
  assert.equal(actions,0);
});
