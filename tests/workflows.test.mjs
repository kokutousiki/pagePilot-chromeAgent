import test from "node:test";
import assert from "node:assert/strict";

import {
  MIN_LEARN_STEPS,
  WORKFLOW_SCHEMA,
  extractKeywords,
  formatWorkflowDetail,
  formatWorkflowRecommendations,
  hostOf,
  induceWorkflow,
  isInvariantOption,
  markWorkflowUsed,
  matchWorkflows,
  mergeWorkflow,
  normalizeWorkflow,
  normalizeWorkflowList,
  pathPrefixOf,
  pruneWorkflows,
  slotForElement,
  textSimilarity,
  workflowSignature
} from "../lib/workflows.js";

function element(overrides = {}) {
  return {
    id: "e1",
    role: "textbox",
    name: "邮箱",
    tag: "input",
    type: "email",
    context: "联系邮箱",
    ...overrides
  };
}

function trace() {
  return [
    {
      name: "read_page",
      ok: true,
      element: null,
      url: "https://jobs.example.com/apply"
    },
    {
      name: "type_text",
      ok: true,
      args: {},
      element: element({ id: "e1", name: "姓名", type: "text", context: "真实姓名" }),
      url: "https://jobs.example.com/apply"
    },
    {
      name: "type_text",
      ok: true,
      args: {},
      element: element({ id: "e2" }),
      url: "https://jobs.example.com/apply"
    },
    {
      name: "select_option",
      ok: true,
      args: { option: "本科" },
      element: element({ id: "e3", role: "combobox", name: "学历", type: "" }),
      url: "https://jobs.example.com/apply"
    },
    {
      name: "click_element",
      ok: true,
      args: {},
      stateChanged: true,
      element: element({ id: "e4", role: "button", name: "提交申请", type: "submit" }),
      url: "https://jobs.example.com/apply"
    }
  ];
}

test("host and path helpers normalize URLs", () => {
  assert.equal(hostOf("https://www.Example.com/a/b?x=1"), "example.com");
  assert.equal(hostOf("not a url"), "");
  assert.equal(pathPrefixOf("https://example.com/a/b/c"), "/a/b");
  assert.equal(pathPrefixOf("https://example.com/"), "/");
});

test("slotForElement prefers autocomplete and type, then labels", () => {
  assert.equal(slotForElement({ autocomplete: "email" }).slot, "email");
  assert.equal(slotForElement({ type: "tel" }).slot, "phone");
  assert.equal(slotForElement({ name: "手机号" }).slot, "phone");
  assert.equal(slotForElement({ name: "公司名称" }).slot, "company");
  assert.equal(slotForElement({ name: "随便" }).slot, "value");
  const secret = slotForElement({ type: "password", name: "登录密码" });
  assert.equal(secret.slot, "secret");
  assert.equal(secret.secret, true);
});

test("invariant options stay literal, variable ones become slots", () => {
  assert.equal(isInvariantOption("本科"), true);
  assert.equal(isInvariantOption("2026-12-09"), false);
  assert.equal(isInvariantOption("a@b.com"), false);
});

test("induces a parameterized workflow from a verified trace", () => {
  const workflow = induceWorkflow({
    goal: "投递后端工程师职位申请",
    title: "工作申请表",
    url: "https://jobs.example.com/apply?job=42",
    pageType: "form",
    checks: [{ type: "text_present", value: "提交成功", label: "成功提示" }],
    trace: trace(),
    now: 1000
  });

  assert.ok(workflow);
  assert.equal(workflow.schema, WORKFLOW_SCHEMA);
  assert.equal(workflow.host, "jobs.example.com");
  assert.equal(workflow.path_prefix, "/apply");
  assert.equal(workflow.steps.length, 4, "read_page is not a step");
  assert.deepEqual(
    workflow.steps.map((step) => step.action),
    ["type_text", "type_text", "select_option", "click_element"]
  );
  assert.equal(workflow.steps[0].slot, "full_name");
  assert.equal(workflow.steps[1].slot, "email");
  assert.equal(workflow.steps[2].option, "本科");
  assert.equal(workflow.slots.length, 2);
  assert.equal(workflow.postchecks.length, 1);
  assert.equal(workflow.success_count, 1);
  assert.match(workflow.id, /^wf_[0-9a-f]{8}$/);
  assert.deepEqual(workflow.keywords.includes("投递"), true);
});

test("induction refuses short episodes and drops failed actions", () => {
  assert.equal(
    induceWorkflow({
      goal: "g",
      url: "https://a.example.com/",
      trace: [{ name: "click_element", ok: true, element: element() }]
    }),
    null
  );

  const workflow = induceWorkflow({
    goal: "填写三个字段",
    url: "https://a.example.com/form",
    trace: [
      { name: "click_element", ok: false, element: element() },
      { name: "type_text", ok: true, element: element({ name: "姓名", type: "text" }) },
      { name: "type_text", ok: true, element: element({ name: "公司", type: "text" }) },
      {
        name: "click_element",
        ok: true,
        stateChanged: false,
        element: element({ name: "占位按钮", role: "button" })
      },
      { name: "type_text", ok: true, element: element({ name: "城市", type: "text" }) },
      { name: "click_element", ok: true, element: element({ name: "保存", role: "button" }) }
    ]
  });

  assert.ok(workflow);
  assert.equal(workflow.steps.length, 4);
  assert.equal(workflow.steps.some((step) => step.target.name === "占位按钮"), false);
});

