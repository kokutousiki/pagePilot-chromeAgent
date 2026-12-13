import test from "node:test";
import assert from "node:assert/strict";

import {
  assessToolGate,
  getSiteRule,
  normalizeSiteRules,
  setSiteRule,
  siteFromUrl
} from "../lib/policy.js";

test("site keys strip www and keep ports", () => {
  assert.equal(siteFromUrl("https://www.Example.com/path"), "example.com");
  assert.equal(
    siteFromUrl("http://127.0.0.1:8787/test"),
    "127.0.0.1:8787"
  );
  assert.equal(siteFromUrl("chrome://settings"), "");
});

test("site rules only persist ask/block", () => {
  const rules = normalizeSiteRules({
    "WWW.Example.com": "block",
    "ask.example": "ask",
    "allow.example": "allow",
    bad: "nope"
  });
  assert.deepEqual(rules, {
    "example.com": "block",
    "ask.example": "ask"
  });
  assert.equal(getSiteRule(rules, "www.example.com"), "block");
  assert.equal(getSiteRule(rules, "unknown.example"), "allow");
});

test("setting allow removes a site rule", () => {
  let rules = setSiteRule({}, "example.com", "block");
  assert.equal(getSiteRule(rules, "example.com"), "block");
  rules = setSiteRule(rules, "www.example.com", "allow");
  assert.equal(getSiteRule(rules, "example.com"), "allow");
});

test("blocked site blocks reading and actions", () => {
  const read = assessToolGate({
    tool: "read_page",
    site: "example.com",
    siteRules: { "example.com": "block" }
  });
  assert.equal(read.blocked, true);

  const verify = assessToolGate({
    tool: "check_task",
    site: "example.com",
    siteRules: { "example.com": "block" }
  });
  assert.equal(verify.blocked, true, "check_task reads the page, so it must obey blocks");

  const click = assessToolGate({
    tool: "click_element",
    site: "example.com",
    siteRules: { "example.com": "block" },
    preview: { target: { name: "搜索" } }
  });
  assert.equal(click.blocked, true);
});

test("sensitive mode gates payment but not search", () => {
  const search = assessToolGate({
    tool: "click_element",
    site: "shop.example",
    approvalMode: "sensitive",
    preview: { target: { name: "搜索" } }
  });
  assert.equal(search.required, false);

  const pay = assessToolGate({
    tool: "click_element",
    site: "shop.example",
    approvalMode: "sensitive",
    preview: { target: { name: "提交订单" } }
  });
  assert.equal(pay.required, true);
  assert.equal(pay.level, "sensitive");
  assert.match(pay.reason, /支付|交易/);
});

test("unnamed click targets require confirmation in sensitive mode", () => {
  const unnamed = assessToolGate({
    tool: "click_element",
    site: "form.example",
    approvalMode: "sensitive",
    preview: {
      target: {
        name: "(未命名)",
        context: "继续",
        role: "button",
        heuristic: true
      }
    }
  });
  assert.equal(unnamed.required, true);
  assert.equal(unnamed.level, "sensitive");
  assert.match(unnamed.reason, /未命名|继续/);
  assert.match(unnamed.targetName, /继续/);

  const auto = assessToolGate({
    tool: "click_element",
    site: "form.example",
    approvalMode: "auto",
    preview: { target: { name: "(未命名)", context: "继续" } }
  });
  assert.equal(auto.required, false);
});

test("password typing and submit are sensitive", () => {
  const password = assessToolGate({
    tool: "type_text",
    site: "example.com",
    approvalMode: "sensitive",
    args: { element_id: "e1", text: "secret" },
    preview: { target: { type: "password", name: "密码" } }
  });
  assert.equal(password.required, true);

  const submit = assessToolGate({
    tool: "type_text",
    site: "example.com",
    approvalMode: "sensitive",
    args: { element_id: "e1", text: "x", submit: true },
    preview: { target: { name: "搜索" } }
  });
  assert.equal(submit.required, true);
});

test("site ask allows an allow-site decision but all mode does not", () => {
  const siteAsk = assessToolGate({
    tool: "click_element",
    site: "example.com",
    siteRules: { "example.com": "ask" },
    approvalMode: "sensitive",
    preview: { target: { name: "搜索" } }
  });
  assert.equal(siteAsk.required, true);
  assert.equal(siteAsk.level, "site");
  assert.equal(siteAsk.allowSite, true);

  const all = assessToolGate({
    tool: "click_element",
    site: "example.com",
    siteRules: { "example.com": "ask" },
    approvalMode: "all",
    preview: { target: { name: "搜索" } }
  });
  assert.equal(all.required, true);
  assert.equal(all.level, "all");
  assert.equal(all.allowSite, false);
});

test("navigating to a blocked target is denied", () => {
  const result = assessToolGate({
    tool: "navigate",
    site: "example.com",
    args: { url: "https://blocked.example/path" },
    siteRules: { "blocked.example": "block" },
    approvalMode: "auto"
  });
  assert.equal(result.blocked, true);
});

test("read-only tools pass an ask site without prompting", () => {
  const result = assessToolGate({
    tool: "read_page",
    site: "example.com",
    siteRules: { "example.com": "ask" },
    approvalMode: "sensitive"
  });
  assert.equal(result.required, false);
  assert.equal(result.blocked, false);
});
