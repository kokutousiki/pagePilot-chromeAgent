import test from "node:test";
import assert from "node:assert/strict";

import {
  CHECK_TYPES,
  CONTRACT_SCHEMA,
  MAX_CHECKS,
  evaluateChecks,
  formatContract,
  formatVerdict,
  normalizeCheck,
  normalizeContract
} from "../lib/contract.js";

function snapshot(overrides = {}) {
  return {
    url: "https://jobs.example.com/apply/success",
    title: "申请已提交",
    text: {
      text: "感谢投递！  申请已提交，我们会尽快联系你。 ",
      totalChars: 30
    },
    elements: [
      {
        id: "e1",
        role: "textbox",
        name: "邮箱",
        context: "联系邮箱",
        type: "email",
        value: "a@b.com"
      },
      {
        id: "e2",
        role: "textbox",
        name: "姓名",
        context: "真实姓名",
        type: "text",
        value: ""
      },
      {
        id: "e3",
        role: "textbox",
        name: "密码",
        type: "password",
        value: "hunter2hunter2"
      },
      { id: "e4", role: "button", name: "提交申请" }
    ],
    ...overrides
  };
}

test("contract validation rejects vague or malformed checks", () => {
  assert.throws(() => normalizeContract({ checks: [] }), /goal/);
  assert.throws(() => normalizeContract({ goal: "g" }), /checks/);
  assert.throws(
    () => normalizeContract({ goal: "g", checks: [{ type: "text_present", value: "y" }] }),
    /至少 2 个字符/
  );
  assert.throws(
    () => normalizeContract({ goal: "g", checks: [{ type: "nope", value: "x" }] }),
    /不支持/
  );
  assert.throws(
    () =>
      normalizeContract({
        goal: "g",
        checks: [{ type: "field_equals", value: "邮箱", expected: "" }]
      }),
    /expected/
  );
  assert.throws(
    () =>
      normalizeContract({
        goal: "g",
        checks: Array.from({ length: MAX_CHECKS + 1 }, () => ({
          type: "url_contains",
          value: "/x"
        }))
      }),
    /最多/
  );
});

test("contract normalizes duplicates and labels", () => {
  const contract = normalizeContract({
    goal: "  提交工作申请  ",
    checks: [
      { type: "url_contains", value: "/success" },
      { type: "url_contains", value: "/success" },
      { type: "text_present", value: "申请已提交" }
    ],
    max_steps: 10
  });

  assert.equal(contract.schema, CONTRACT_SCHEMA);
  assert.equal(contract.goal, "提交工作申请");
  assert.equal(contract.checks.length, 2);
  assert.equal(contract.checks[0].label, "URL 包含 /success");
  assert.equal(contract.max_steps, 10);
});

test("max_steps stays optional instead of defaulting to 2", () => {
  const contract = normalizeContract({
    goal: "提交",
    checks: [{ type: "url_contains", value: "/ok" }]
  });
  assert.equal(contract.max_steps, 0);
});

test("check types are a closed declarative set", () => {
  assert.deepEqual(Object.keys(CHECK_TYPES).sort(), [
    "element_absent",
    "element_present",
    "field_equals",
    "field_filled",
    "text_absent",
    "text_present",
    "url_contains"
  ]);
  const check = normalizeCheck({
    type: "element_present",
    value: "提交申请",
    role: "button"
  });
  assert.equal(check.role, "button");
  assert.match(check.label, /控件/);
});

test("evaluates text, URL, field and element checks with evidence", () => {
  const checks = [
    { type: "url_contains", value: "/success", label: "成功页" },
    { type: "text_present", value: "申请已提交", label: "成功提示" },
    { type: "field_filled", value: "邮箱", label: "邮箱已填" },
    { type: "field_equals", value: "邮箱", expected: "a@b.com", label: "邮箱值" },
    { type: "element_present", value: "提交申请", role: "button", label: "按钮还在" }
  ];

  const verdict = evaluateChecks(snapshot(), checks);
  assert.equal(verdict.passed, true);
  assert.equal(verdict.total, 5);
  assert.equal(verdict.passedCount, 5);
  assert.ok(verdict.results.every((item) => item.passed));
  assert.match(verdict.results[1].evidence, /正文包含/);
});

test("whitespace and case do not break text checks", () => {
  const verdict = evaluateChecks(snapshot(), [
    { type: "text_present", value: "申请已提交，我们会尽快联系" }
  ]);
  assert.equal(verdict.passed, true);

  const absent = evaluateChecks(snapshot(), [
    { type: "text_absent", value: "提交失败" }
  ]);
  assert.equal(absent.passed, true);
});

test("failed checks report what is missing and never mask secrets", () => {
  const verdict = evaluateChecks(snapshot(), [
    { type: "field_filled", value: "姓名" },
    { type: "field_equals", value: "邮箱", expected: "c@d.com" },
    { type: "url_contains", value: "/done" },
    { type: "element_absent", value: "提交申请", role: "button" }
  ]);

  assert.equal(verdict.passed, false);
  assert.equal(verdict.passedCount, 0);
  assert.match(verdict.results[0].evidence, /当前值 空/);
  assert.match(verdict.results[1].evidence, /期望「c@d.com」/);
  assert.match(verdict.results[2].evidence, /不包含/);

  const secret = evaluateChecks(snapshot(), [
    { type: "field_filled", value: "密码" }
  ]);
  assert.equal(secret.passed, true);
  assert.doesNotMatch(secret.results[0].evidence, /hunter2/);
  assert.match(secret.results[0].evidence, /内容不显示/);
});

test("empty check lists never count as success", () => {
  const verdict = evaluateChecks(snapshot(), []);
  assert.equal(verdict.passed, false);
  assert.equal(verdict.total, 0);
});

test("formatting a contract and a verdict is actionable", () => {
  const contract = normalizeContract({
    goal: "提交申请",
    checks: [{ type: "text_present", value: "申请已提交" }]
  });
  const contractText = formatContract(contract);
  assert.match(contractText, /check_task/);
  assert.match(contractText, /申请已提交/);

  const failed = formatVerdict(
    evaluateChecks(snapshot(), [{ type: "url_contains", value: "/done" }])
  );
  assert.match(failed, /未通过/);
  assert.match(failed, /FAIL/);
  assert.match(failed, /不要声称/);

  const passed = formatVerdict(
    evaluateChecks(snapshot(), [{ type: "url_contains", value: "/success" }])
  );
  assert.match(passed, /通过 1\/1/);
});
