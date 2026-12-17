import {
  normalizeApprovalMode,
  originFromUrl,
  normalizeSiteRules
} from "./policy.js";
import {
  MAX_CUSTOM_SKILLS,
  normalizeCustomSkills,
  normalizeSkill
} from "./skills.js";
import { normalizeWorkflowList } from "./workflows.js";
import { normalizeMemoryMode } from "./memory.js";

export const PROVIDERS = {
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    keyUrl: "https://platform.deepseek.com/api_keys"
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    keyUrl: "https://platform.openai.com/api-keys"
  },
  custom: {
    label: "自定义",
    baseUrl: "",
    model: "",
    keyUrl: ""
  }
};

export const DEFAULT_SETTINGS = {
  provider: "deepseek",
  baseUrl: PROVIDERS.deepseek.baseUrl,
  model: PROVIDERS.deepseek.model,
  apiKey: "",
  maxSteps: 256,
  temperature: 0.2,
  approvalMode: "sensitive",
  memoryMode: "smart",
  sendImages: false,
  visionAssist: true,
  visionTrigger: "preview",
  visionAutoSites: [],
  visionViewportSites: [],
  visionAutoTarget: "",
  visionModel: "",
  visionBaseUrl: "",
  visionApiKey: "",
  learnWorkflows: true
};

export const SETTINGS_KEY = "pp_settings_v1";
export const CHAT_KEY = "pp_chat_v1";
export const SITE_RULES_KEY = "pp_site_rules_v1";
export const CUSTOM_SKILLS_KEY = "pp_custom_skills_v1";
export const WORKFLOWS_KEY = "pp_workflows_v1";

export function normalizeSettings(input = {}) {
  const visionAutoSites = Array.isArray(input.visionAutoSites) ? [...new Set(input.visionAutoSites.filter(
    site => typeof site === "string" && site && !site.includes("*") && site === originFromUrl(site)
  ))] : [];
  const provider = Object.hasOwn(PROVIDERS, input.provider)
    ? input.provider
    : DEFAULT_SETTINGS.provider;

  return {
    provider,
    baseUrl: String(input.baseUrl ?? DEFAULT_SETTINGS.baseUrl).trim(),
    model: String(input.model ?? DEFAULT_SETTINGS.model).trim(),
    apiKey: String(input.apiKey ?? "").trim(),
    maxSteps: clampNumber(input.maxSteps, 4, 256, DEFAULT_SETTINGS.maxSteps),
    temperature: clampNumber(input.temperature, 0, 1.5, DEFAULT_SETTINGS.temperature),
    approvalMode: normalizeApprovalMode(input.approvalMode),
    memoryMode: normalizeMemoryMode(input.memoryMode),
    sendImages: Boolean(input.sendImages),
    visionAssist: input.visionAssist !== false,
    visionTrigger: ["manual", "auto"].includes(input.visionTrigger) ? input.visionTrigger : "preview",
    visionAutoSites,
    visionViewportSites: visionAutoSites.filter(site => Array.isArray(input.visionViewportSites) &&
      input.visionViewportSites.includes(site)),
    visionAutoTarget: typeof input.visionAutoTarget === "string" ? input.visionAutoTarget : "",
    visionModel: String(input.visionModel || "").trim(),
    visionBaseUrl: String(input.visionBaseUrl || "").trim(),
    visionApiKey: String(input.visionApiKey || "").trim(),
    learnWorkflows:
      input.learnWorkflows == null ? true : Boolean(input.learnWorkflows)
  };
}

