import test from "node:test";
import assert from "node:assert/strict";

/**
 * Integration test for the tool layer, with a fake content script and a fake
 * Chrome API. It exercises the real flow the panel uses:
 * read_page -> define_task -> type/click -> check_task (fail, then pass)
 * -> learnFromTrace -> read_page on a fresh instance -> load_workflow.
 */

const tab = {
  id: 7,
  windowId: 1,
  title: "工作申请表",
  url: "https://jobs.example.com/apply",
  status: "complete"
};

const snapshot = {
  title: "工作申请表",
  url: "https://jobs.example.com/apply",
  ready_state: "complete",
  ready: true,
  stable: true,
  dom_version: 3,
  element_count: 3,
  elements: [
    {
      id: "e1",
      role: "textbox",
      name: "姓名",
      tag: "input",
      type: "text",
      context: "真实姓名",
      value: ""
    },
    {
      id: "e2",
      role: "textbox",
      name: "邮箱",
      tag: "input",
      type: "email",
      context: "联系邮箱",
      value: ""
    },
    { id: "e3", role: "button", name: "提交申请", tag: "button" }
  ],
  text: { text: "工作申请表 请填写姓名和邮箱后提交。", truncated: false, totalChars: 20 },
  headings: [{ level: 1, text: "工作申请表" }],
  viewport: { scroll_y: 0, page_height: 900, width: 1200, height: 900 },
  signals: {
    forms: 1,
    fields: 2,
    required_fields: 2,
    password_fields: 0,
    file_fields: 0,
    textareas: 0,
    selects: 0,
    contenteditables: 0,
    checkboxes: 0,
    radios: 0,
    search_inputs: 0,
    buttons: 1,
    links: 0,
    tables: 0,
    table_rows: 0,
    navs: 0,
    has_article: false
  }
};

let submitted = false;
let stored = [];

function currentSnapshot() {
  if (!submitted) return snapshot;
  return {
    ...snapshot,
    url: "https://jobs.example.com/apply/success",
    title: "申请已提交",
    text: {
      text: "申请已提交，我们会尽快联系你。",
      truncated: false,
      totalChars: 16
    },
    elements: [
      { ...snapshot.elements[0], value: "张三" },
      { ...snapshot.elements[1], value: "zhangsan@example.com" },
      { id: "e4", role: "heading", name: "申请已提交", tag: "h1" }
    ]
  };
}

globalThis.chrome = {
  tabs: {
    query: async () => [tab],
    sendMessage: async (_tabId, message) => {
      if (message.type !== "PP_CMD") throw new Error("unexpected message");
      switch (message.command) {
        case "ping":
          return { ok: true };
        case "snapshot":
          return { ok: true, ...currentSnapshot() };
        case "type_text":
          return {
            ok: true,
            element_id: message.args.element_id,
            name: "字段",
            typed_length: String(message.args.text || "").length,
            submitted: false,
            verified: true,
            sensitive: false,
            message: "已输入",
            url: currentSnapshot().url
          };
        case "select_option":
          return {
            ok: true,
            element_id: message.args.element_id,
            option: message.args.option,
            message: "已选择",
            url: currentSnapshot().url
          };
        case "click":
          if (!submitted) submitted = true;
          return {
            ok: true,
            element_id: message.args.element_id,
            name: "提交申请",
            role: "button",
            state_changed: true,
            message: "已点击",
            url: currentSnapshot().url
          };
        default:
          return { ok: false, error: `unknown command ${message.command}` };
      }
    },
    update: async () => tab,
    goBack: async () => {},
    create: async () => tab,
    get: async () => tab
  },
  scripting: {
    executeScript: async () => {}
  },
  windows: {
    update: async () => {}
  }
};

const { BrowserTools } = await import("../lib/tools.js");

