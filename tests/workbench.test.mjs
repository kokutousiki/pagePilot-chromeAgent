import test from "node:test";
import assert from "node:assert/strict";
import { BrowserAgent } from "../lib/agent.js";
import { streamChatCompletion } from "../lib/api.js";
import { assessToolGate } from "../lib/policy.js";
import { BrowserTools } from "../lib/tools.js";
import { collectSources, eligibleSource, researchMessages, sourceCsv, reportMarkdown } from "../lib/research.js";

const original = { id: 8, windowId: 3, url: "https://docs.example/a?q=sensitive#hidden" };
const settings = { provider: "custom", baseUrl: "http://localhost:8123/v1", model: "test" };
const response = message => Response.json({ choices: [{ message }] });

test("picker rejects restricted, blocked and discarded pages", () => {
  assert.ok(eligibleSource(original, {}));
  assert.ok(!eligibleSource(original, { "docs.example": "block" }));
  for (const url of ["chrome://settings", "file:///file", "chrome-extension://example/x",
    "https://chromewebstore.google.com/detail/tool", "about:blank"]) {
    assert.equal(eligibleSource({ ...original, url }, {}), false);
  }
  assert.equal(eligibleSource({ ...original, discarded: true }, {}), false);
});

test("changed sources are skipped and links are sanitized before export", async t => {
  const page = { text: "Visible", title: "Example", truncated: false };
  let count = 0;
  globalThis.chrome = {
    tabs: { get: async id => id === 8 ? original : { ...original, id, windowId: 7 } },
    scripting: { executeScript: async ({target}) => {
      count++;
      assert.equal(target.tabId, 8);
      return [{result:page}];
    } }
  };
  t.after(() => { delete globalThis.chrome; });
  const signal = new AbortController().signal;
  const { pages, failed } = await collectSources([original, { ...original, id: 9 }], {}, signal);
  assert.equal(failed.length, 1);
  assert.equal(count, 1);
  assert.equal(pages[0].url, "https://docs.example/a");
  assert.doesNotMatch(sourceCsv(pages), /sensitive|hidden/);
  const report = reportMarkdown("Compare", pages, [{model:"Test",text:"[1]"}]);
  assert.match(report, /<https:\/\/docs.example\/a>/);
  assert.doesNotMatch(report, /sensitive|hidden/);
  await assert.rejects(collectSources(Array(7).fill(original), {}, signal), /6/);
  await assert.rejects(collectSources([original], {}, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(count, 1);
});

test("CSV preserves quotes and guards spreadsheet formula prefixes", () => {
  const data = sourceCsv([{title:'=HYPERLINK("x")', text:"  @cmd", url:"https://example.org"}]);
  assert.ok(data.startsWith("\uFEFF"));
  assert.ok(data.includes("'=HYPERLINK(" + '""x""' + ")"));
  assert.ok(data.includes("'  @cmd"));
});

test("research only sends selected text and metadata without tools or paths", async t => {
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.equal("tools" in body, false);
    assert.equal("tool_choice" in body, false);
    assert.equal(body.messages.length, 2);
    assert.doesNotMatch(init.body, /sensitive|privatePath/);
    assert.match(init.body, /OnlyThis/);
    return response({ role:"assistant", content:"ok" });
  });
  const messages = researchMessages("test", [{ title:"title", host:"example.org",
    url:"https://example.org/privatePath?q=sensitive", text:"OnlyThis" }]);
  const reply = await streamChatCompletion({ settings, messages });
  assert.equal(reply.content, "ok");
});

test("Enter is gated even at an allowed site in sensitive mode", () => {
  const guard = key => assessToolGate({ tool:"press_key", site:"example.org", args:{key},
    preview:{target:{name:"editor"}}, siteRules:{}, approvalMode:"sensitive" });
  assert.equal(guard("Enter").required, true);
  assert.equal(guard("Tab").required, false);
});

test("approval cannot be transferred to another tab or URL", async () => {
  const tools = new BrowserTools();
  tools.getActiveTab = async () => original;
  for (const binding of [{ tabId:25, url:original.url },{ tabId:8, url:"https://example.org/" }]) {
    const result = await tools.execute("click_element", {element_id:"e1"}, binding);
    assert.equal(result.blocked, true);
    assert.equal(result.detail.code, "TARGET_CHANGED");
  }
});

test("denial stops siblings and all later rounds", async t => {
  let rounds = 0, executions = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.ok(JSON.parse(init.body).tools.length > 0);
    rounds++;
    return response({role:"assistant", content:"", tool_calls: ["a","b"].map(id => ({
      id, type:"function", function:{name:"press_key",arguments:'{"key":"Enter"}'}
    }))});
  });
  const agent = new BrowserAgent({
    settings, tools: { getPageContext:async () => original, execute:async () => { executions++; } },
    emit:()=>{}, guard:async () => ({allowed:false, reason:"Denied"})
  });
  const result = await agent.send("Test");
  assert.equal(result.reason, "denied");
  assert.equal(rounds, 1);
  assert.equal(executions, 0);
  assert.equal(agent.messages.filter(m => m.role === "tool").length, 2);
});