function clampNumber(value, min, max, fallback) {
  if (value == null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function chatEndpoint(baseUrl) {
  const trimmed = String(baseUrl || "")
    .trim()
    .replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function validateSettings(settings) {
  if (!settings.baseUrl) return "请填写 API Base URL。";
  try {
    const url = new URL(settings.baseUrl);
    if (!["http:", "https:"].includes(url.protocol)) {
      return "Base URL 必须以 http:// 或 https:// 开头。";
    }
  } catch {
    return "Base URL 格式不正确。";
  }
  if (!settings.model) return "请填写模型名称。";
  if (settings.provider !== "custom" && !settings.apiKey) {
    return "请填写 API Key；如果使用本地模型，请把服务商切换为「自定义」。";
  }
  return "";
}

export function modelLabel(settings) {
  if (!settings.model) return "未配置模型";
  if (settings.provider === "custom") return settings.model;
  return `${PROVIDERS[settings.provider]?.label || "自定义"} · ${settings.model}`;
}

export function isConfigured(settings) {
  if (!settings.baseUrl || !settings.model) return false;
  if (settings.provider !== "custom" && !settings.apiKey) return false;
  return true;
}

export async function loadSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = stored[SETTINGS_KEY] || {};
  const normalized = normalizeSettings(raw);

  // v1.4.2: the old default was 16. Lift only that untouched legacy default;
  // leave any other explicit user choice (e.g. 8 or 64) alone.
  if (Number(raw.maxSteps) === 16) normalized.maxSteps = 256;
  return normalized;
}

export async function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  await chrome.storage.local.set({ [SETTINGS_KEY]: normalized });
  return normalized;
}

export async function saveMemoryMode(mode) {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const memoryMode = normalizeMemoryMode(mode);
  await chrome.storage.local.set({ [SETTINGS_KEY]: { ...stored[SETTINGS_KEY], memoryMode } });
  return memoryMode;
}

export async function loadSiteRules() {
  const stored = await chrome.storage.local.get(SITE_RULES_KEY);
  return normalizeSiteRules(stored[SITE_RULES_KEY] || {});
}

export async function saveSiteRules(rules) {
  const normalized = normalizeSiteRules(rules);
  await chrome.storage.local.set({ [SITE_RULES_KEY]: normalized });
  return normalized;
}

export async function loadCustomSkills() {
  const stored = await chrome.storage.local.get(CUSTOM_SKILLS_KEY);
  return normalizeCustomSkills(stored[CUSTOM_SKILLS_KEY] || []);
}

export async function saveCustomSkills(skills) {
  const normalized = (Array.isArray(skills) ? skills : []).map((skill) =>
    normalizeSkill(skill, { source: "custom" })
  );
  if (normalized.length > MAX_CUSTOM_SKILLS) {
    throw new Error(`自定义技能最多 ${MAX_CUSTOM_SKILLS} 个。`);
  }
  await chrome.storage.local.set({ [CUSTOM_SKILLS_KEY]: normalized });
  return normalized;
}

export async function loadWorkflows() {
  const stored = await chrome.storage.local.get(WORKFLOWS_KEY);
  return normalizeWorkflowList(stored[WORKFLOWS_KEY] || []);
}

export async function saveWorkflows(workflows) {
  const normalized = normalizeWorkflowList(workflows);
  await chrome.storage.local.set({ [WORKFLOWS_KEY]: normalized });
  return normalized;
}

export async function clearWorkflows() {
  await chrome.storage.local.remove(WORKFLOWS_KEY);
}

export async function loadChat() {
  const stored = await chrome.storage.local.get(CHAT_KEY);
  const chat = stored[CHAT_KEY];
  if (!chat || typeof chat !== "object") return null;
  return {
    events: Array.isArray(chat.events) ? chat.events : [],
    messages: Array.isArray(chat.messages) ? chat.messages : [],
    memoryNote: typeof chat.memoryNote === "string" ? chat.memoryNote.slice(0, 2000) : "",
    updatedAt: Number(chat.updatedAt) || 0
  };
}

export async function saveChat(chat) {
  await chrome.storage.local.set({
    [CHAT_KEY]: {
      events: chat.events,
      messages: chat.messages,
      memoryNote: String(chat.memoryNote || "").slice(0, 2000),
      updatedAt: Date.now()
    }
  });
}

export async function clearChat() {
  await chrome.storage.local.remove(CHAT_KEY);
}
