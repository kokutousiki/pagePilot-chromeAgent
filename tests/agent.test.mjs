import test from "node:test";
import assert from "node:assert/strict";

import { BrowserAgent } from "../lib/agent.js";

function setup({
  contract = null,
  verified = false,
  trace = [],
  learn = null,
  learnWorkflows = true,
  closing = "已完成。"
} = {}) {
  const events = [];
  let learnCalls = 0;
  const tools = {
    contractVerified: verified,
    getContract: () => contract,
    getTrace: () => trace,
    getWorkflows: () => [],
    learnFromTrace: async () => {
      learnCalls += 1;
      return learn;
    }
  };
  const agent = new BrowserAgent({
    settings: { maxSteps: 8, learnWorkflows },
    tools,
    emit: (type, payload) => events.push({ type, payload }),
    messages: []
  });
  agent.messages.push({ role: "assistant", content: closing });
  return { agent, events, learnCalls: () => learnCalls };
}

const contract = { goal: "提交申请", checks: [{ type: "url_contains", value: "/ok" }] };

test("no contract means no verification nagging", async () => {
  const { agent, events } = setup();
  await agent._finalizeEpisode();
  assert.equal(events.length, 0);
});

test("unverified contract plus a completion claim gets a warning", async () => {
  const { agent, events } = setup({
    contract,
    trace: [{}, {}],
    closing: "我已经帮你提交好了。"
  });
  await agent._finalizeEpisode();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "notice");
  assert.match(events[0].payload.text, /没有通过校验/);
});

test("a question is not treated as a false completion claim", async () => {
  const { agent, events, learnCalls } = setup({
    contract,
    closing: "还差邮箱，请提供一下？"
  });
  await agent._finalizeEpisode();
  assert.equal(events.length, 0);
  assert.equal(learnCalls(), 0);
});

test("verified contract learns a workflow and notifies the panel", async () => {
  const learned = {
    id: "wf_12345678",
    name: "提交申请",
    host: "jobs.example.com",
    steps: [{}, {}, {}],
    merged: false
  };
  const { agent, events, learnCalls } = setup({
    contract,
    verified: true,
    trace: [{}, {}, {}],
    learn: learned
  });
  await agent._finalizeEpisode();
  assert.equal(learnCalls(), 1);
  assert.equal(events.length, 2);
  assert.equal(events[0].type, "notice");
  assert.match(events[0].payload.text, /学习工作流/);
  assert.equal(events[1].type, "workflows-updated");
});

test("learning respects the settings switch", async () => {
  const { agent, events, learnCalls } = setup({
    contract,
    verified: true,
    trace: [{}, {}, {}],
    learn: { id: "wf_1", name: "x", host: "a.com", steps: [{}] },
    learnWorkflows: false
  });
  await agent._finalizeEpisode();
  assert.equal(learnCalls(), 0);
  assert.equal(events.length, 0);
});

test("a verified task that is too short to learn stays quiet", async () => {
  const { agent, events } = setup({
    contract,
    verified: true,
    trace: [{}, {}, {}],
    learn: null
  });
  await agent._finalizeEpisode();
  assert.equal(events.length, 0);
});
