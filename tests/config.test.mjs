import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_SETTINGS,
  loadSettings,
  loadWorkflows,
  normalizeSettings,
  saveWorkflows
} from "../lib/config.js";

test("max tool rounds defaults to 256", () => {
  assert.equal(DEFAULT_SETTINGS.maxSteps, 256);
  assert.equal(normalizeSettings({}).maxSteps, 256);
});

test("max tool rounds is clamped to 4–256", () => {
  assert.equal(normalizeSettings({ maxSteps: 2 }).maxSteps, 4);
  assert.equal(normalizeSettings({ maxSteps: 64 }).maxSteps, 64);
  assert.equal(normalizeSettings({ maxSteps: 300 }).maxSteps, 256);
});

test("invalid max tool rounds falls back to 256", () => {
  assert.equal(normalizeSettings({ maxSteps: "nope" }).maxSteps, 256);
  assert.equal(normalizeSettings({ maxSteps: null }).maxSteps, 256);
});

async function loadWithStored(stored) {
  const previous = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        get: async () => ({ pp_settings_v1: stored })
      }
    }
  };
  try {
    return await loadSettings();
  } finally {
    globalThis.chrome = previous;
  }
}

test("legacy default 16 migrates to 256, explicit values survive", async () => {
  assert.equal((await loadWithStored({ maxSteps: 16 })).maxSteps, 256);
  assert.equal((await loadWithStored({ maxSteps: 8 })).maxSteps, 8);
  assert.equal((await loadWithStored(null)).maxSteps, 256);
});

test("learning from verified tasks is on by default and can be turned off", () => {
  assert.equal(DEFAULT_SETTINGS.learnWorkflows, true);
  assert.equal(normalizeSettings({}).learnWorkflows, true);
  assert.equal(normalizeSettings({ learnWorkflows: false }).learnWorkflows, false);
});

test("workflow storage round-trips and drops corrupt entries", async () => {
  const store = {};
  const previous = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: store[key] }),
        set: async (patch) => Object.assign(store, patch),
        remove: async (key) => {
          delete store[key];
        }
      }
    }
  };

  try {
    const saved = await saveWorkflows([
      {
        host: "jobs.example.com",
        path_prefix: "/apply",
        steps: [
          {
            action: "type_text",
            target: { role: "textbox", name: "邮箱" },
            slot: "email",
            label: "邮箱"
          },
          {
            action: "click_element",
            target: { role: "button", name: "提交" }
          }
        ]
      },
      { host: "broken.example", steps: [] }
    ]);

    assert.equal(saved.length, 1);
    assert.equal(saved[0].id.startsWith("wf_"), true);

    const loaded = await loadWorkflows();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].steps.length, 2);

    store.pp_workflows_v1 = "corrupted";
    assert.deepEqual(await loadWorkflows(), []);
  } finally {
    globalThis.chrome = previous;
  }
});
