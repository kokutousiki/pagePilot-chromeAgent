import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  BUILTIN_SKILLS,
  classifyPage,
  createSkillPack,
  formatSkillDetail,
  mergeSkills,
  parseSkillPack,
  recommendSkills
} from "../lib/skills.js";

function signals(overrides = {}) {
  return {
    forms: 0,
    fields: 0,
    required_fields: 0,
    password_fields: 0,
    file_fields: 0,
    textareas: 0,
    selects: 0,
    contenteditables: 0,
    checkboxes: 0,
    radios: 0,
    search_inputs: 0,
    buttons: 0,
    links: 0,
    tables: 0,
    table_rows: 0,
    navs: 0,
    has_article: false,
    ...overrides
  };
}

function page({
  title,
  url = "https://example.com/",
  text = "",
  headings = [],
  elements = [],
  pageSignals = signals()
}) {
  return {
    title,
    url,
    headings: headings.map((value) => ({ level: 1, text: value })),
    text: { text, truncated: false, totalChars: text.length },
    elements,
    signals: pageSignals || undefined
  };
}

test("classifies a document form and recommends form_fill", () => {
  const snapshot = page({
    title: "工作申请表",
    url: "https://jobs.example.com/apply",
    text: "请填写申请表，提交个人信息。",
    pageSignals: signals({ forms: 1, fields: 5, required_fields: 3, textareas: 1 })
  });
  const profile = classifyPage(snapshot);
  assert.equal(profile.primary.type, "form");
  assert.ok(profile.primary.confidence >= 0.7);
  const recommendations = recommendSkills(
    profile,
    BUILTIN_SKILLS,
    snapshot.title + " " + snapshot.text.text
  );
  assert.equal(recommendations[0].id, "form_fill");
});

test("login page outranks generic form and recommends login_flow", () => {
  const snapshot = page({
    title: "登录",
    text: "登录你的账号",
    pageSignals: signals({ fields: 2, forms: 1, password_fields: 1 })
  });
  const profile = classifyPage(snapshot);
  assert.equal(profile.primary.type, "login");
  const recommendations = recommendSkills(profile, BUILTIN_SKILLS, "登录 账号");
  assert.equal(recommendations[0].id, "login_flow");
});

test("article page recommends reading, not form fill", () => {
  const snapshot = page({
    title: "浏览器 Agent 设计指南",
    text: "文章内容 ".repeat(260),
    pageSignals: signals({ links: 12, navs: 1, has_article: true })
  });
  const profile = classifyPage(snapshot);
  assert.equal(profile.primary.type, "article");
  const recommendations = recommendSkills(
    profile,
    BUILTIN_SKILLS,
    snapshot.text.text
  );
  assert.equal(recommendations[0].id, "article_reading");
});

test("fallback classification works without new signals", () => {
  const snapshot = page({
    title: "申请页面",
    text: "请填写",
    elements: [
      { role: "textbox", name: "姓名", type: "text", required: true },
      { role: "textbox", name: "邮箱", type: "email", required: true },
      { role: "button", name: "提交申请" }
    ],
    pageSignals: null
  });
  const profile = classifyPage(snapshot);
  assert.equal(profile.primary.type, "form");
});

test("custom skills are merged and can outrank by keyword", () => {
  const custom = {
    id: "job_apply",
    name: "求职申请填写",
    summary: "招聘申请专用流程",
    pageTypes: ["form"],
    keywords: ["求职", "招聘", "简历"],
    playbook: "先读取申请表，缺失信息询问用户，提交前确认。",
    guardrails: ["不编造经历"]
  };
  const all = mergeSkills(BUILTIN_SKILLS, [custom]);
  assert.equal(all.length, BUILTIN_SKILLS.length + 1);

  const snapshot = page({
    title: "求职申请表",
    text: "招聘 简历 求职 " + "填写".repeat(80),
    pageSignals: signals({ forms: 1, fields: 6, required_fields: 3 })
  });
  const profile = classifyPage(snapshot);
  const recommendations = recommendSkills(
    profile,
    all,
    snapshot.text.text,
    3
  );
  assert.ok(recommendations.some((item) => item.id === "job_apply"));
  assert.ok(recommendations.some((item) => item.id === "form_fill"));
});

test("skill pack round-trips and validates bad input", () => {
  const custom = {
    id: "job_apply",
    name: "求职申请填写",
    summary: "招聘申请专用流程",
    pageTypes: ["form"],
    keywords: ["求职"],
    playbook: "先读取申请表，缺失信息询问用户，提交前确认。",
    guardrails: ["不编造经历"]
  };
  const packed = createSkillPack([custom]);
  const parsed = parseSkillPack(packed);
  assert.equal(parsed[0].id, "job_apply");

  assert.throws(
    () => parseSkillPack('{"skills":[{"id":"Bad ID"}]}'),
    /id/
  );
  assert.throws(
    () =>
      mergeSkills(BUILTIN_SKILLS, [
        { ...custom, id: "form_fill" }
      ]),
    /冲突/
  );
  assert.throws(
    () => parseSkillPack('{"skills":[]}'),
    /没有技能/
  );
  assert.throws(
    () => parseSkillPack(JSON.stringify({ skills: [{ ...custom, id: "new" }] })),
    /冲突/
  );
});

test("the bundled example skill pack is importable", () => {
  const text = readFileSync(
    new URL("../examples/job-apply.skill.json", import.meta.url),
    "utf8"
  );
  const [skill] = parseSkillPack(text);
  assert.equal(skill.id, "job_apply");
  assert.deepEqual(skill.pageTypes, ["form"]);
});

test("custom skill detail carries an untrusted-content warning", () => {
  const custom = {
    id: "job_apply",
    name: "求职申请填写",
    summary: "招聘申请专用流程",
    pageTypes: ["form"],
    keywords: ["求职"],
    playbook: "先读取申请表，缺失信息询问用户，提交前确认。",
    guardrails: ["不编造经历"],
    source: "custom"
  };
  const detail = formatSkillDetail(custom);
  assert.match(detail, /不可信/);
  assert.match(detail, /权限/);
});