test("verified episode becomes reusable workflow memory", async () => {
  const tools = new BrowserTools();
  tools.setWorkflowSink(async (next) => {
    stored = next;
  });

  tools.beginEpisode("填写并提交工作申请表");
  const read = await tools.execute("read_page", {});
  assert.equal(read.ok, true);
  // Empty memory stays quiet: no token cost until something was learned.
  assert.equal(read.modelText.includes("[工作流记忆]"), false);
  assert.deepEqual(read.detail.workflowMatches, []);

  const define = await tools.execute("define_task", {
    goal: "提交工作申请",
    checks: [
      { type: "text_present", value: "申请已提交" },
      { type: "field_filled", value: "邮箱" }
    ]
  });
  assert.equal(define.ok, true);
  assert.equal(tools.getContract().checks.length, 2);

  await tools.execute("type_text", { element_id: "e1", text: "张三" });
  await tools.execute("type_text", { element_id: "e2", text: "zhangsan@example.com" });

  const before = await tools.execute("check_task", {});
  assert.equal(before.ok, true);
  assert.equal(before.detail.passed, false);
  assert.equal(before.detail.passedCount, 0);

  await tools.execute("click_element", { element_id: "e3" });
  const after = await tools.execute("check_task", {});
  assert.equal(after.detail.passed, true);
  assert.equal(after.detail.passedCount, 2);
  assert.deepEqual(after.detail.evidence.newlySatisfied, [1,2]);
  assert.equal(after.detail.evidence.actions, 3);

  // The trace is frozen at the moment the contract passed: later clicks are
  // not part of the learned procedure.
  const frozenLength = tools.getTrace().length;
  await tools.execute("click_element", { element_id: "e3" });
  assert.equal(tools.getTrace().length, frozenLength);
  assert.equal(tools.contractVerified, false);
  assert.equal(await tools.learnFromTrace(), null);
  const rechecked = await tools.execute("check_task", {});
  assert.equal(rechecked.detail.passed, true);

  const learned = await tools.learnFromTrace();
  assert.ok(learned);
  assert.equal(learned.host, "jobs.example.com");
  assert.equal(learned.steps.length, 3);
  assert.equal(learned.steps[0].slot, "full_name");
  assert.equal(learned.steps[1].slot, "email");
  assert.equal(stored.length, 1);

  // Privacy: typed values never reach storage.
  const serialized = JSON.stringify(stored);
  assert.equal(serialized.includes("张三"), false);
  assert.equal(serialized.includes("zhangsan@example.com"), false);
});

test("a later episode on the same site retrieves and uses the workflow", async () => {
  const tools = new BrowserTools();
  tools.setWorkflows(stored);
  tools.setWorkflowSink(async () => {});

  tools.beginEpisode("再提交一份工作申请");
  const read = await tools.execute("read_page", {});
  assert.equal(read.ok, true);
  assert.equal(read.detail.workflowMatches.length, 1);
  assert.match(read.modelText, /wf_[0-9a-f]{8}/);

  const workflowId = read.detail.workflowMatches[0].id;
  const load = await tools.execute("load_workflow", { workflow_id: workflowId });
  assert.equal(load.ok, true);
  assert.match(load.modelText, /\{\{full_name\}\}/);
  assert.match(load.modelText, /\{\{email\}\}/);
  assert.match(load.modelText, /权限/);
  assert.equal(load.detail.steps, 3);

  const list = await tools.execute("list_workflows", {});
  assert.equal(list.detail.count, 1);
  assert.equal(tools.getWorkflows()[0].use_count, 1);
});

test("learning is refused without a passed contract", async () => {
  const tools = new BrowserTools();
  tools.beginEpisode("看看页面");
  await tools.execute("define_task", {
    goal: "提交",
    checks: [{ type: "text_present", value: "申请已提交" }]
  });
  await tools.execute("type_text", { element_id: "e1", text: "张三" });

  // "继续" is a continuation, not a new task: contract and trace survive.
  tools.beginEpisode("继续");
  assert.equal(tools.getContract().goal, "提交");
  assert.equal(tools.getTrace().length, 1);

  const learned = await tools.learnFromTrace();
  assert.equal(learned, null);
  assert.equal(stored.length, 1);
});

test("an already satisfied initial condition is reported as an observation, never a new submission", async () => {
  const tools = new BrowserTools();
  submitted = true;
  const defined = await tools.execute("define_task", {
    goal: "确认提交",
    checks: [{ type: "text_present", value: "申请已提交" }]
  });
  assert.equal(defined.detail.baseline.passed, true);
  for (let i = 0; i < 2; i++) {
    const checked = await tools.execute("check_task", {});
    assert.equal(checked.detail.stateSatisfied, true);
    assert.equal(checked.detail.passed, false);
    assert.equal(checked.detail.evidence.observationOnly, true);
    assert.equal(await tools.learnFromTrace(), null);
    await tools.execute("type_text", {element_id: "e1", text:"test"});
  }
  tools.resetEpisode();
  assert.equal(tools.getContract(), null);
  assert.equal(tools.getTrace().length, 0);
});