test("sensitive inputs are recorded as an explicit secret slot", () => {
  const workflow = induceWorkflow({
    goal: "登录后台",
    url: "https://admin.example.com/login",
    trace: [
      { name: "type_text", ok: true, element: element({ name: "账号", type: "text" }) },
      {
        name: "type_text",
        ok: true,
        element: element({ name: "密码", type: "password", type2: "" })
      },
      { name: "click_element", ok: true, element: element({ name: "登录", role: "button" }) }
    ]
  });

  assert.ok(workflow);
  const secret = workflow.steps.find((step) => step.secret);
  assert.ok(secret);
  assert.equal(secret.slot, "secret");
  const detail = formatWorkflowDetail(workflow);
  assert.match(detail, /\{\{secret\}\}/);
  assert.match(detail, /权限/);
  assert.match(detail, /不可信数据/);
});

test("merge dedupes by action signature and counts successes", () => {
  const first = induceWorkflow({
    goal: "提交申请",
    url: "https://jobs.example.com/apply",
    trace: trace()
  });
  const second = induceWorkflow({
    goal: "提交申请（另一次）",
    url: "https://jobs.example.com/apply",
    trace: trace(),
    now: 2000
  });

  assert.equal(workflowSignature(first), workflowSignature(second));
  const merged = mergeWorkflow([first], second);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].success_count, 2);
  assert.equal(merged[0].id, first.id);
});

test("matching requires more than the same host", () => {
  const workflow = normalizeWorkflow({
    name: "投递申请",
    summary: "s",
    host: "jobs.example.com",
    path_prefix: "/apply",
    page_type: "form",
    keywords: ["投递", "工程师"],
    steps: firstTwoSteps()
  });

  const sameHostOnly = matchWorkflows(
    { url: "https://jobs.example.com/other", pageType: "article", goal: "看新闻" },
    [workflow]
  );
  assert.equal(sameHostOnly.length, 0);

  const matched = matchWorkflows(
    { url: "https://jobs.example.com/apply/2", pageType: "form", goal: "投递工程师申请" },
    [workflow]
  );
  assert.equal(matched.length, 1);
  assert.ok(matched[0].score >= 70);
  assert.ok(matched[0].reasons.includes("同一路径"));

  const otherHost = matchWorkflows(
    { url: "https://other.example.com/apply", pageType: "form", goal: "投递" },
    [workflow]
  );
  assert.equal(otherHost.length, 0);
});

function firstTwoSteps() {
  return [
    {
      action: "type_text",
      target: { role: "textbox", name: "姓名" },
      slot: "full_name",
      label: "姓名"
    },
    {
      action: "click_element",
      target: { role: "button", name: "提交" }
    }
  ];
}

test("normalization validates steps, hosts and caps", () => {
  assert.throws(() => normalizeWorkflow({ host: "", steps: firstTwoSteps() }), /host/);
  assert.throws(
    () => normalizeWorkflow({ host: "a.com", steps: [firstTwoSteps()[0]] }),
    /至少/
  );
  assert.throws(
    () =>
      normalizeWorkflow({
        host: "a.com",
        steps: Array.from({ length: 20 }, () => firstTwoSteps()[1])
      }),
    /最多/
  );

  const list = normalizeWorkflowList([
    { host: "a.com", steps: firstTwoSteps() },
    { host: "a.com", steps: "broken" },
    null
  ]);
  assert.equal(list.length, 1);
  assert.equal(list[0].schema, WORKFLOW_SCHEMA);
});

test("per-host pruning keeps the most successful workflows", () => {
  const make = (index, success) =>
    normalizeWorkflow({
      host: "a.com",
      name: `工作流 ${index}`,
      keywords: [`k${index}`],
      steps: [
        {
          action: "click_element",
          target: { role: "button", name: `按钮 ${index}` }
        },
        {
          action: "click_element",
          target: { role: "button", name: `下一步 ${index}` }
        }
      ],
      success_count: success
    });

  const list = Array.from({ length: 15 }, (_, index) => make(index, index + 1));
  const pruned = pruneWorkflows(list, { max: 60, perHost: 5 });
  assert.equal(pruned.length, 5);
  const ids = new Set(pruned.map((item) => item.id));
  assert.equal(ids.has(make(14, 15).id), true);
  assert.equal(ids.has(make(0, 1).id), false);
});

test("usage counters and formatted recommendations stay honest", () => {
  const workflow = normalizeWorkflow({
    host: "jobs.example.com",
    path_prefix: "/apply",
    steps: firstTwoSteps()
  });
  const used = markWorkflowUsed([workflow], workflow.id, 5000);
  assert.equal(used[0].use_count, 1);
  assert.equal(used[0].last_used_at, 5000);

  const text = formatWorkflowRecommendations([
    { workflow, score: 82, reasons: ["同一站点"] }
  ]);
  assert.match(text, /workflow.id/);
  assert.match(text, /load_workflow/);

  const empty = formatWorkflowRecommendations([]);
  assert.equal(empty, "", "no match should stay silent to save tokens");
});

test("keyword extraction keeps CJK bigrams and drops stopwords", () => {
  const keywords = extractKeywords("帮我填写工作申请表，然后提交申请");
  assert.ok(keywords.includes("填写"));
  assert.ok(keywords.includes("申请"));
  assert.equal(keywords.includes("帮我"), false);
  assert.ok(keywords.length <= 6);
  assert.ok(MIN_LEARN_STEPS <= 3);
});

test("bigram similarity separates related from unrelated goals", () => {
  const related = textSimilarity("投递工程师职位申请", "投递申请");
  const unrelated = textSimilarity("查看今天的新闻", "投递申请");
  assert.ok(related > 0.3);
  assert.equal(unrelated, 0);
});
