import test from "node:test";
import assert from "node:assert/strict";
import { BrowserAgent, repairMessages, trimConversation, trimMessageForStorage, requestHistory } from "../lib/agent.js";
import { normalizeSettings, loadChat, saveChat, clearChat, saveMemoryMode } from "../lib/config.js";
import { memoryProfile } from "../lib/memory.js";

const user = content => ({role:"user",content});
const reply = content => ({role:"assistant",content});
const chunk = (id, length) => [
  { role:"assistant",content:"",tool_calls:[{id,type:"function",function:{name:"read_page",arguments:"{}"}}] },
  { role:"tool",tool_call_id:id,content:"page ".repeat(length/5)+id }
];
const size = list => list.reduce((n,m) => n + JSON.stringify(m).length, 0);
const history = Array.from({length:22}, (_,index) => [
  user("goal "+index), ...chunk("call"+index, 28000), reply("answer "+index)
]).flat();

test("new and migrated profiles keep the original default request budget", () => {
  assert.equal(normalizeSettings({}).memoryMode,"smart");
  assert.equal(normalizeSettings({memoryMode:"unlimited"}).memoryMode,"smart");
  assert.equal(memoryProfile("smart").request,110000);
  assert.equal(memoryProfile("long").history,720000);
});

test("all modes keep the first goal and recent direct questions before browser noise", () => {
  const active = [...history,user("new task"),...chunk("last",27000)];
  let previous = 0;
  for (const mode of ["lite","smart","long"]) {
    const out = requestHistory(active,mode);
    assert.ok(size(out) <= memoryProfile(mode).request);
    assert.equal(out[0].content,"goal 0");
    assert.ok(out.some(m => m.content === "answer 21"));
    assert.equal(out.at(-1).tool_call_id,"last");
    assert.deepEqual(out,repairMessages(out));
    assert.ok(out.length>previous);
    previous=out.length;
  }
});

test("a single long turn preserves the latest complete tool exchange", () => {
  const latest=[user("goal"), ...Array.from({length:40},(_,i)=>chunk("t"+i,32000)).flat()];
  const out = trimConversation(latest,110000);
  assert.ok(size(out)<=110000);
  assert.equal(out[0].content,"goal");
  assert.equal(out.at(-1).tool_call_id,"t39");
  assert.deepEqual(out,repairMessages(out));
  const giant=chunk("large",250000);
  giant[0].tool_calls.push({id:"sibling",type:"function",function:{name:"read_page",arguments:"{}"}});
  giant.push({...giant[1],tool_call_id:"sibling"});
  const clipped=trimConversation([user("x"),...giant],48000);
  assert.equal(clipped.length,4);
  assert.match(clipped[2].content,/节选/);
  assert.deepEqual(clipped,repairMessages(clipped));
  assert.ok(size(clipped)<=48000);
});

test("pinned text is request-only, preserves attached images and keeps user role", () => {
  const multimodal=user([{type:"text",text:"Analyze"},{type:"image_url",image_url:{url:"data:image/png;base64,..."} }]);
  const out=requestHistory([multimodal],"smart","Use RMB");
  assert.equal(out[0].role,"user");
  assert.equal(out[0].content[2].type,"image_url");
  assert.match(out[0].content[0].text,/Use RMB/);
  assert.equal(multimodal.content.length,2);
  assert.equal(requestHistory([multimodal],"long")[0].content.length,2);
});

test("agent sends a pinned note once per request, never duplicates it into stored turns", async t => {
  let calls=0;
  t.mock.method(globalThis,"fetch",async (_,init)=>{
    const messages=JSON.parse(init.body).messages;
    assert.equal(JSON.stringify(messages).split("RememberUnit").length,2);
    assert.equal(messages.at(-1).role,"user");
    assert.match(messages.at(-1).content,/RememberUnit/);
    calls++;
    return Response.json({choices:[{message:reply("ok")}]});
  });
  const agent=new BrowserAgent({settings:{model:"demo",baseUrl:"http://localhost/v1",memoryMode:"long"},
    tools:{getPageContext:async()=>null},messages:history,emit:()=>{}});
  agent.memoryNote="RememberUnit";
  await agent.send("a"); await agent.send("b");
  assert.equal(calls,2);
  assert.doesNotMatch(JSON.stringify(agent.getMessages()),/RememberUnit/);
  assert.ok(size(agent.getMessages())<=memoryProfile("long").history);
});

test("notes survive sidebar restart and are removed by clearChat",async t=>{
  const local={};
  globalThis.chrome={storage:{local:{get:async()=>local,set:async o=>Object.assign(local,o),remove:async k=>delete local[k]}}};
  t.after(()=>{delete globalThis.chrome;});
  local.pp_settings_v1={model:"custom-local",maxSteps:16};
  await saveMemoryMode("long");
  assert.deepEqual(local.pp_settings_v1,{model:"custom-local",maxSteps:16,memoryMode:"long"});
  await saveChat({memoryNote:"abc",events:[],messages:[]});
  assert.equal((await loadChat()).memoryNote,"abc");
  await clearChat();
  assert.equal(await loadChat(),null);
});

test("oversized images cannot evict the original goal or persist as image bytes",()=>{
  const image=user([{type:"text",text:"what is this?"},{type:"image_url",image_url:{url:"data:image/png;base64,"+"X".repeat(900000)}}]);
  const live=requestHistory([...history,image],"smart");
  assert.equal(live[0].content,"goal 0");
  assert.equal(live.at(-1).content[1].type,"image_url");
  const saved=trimMessageForStorage([...history,image,reply("a photo")]);
  assert.equal(saved[0].content,"goal 0");
  assert.equal(saved.at(-2).content[0].text,"what is this?");
  assert.doesNotMatch(JSON.stringify(saved),/base64/);
  assert.ok(size(saved)<=memoryProfile().history);
});
