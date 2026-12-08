import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeSettings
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
