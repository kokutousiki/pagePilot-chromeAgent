import { BrowserAgent, trimMessageForStorage } from "./lib/agent.js";
import { memoryProfile, messagesForStorage, normalizeMemoryMode } from "./lib/memory.js";
import { setupWorkbench } from "./lib/workbench.js";
import { downloadText } from "./lib/research.js";
import { testConnection } from "./lib/api.js";
import {
  DEFAULT_SETTINGS,
  SITE_RULES_KEY,
  PROVIDERS,
  clearChat,
  isConfigured,
  loadChat,
  loadCustomSkills,
  loadSettings,
  loadSiteRules,
  loadWorkflows,
  modelLabel,
  normalizeSettings,
  saveChat,
  saveMemoryMode,
  saveCustomSkills,
  saveSettings,
  saveSiteRules,
  saveWorkflows,
  validateSettings
} from "./lib/config.js";
import { renderMarkdown } from "./lib/markdown.js";
import {
  APPROVAL_MODES,
  MUTATING_TOOLS,
  PAGE_TOOLS,
  SITE_POLICIES,
  assessToolGate,
  getSiteRule,
  normalizeApprovalMode,
  originFromUrl,
  setSiteRule,
  siteFromUrl,
  targetSiteFromTool
} from "./lib/policy.js";
import {
  BUILTIN_SKILLS,
  MAX_CUSTOM_SKILLS,
  PAGE_TYPES,
  createSkillPack,
  mergeSkills,
  parseSkillPack
} from "./lib/skills.js";
import { BrowserTools, TOOL_META, formatControlCard } from "./lib/tools.js";
import { createVisualInspector, visualSettings, visionDestination } from "./lib/vision.js";
import { formatWorkflowDetail } from "./lib/workflows.js";

const $ = (selector) => document.querySelector(selector);

const els = {
  thread: $("#thread"),
  welcome: $("#welcome"),
  messages: $("#messages"),
  pageCard: $("#pageCard"),
  pageAvatar: $("#pageAvatar"),
  pageTitle: $("#pageTitle"),
  pageUrl: $("#pageUrl"),
  pageDot: $("#pageDot"),
  btnRefreshPage: $("#btnRefreshPage"),
  btnSitePolicy: $("#btnSitePolicy"),
  pageInsight: $("#pageInsight"),
  insightType: $("#insightType"),
  insightDesc: $("#insightDesc"),
  btnInsightSkills: $("#btnInsightSkills"),
  btnNewChat: $("#btnNewChat"),
  btnSettings: $("#btnSettings"),
  configNotice: $("#configNotice"),
  suggestions: $("#suggestions"),
  composer: $("#composer"),
  input: $("#input"),
  btnAttach: $("#btnAttach"),
  attachCount: $("#attachCount"),
  attachmentRow: $("#attachmentRow"),
  fileInput: $("#fileInput"),
  commandMenu: $("#commandMenu"),
  commandList: $("#commandList"),
  btnSend: $("#btnSend"),
  modelPill: $("#modelPill"),
  modelName: $("#modelName"),
  modelDot: $("#modelDot"),
  activity: $("#activity"),
  activityText: $("#activityText"),
  activityStep: $("#activityStep"),
  scrollBottom: $("#scrollBottom"),
  settingsDialog: $("#settingsDialog"),
  settingsForm: $("#settingsForm"),
  providerTabs: $("#providerTabs"),
  approvalTabs: $("#approvalTabs"),
  approvalHint: $("#approvalHint"),
  inputBaseUrl: $("#inputBaseUrl"),
  inputApiKey: $("#inputApiKey"),
  inputModel: $("#inputModel"),
  inputMaxSteps: $("#inputMaxSteps"),
  inputTemperature: $("#inputTemperature"),
  inputSendImages: $("#inputSendImages"),
  inputLearnWorkflows: $("#inputLearnWorkflows"),
  btnOpenSkills: $("#btnOpenSkills"),
  keyLink: $("#keyLink"),
  btnToggleKey: $("#btnToggleKey"),
  btnCloseSettings: $("#btnCloseSettings"),
  btnTest: $("#btnTest"),
  btnSave: $("#btnSave"),
  testResult: $("#testResult"),
  sitePolicyDialog: $("#sitePolicyDialog"),
  sitePolicyForm: $("#sitePolicyForm"),
  btnCloseSitePolicy: $("#btnCloseSitePolicy"),
  btnCancelSitePolicy: $("#btnCancelSitePolicy"),
  sitePolicyDomain: $("#sitePolicyDomain"),
  sitePolicyUrl: $("#sitePolicyUrl"),
  sitePolicyOptions: $("#sitePolicyOptions"),
  siteRulesList: $("#siteRulesList"),
  skillsDialog: $("#skillsDialog"),
  skillsList: $("#skillsList"),
  skillsCount: $("#skillsCount"),
  workflowList: $("#workflowList"),
  workflowCount: $("#workflowCount"),
  btnCloseSkills: $("#btnCloseSkills"),
  btnCloseSkillsFooter: $("#btnCloseSkillsFooter"),
  btnImportSkills: $("#btnImportSkills"),
  btnExportSkills: $("#btnExportSkills"),
  skillFileInput: $("#skillFileInput"),
  toast: $("#toast")
};

const state = {
  settings: { ...DEFAULT_SETTINGS },
  siteRules: {},
  skills: [...BUILTIN_SKILLS],
  customSkills: [],
  workflows: [],
  insight: null,
  attachments: [],
  commandMenuOpen: false,
  commandItems: [],
  commandIndex: 0,
  events: [],
  running: false,
  stopping: false,
  currentAssistantEventId: null,
  currentRound: 0,
  toolKeyToEventId: new Map(),
  pendingApprovals: new Map(),
  saveTimer: null,
  toastTimer: null,
  refreshTimer: null,
  assistantFrame: null,
  assistantLatest: null,
  pageContext: null,
  currentSite: "",
  siteDialogSite: "",
  siteDialogOrigin: "",
  initialSiteRules: {},
  draftSiteRules: {},
  draftProvider: DEFAULT_SETTINGS.provider,
  draftApprovalMode: DEFAULT_SETTINGS.approvalMode,
  testController: null
};

const eventNodes = new Map();
const tools = new BrowserTools();
tools.setWorkflowSink(async (next) => {
  state.workflows = await saveWorkflows(next);
  renderWorkflowList();
  return state.workflows;
});

const MAX_ATTACHMENTS = 5;
const MAX_IMAGE_ATTACHMENTS = 2;
const MAX_TEXT_FILE_BYTES = 1_000_000;
const MAX_IMAGE_FILE_BYTES = 8_000_000;
const MAX_TEXT_CHARS_PER_FILE = 30_000;
const MAX_TEXT_CHARS_TOTAL = 60_000;

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "jsonl",
  "csv",
  "tsv",
  "html",
  "htm",
  "xml",
  "yaml",
  "yml",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "css",
  "scss",
  "less",
  "py",
  "java",
  "go",
  "rs",
  "rb",
  "php",
  "sh",
  "ps1",
  "sql",
  "log",
  "ini",
  "toml"
]);

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);

const LOCAL_COMMANDS = [
  {
    token: "memory",
    label: "上下文记忆",
    desc: "切换记忆模式或为当前会话添加置顶备注",
    icon: "book",
    action: "memory"
  },
  {
    token: "research",
    label: "多页对比",
    desc: "预览多个网页，整理带来源的报告",
    icon: "tabs",
    action: "research"
  },
  {
    token: "templates",
    label: "任务模板",
    desc: "选择常用指令或创建本机模板",
    icon: "book",
    action: "templates"
  },
  {
    token: "new",
    label: "新对话",
    desc: "清空当前会话，开始新任务",
    icon: "plus",
    action: "new"
  },
  {
    token: "file",
    label: "添加文件",
    desc: "附加文本、代码、CSV 或图片",
    icon: "paperclip",
    action: "file"
  },
  {
    token: "skills",
    label: "技能库",
    desc: "查看内置技能和自定义技能",
    icon: "spark",
    action: "skills"
  },
  {
    token: "workflows",
    label: "工作流记忆",
    desc: "查看从已验证任务学到的工作流",
    icon: "spark",
    action: "workflows"
  },
  {
    token: "settings",
    label: "模型设置",
    desc: "修改模型、操作确认和视觉输入",
    icon: "sliders",
    action: "settings"
  },
  {
    token: "stop",
    label: "停止任务",
    desc: "停止正在执行的 Agent",
    icon: "stop",
    action: "stop"
  }
];

const SKILL_COMMAND_ALIASES = {
  form_fill: "form",
  checkout: "checkout",
  search_research: "search",
  article_reading: "article",
  login_flow: "login",
  dashboard_ops: "dashboard",
  message_compose: "message",
  table_extract: "table",
  social_publish: "social"
};

const visualInspector = createVisualInspector();
const agent = new BrowserAgent({
  settings: state.settings,
  tools,
  emit: handleAgentEvent,
  guard: requestToolApproval,
  messages: []
});

function insertDraft(prompt) {
  els.input.value = [els.input.value.trimEnd(), prompt].filter(Boolean).join("\n\n");
  hideCommandMenu();
  autoResizeInput();
  updateSendState();
  els.input.focus({ preventScroll: true });
  els.input.setSelectionRange(els.input.value.length, els.input.value.length);
}

const openWorkbench = setupWorkbench({
  settings: () => state.settings,
  insertDraft,
  openWorkflows: () => openSkillsDialog(true),
  openSettings,
  isBusy: () => state.running,
  toast
});

function uid(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function createIcon(name, className = "icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
}

function formatUrl(url) {
  if (!url) return "—";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.hostname}${parsed.pathname === "/" ? "" : parsed.pathname}${
        parsed.search || ""
      }`;
    }
    return url;
  } catch {
    return url;
  }
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function truncate(text, max = 90) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function sanitizeArgsForDisplay(name, args) {
  const source = args && typeof args === "object" ? args : {};
  if (name === "type_text") {
    const text = String(source.text || "");
    return {
      element_id: source.element_id,
      text: text ? `（${text.length} 个字符，已隐藏）` : "（空）",
      ...(source.submit ? { submit: true } : {}),
      ...(source.clear === false ? { clear: false } : {})
    };
  }
  return source;
}

function argumentSummary(name, args) {
  const source = args || {};
  switch (name) {
    case "read_page":
      return source.query ? `查找「${truncate(source.query, 50)}」` : "读取正文与可交互元素";
    case "click_element":
      return `目标 ${source.element_id || "—"}`;
    case "type_text":
      return `目标 ${source.element_id || "—"} · ${
        String(source.text || "").length
      } 个字符`;
    case "select_option":
      return `${source.element_id || "—"} · 「${truncate(source.option, 40)}」`;
    case "press_key":
      return `按键 ${source.key || "—"}`;
    case "scroll_page":
      return `${source.direction || "down"}${
        source.amount ? ` · ${source.amount}px` : ""
      }`;
    case "navigate":
    case "open_tab":
      return truncate(source.url, 100);
    case "go_back":
      return "当前标签页";
    case "list_tabs":
      return "当前浏览器窗口";
    case "switch_tab":
      return `tab_id ${source.tab_id ?? "—"}`;
    case "wait":
      return `${source.seconds ?? 1} 秒`;
    case "list_skills":
      return "列出全部可用技能";
    case "load_skill":
      return `技能 ${source.skill_id || "—"}`;
    default:
      return "执行中";
  }
}

function toolLabel(name) {
  return TOOL_META[name]?.label || name || "工具";
}

function toolIcon(name) {
  return TOOL_META[name]?.icon || "terminal";
}

/* ------------------------------------------------------------------ */
/* Rendering                                                          */
/* ------------------------------------------------------------------ */

function setWelcomeVisible(visible) {
  els.welcome.hidden = !visible;
}

function isNearBottom(threshold = 140) {
  return (
    els.thread.scrollHeight - els.thread.scrollTop - els.thread.clientHeight <
    threshold
  );
}

function scrollToBottom(force = false) {
  if (!force && !isNearBottom(220)) return;
  els.thread.scrollTop = els.thread.scrollHeight;
  syncScrollButton();
}

function syncScrollButton() {
  const hasMessages = state.events.length > 0;
  const farFromBottom =
    els.thread.scrollHeight - els.thread.scrollTop - els.thread.clientHeight > 260;
  els.scrollBottom.hidden = !(hasMessages && farFromBottom);
}

function scheduleAssistantRender(eventId) {
  state.assistantLatest = { eventId };
  if (state.assistantFrame) return;

  state.assistantFrame = requestAnimationFrame(() => {
    state.assistantFrame = null;
    const targetId = state.assistantLatest?.eventId;
    if (!targetId) return;
    const event = state.events.find((item) => item.id === targetId);
    if (!event) return;
    renderAssistantBody(event);
    if (isNearBottom(220)) scrollToBottom(true);
  });
}

function renderAssistantBody(event) {
  const node = eventNodes.get(event.id);
  if (!node) return;
  const body = node.querySelector(".assistant-body");
  if (!body) return;

  body.replaceChildren(renderMarkdown(event.text || ""));
  body.classList.toggle("is-streaming", Boolean(event.streaming));
  node.querySelector(".desk-export").hidden = Boolean(event.streaming || !event.text?.trim());
}

function createAssistantNode(event) {
  const node = document.createElement("div");
  node.className = "message message-assistant";
  node.dataset.eventId = event.id;

  const avatar = document.createElement("div");
  avatar.className = "assistant-avatar";
  avatar.append(createIcon("spark", "icon"));
  // The avatar's SVG needs its own viewBox because it is a standalone glyph.
  avatar.querySelector("svg").setAttribute("viewBox", "0 0 24 24");

  const main = document.createElement("div");
  main.className = "assistant-main";

  const name = document.createElement("div");
  name.className = "assistant-name";
  const label = document.createElement("span");
  label.textContent = "PagePilot";
  const model = document.createElement("span");
  model.className = "model-tag";
  model.textContent = event.model || state.settings.model || "";
  name.append(label, model);
  const save = document.createElement("button");
  save.type = "button";
  save.className = "desk-link desk-export";
  save.textContent = "导出 .md";
  save.title = "将此回答保存为 Markdown";
  save.hidden = Boolean(event.streaming || !event.text?.trim());
  save.onclick = () => downloadText(event.text, "PagePilot-answer.md");
  name.append(save);

  const body = document.createElement("div");
  body.className = "assistant-body";
  body.classList.toggle("is-streaming", Boolean(event.streaming));
  body.append(renderMarkdown(event.text || ""));

  main.append(name, body);
  node.append(avatar, main);
  return node;
}

function createToolStatusIcon(status) {
  const span = document.createElement("span");
  span.className = "tool-status-icon";
  if (status === "ok") span.append(createIcon("check", "icon"));
  else if (status === "error" || status === "denied") {
    span.append(createIcon("alert", "icon"));
  } else if (status === "waiting") {
    span.append(createIcon("lock", "icon"));
  } else if (status === "cancelled") {
    span.append(createIcon("info", "icon"));
  }
  return span;
}

function toolRawText(event) {
  const parts = [];
  const evidence = event.detail?.evidence;
  if (event.name === "check_task" && evidence?.source === "page_snapshot") {
    parts.push("页面回读 · " + evidence.site + "\n初始满足 " + (evidence.initial?.passedCount ?? "未知") +
      " 项，当前满足 " + event.detail.passedCount + "/" + event.detail.total +
      " 项，期间执行 " + evidence.actions + " 次操作。" +
      (evidence.observationOnly ? "只能确认现状。" : "仅核对页面，未独立核验服务端。"));
  }
  if (event.args && Object.keys(event.args).length) {
    parts.push(`参数\n${JSON.stringify(event.args, null, 2)}`);
  }
  if (event.detail && Object.keys(event.detail).length) {
    parts.push(`结果\n${JSON.stringify(event.detail, null, 2)}`);
  }
  if (event.rawPreview) {
    parts.push(`返回内容\n${event.rawPreview}`);
  }
  return parts.join("\n\n").slice(0, 4500);
}

function applyToolState(node, event) {
  const card = node.querySelector(".tool-card");
  if (!card) return;

  card.dataset.status = event.status || "running";
  const summary = node.querySelector(".tool-summary");
  if (summary) summary.textContent = event.summary || "";

  const time = node.querySelector(".tool-time");
  if (time) {
    if (event.status === "running") time.textContent = "执行中";
    else if (event.status === "waiting") time.textContent = "等待确认";
    else if (event.durationMs != null) time.textContent = formatDuration(event.durationMs);
    else time.textContent = "";
  }

  const statusIcon = node.querySelector(".tool-status-icon");
  if (statusIcon) {
    const replacement = createToolStatusIcon(event.status);
    statusIcon.replaceWith(replacement);
  }

  const raw = node.querySelector(".tool-raw");
  const toggle = node.querySelector(".tool-toggle");
  const rawText =
    event.status === "running" || event.status === "waiting"
      ? ""
      : toolRawText(event);
  const isOpen = Boolean(rawText) && card.classList.contains("is-open");
  if (raw) {
    raw.textContent = rawText;
    raw.hidden = !isOpen;
  }
  if (toggle) {
    toggle.classList.toggle("is-static", !rawText);
    toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
  }
  if (!rawText) {
    card.classList.remove("is-open");
  }

  renderApprovalArea(node, event);
}

function renderApprovalArea(node, event) {
  const area = node.querySelector(".approval-area");
  if (!area) return;

  area.replaceChildren();
  const approval = event.approval;
  const visible = event.status === "waiting" && approval;
  area.hidden = !visible;
  if (!visible) return;

  const box = document.createElement("div");
  box.className = "approval-box";

  const title = document.createElement("div");
  title.className = "approval-title";
  title.append(createIcon("lock", "icon"));
  const titleText = document.createElement("span");
  titleText.textContent =
    approval.level === "site" ? "此网站需要操作确认" : "请确认网页操作";
  title.append(titleText);

  const reason = document.createElement("p");
  reason.className = "approval-reason";
  reason.textContent = approval.reason || "请确认是否允许本次操作。";

  const detail = document.createElement("p");
  detail.className = "approval-detail";
  detail.textContent = approval.detail || "";

  const actions = document.createElement("div");
  actions.className = "approval-actions";

  const allow = document.createElement("button");
  allow.type = "button";
  allow.className = "approval-btn is-primary";
  allow.dataset.approval = "allow";
  allow.dataset.approvalKey = approval.key || "";
  allow.textContent = "允许一次";
  actions.append(allow);

  if (approval.allowSite) {
    const allowSite = document.createElement("button");
    allowSite.type = "button";
    allowSite.className = "approval-btn";
    allowSite.dataset.approval = "allow-site";
    allowSite.dataset.approvalKey = approval.key || "";
    allowSite.textContent = "本网站允许";
    actions.append(allowSite);
  }

  const deny = document.createElement("button");
  deny.type = "button";
  deny.className = "approval-btn is-danger";
  deny.dataset.approval = "deny";
  deny.dataset.approvalKey = approval.key || "";
  deny.textContent = "拒绝";
  actions.append(deny);

  box.append(title, reason);
  if (detail.textContent) box.append(detail);
  box.append(actions);
  area.append(box);
}

function createToolNode(event) {
  const wrap = document.createElement("div");
  wrap.className = "tool-event";
  wrap.dataset.eventId = event.id;

  const card = document.createElement("div");
  card.className = "tool-card";
  card.dataset.status = event.status || "running";

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "tool-toggle";
  toggle.setAttribute("aria-expanded", "false");

  const iconWrap = document.createElement("span");
  iconWrap.className = "tool-icon";
  iconWrap.append(createIcon(toolIcon(event.name), "icon"));

  const content = document.createElement("span");
  content.className = "tool-content";

  const heading = document.createElement("span");
  heading.className = "tool-heading";

  const name = document.createElement("span");
  name.className = "tool-name";
  name.textContent = toolLabel(event.name);

  heading.append(name, createToolStatusIcon(event.status));

  const time = document.createElement("span");
  time.className = "tool-time";
  time.textContent = event.status === "running" ? "执行中" : "";

  const summary = document.createElement("span");
  summary.className = "tool-summary";
  summary.textContent = event.summary || "";

  content.append(heading, summary);
  heading.append(time);

  const chevron = createIcon("chevron", "icon tool-chevron");
  toggle.append(iconWrap, content, chevron);

  const raw = document.createElement("pre");
  raw.className = "tool-raw";
  raw.hidden = true;

  const approvalArea = document.createElement("div");
  approvalArea.className = "approval-area";
  approvalArea.hidden = true;

  card.append(toggle, raw, approvalArea);
  wrap.append(card);

  if (event.status !== "running") applyToolState(wrap, event);
  return wrap;
}

function createNoticeNode(event) {
  const node = document.createElement("div");
  node.className = "notice-row";
  node.dataset.eventId = event.id;
  if (event.icon !== false) node.append(createIcon("info", "icon"));
  const span = document.createElement("span");
  span.textContent = event.text || "";
  node.append(span);
  return node;
}

function createErrorNode(event) {
  const node = document.createElement("div");
  node.className = "error-card";
  node.dataset.eventId = event.id;

  const icon = document.createElement("div");
  icon.className = "error-icon";
  icon.append(createIcon("alert", "icon"));

  const copy = document.createElement("div");
  copy.className = "error-copy";
  const title = document.createElement("div");
  title.className = "error-title";
  title.textContent = event.title || "请求失败";
  const text = document.createElement("div");
  text.className = "error-text";
  text.textContent = event.text || "发生未知错误。";
  copy.append(title, text);

  if (event.showSettings !== false) {
    const actions = document.createElement("div");
    actions.className = "error-actions";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "error-action";
    button.dataset.action = "settings";
    button.textContent = "检查模型设置";
    actions.append(button);
    copy.append(actions);
  }

  node.append(icon, copy);
  return node;
}

function createEventNode(event) {
  if (event.type === "user") {
    const node = document.createElement("div");
    node.className = "message message-user";
    node.dataset.eventId = event.id;
    const bubble = document.createElement("div");
    bubble.className = "user-bubble";

    if (event.skill) {
      const chip = document.createElement("span");
      chip.className = "user-skill-chip";
      chip.append(createIcon(event.skill.icon || "spark", "icon"));
      const label = document.createElement("span");
      label.textContent = `技能：${event.skill.name}`;
      chip.append(label);
      bubble.append(chip);
    }

    const text = document.createElement("div");
    text.className = "user-text";
    text.textContent = event.text || "";
    bubble.append(text);

    if (Array.isArray(event.attachments) && event.attachments.length) {
      const attachments = document.createElement("div");
      attachments.className = "user-attachments";
      for (const attachment of event.attachments) {
        const item = document.createElement("span");
        item.className = "user-attachment";
        item.title = attachment.name;
        item.append(createIcon(attachment.kind === "image" ? "eye" : "file", "icon"));
        const name = document.createElement("span");
        name.textContent = attachment.name;
        item.append(name);
        attachments.append(item);
      }
      bubble.append(attachments);
    }

    node.append(bubble);
    return node;
  }

  if (event.type === "assistant") {
    return createAssistantNode(event);
  }

  if (event.type === "tool") {
    return createToolNode(event);
  }

  if (event.type === "notice") {
    return createNoticeNode(event);
  }

  if (event.type === "error") {
    return createErrorNode(event);
  }

  return null;
}

function appendEventToDom(event, { scroll = true } = {}) {
  const node = createEventNode(event);
  if (!node) return;
  eventNodes.set(event.id, node);
  els.messages.append(node);
  setWelcomeVisible(false);
  if (scroll) requestAnimationFrame(() => scrollToBottom(true));
  syncScrollButton();
}

function addEvent(event, options = {}) {
  const full = {
    ts: Date.now(),
    ...event,
    id: event.id || uid("ev")
  };
  state.events.push(full);
  trimEvents();
  appendEventToDom(full, options);
  scheduleSave();
  return full;
}

function updateEvent(id, patch) {
  const event = state.events.find((item) => item.id === id);
  if (!event) return null;
  Object.assign(event, patch);
  return event;
}

function trimEvents() {
  const limit = 180;
  if (state.events.length <= limit) return;

  const remove = state.events.splice(0, state.events.length - limit);
  for (const event of remove) {
    const node = eventNodes.get(event.id);
    node?.remove();
    eventNodes.delete(event.id);
  }
}

function renderRestoredEvents(events) {
  els.messages.replaceChildren();
  eventNodes.clear();
  state.events = events.slice(-180);

  for (const event of state.events) {
    const node = createEventNode(event);
    if (!node) continue;
    eventNodes.set(event.id, node);
    els.messages.append(node);
  }

  setWelcomeVisible(state.events.length === 0);
  requestAnimationFrame(() => scrollToBottom(true));
  syncScrollButton();
}

/* ------------------------------------------------------------------ */
/* Activity + composer state                                          */
/* ------------------------------------------------------------------ */

function showActivity(text, step) {
  els.activity.hidden = false;
  els.activityText.textContent = text || "处理中…";
  if (step != null) els.activityStep.textContent = step;
}

function hideActivity() {
  els.activity.hidden = true;
  els.activity.classList.remove("is-waiting");
  els.activityStep.textContent = "";
}

function setRunning(running) {
  state.running = running;
  els.btnSend.classList.toggle("is-running", running);
  els.btnSend.title = running ? "停止" : "发送";
  els.btnSend.setAttribute("aria-label", running ? "停止" : "发送");
  els.btnSend.disabled = false;
  if (!running) updateSendState();
  if (running) {
    showActivity("正在准备…", state.currentRound ? `第 ${state.currentRound} 步` : "");
  } else {
    hideActivity();
  }
}

function autoResizeInput() {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(els.input.scrollHeight, 132)}px`;
}

function updateSendState() {
  if (state.running) {
    els.btnSend.disabled = false;
    return;
  }
  els.btnSend.disabled =
    !els.input.value.trim() && state.attachments.length === 0;
}

/* ------------------------------------------------------------------ */
/* Attachments                                                        */
/* ------------------------------------------------------------------ */

function fileExtension(name) {
  const match = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] || "";
}

function isTextAttachment(file) {
  const mime = String(file.type || "").toLowerCase();
  return (
    mime.startsWith("text/") ||
    ["application/json", "application/xml", "application/javascript"].includes(
      mime
    ) ||
    TEXT_EXTENSIONS.has(fileExtension(file.name))
  );
}

function isImageAttachment(file) {
  const mime = String(file.type || "").toLowerCase();
  return mime.startsWith("image/") || IMAGE_EXTENSIONS.has(fileExtension(file.name));
}

function formatFileSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function makeAttachmentId() {
  return `att_${crypto.randomUUID()}`;
}

async function readTextAttachment(file, availableChars) {
  if (file.size > MAX_TEXT_FILE_BYTES) {
    throw new Error(`「${file.name}」超过 1MB 的文本上限。`);
  }

  const raw = await file.text();
  if (raw.includes("\u0000")) {
    throw new Error(`「${file.name}」看起来是二进制文件，暂不支持。`);
  }

  const limit = Math.max(
    0,
    Math.min(MAX_TEXT_CHARS_PER_FILE, availableChars)
  );
  if (limit < 200) throw new Error("文本附件总量已达上限。");

  const text = raw.slice(0, limit);
  return {
    id: makeAttachmentId(),
    kind: "text",
    name: file.name,
    size: file.size,
    mime: file.type || "text/plain",
    chars: text.length,
    totalChars: raw.length,
    truncated: raw.length > text.length,
    text
  };
}

async function readImageAttachment(file) {
  if (!state.settings.sendImages) {
    throw new Error(
      "图片附件默认关闭。请先在设置 → 高级设置中启用「发送图片附件」。"
    );
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error(`「${file.name}」超过 8MB 的图片上限。`);
  }

  const bitmap = await createImageBitmap(file);
  const maxDimension = 1600;
  const scale = Math.min(
    1,
    maxDimension / Math.max(bitmap.width, bitmap.height)
  );
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法处理图片：画布不可用。");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  let dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  if (dataUrl.length > 2_200_000) {
    dataUrl = canvas.toDataURL("image/jpeg", 0.65);
  }

  return {
    id: makeAttachmentId(),
    kind: "image",
    name: file.name,
    size: file.size,
    mime: "image/jpeg",
    width,
    height,
    dataUrl,
    chars: 0,
    truncated: false
  };
}

function activeTextChars() {
  return state.attachments
    .filter((attachment) => attachment.kind === "text")
    .reduce((sum, attachment) => sum + attachment.chars, 0);
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  let added = 0;
  const errors = [];
  let imageBlocked = false;

  for (const file of files) {
    if (state.attachments.length >= MAX_ATTACHMENTS) {
      errors.push(`最多附加 ${MAX_ATTACHMENTS} 个文件。`);
      break;
    }

    const duplicate = state.attachments.some(
      (attachment) =>
        attachment.name === file.name && attachment.size === file.size
    );
    if (duplicate) continue;

    if (isImageAttachment(file)) {
      if (!state.settings.sendImages) {
        imageBlocked = true;
        continue;
      }
      if (
        state.attachments.filter((attachment) => attachment.kind === "image")
          .length >= MAX_IMAGE_ATTACHMENTS
      ) {
        errors.push(`最多附加 ${MAX_IMAGE_ATTACHMENTS} 张图片。`);
        continue;
      }
      try {
        state.attachments.push(await readImageAttachment(file));
        added += 1;
      } catch (error) {
        errors.push(error?.message || String(error));
      }
      continue;
    }

    if (isTextAttachment(file)) {
      try {
        state.attachments.push(
          await readTextAttachment(
            file,
            MAX_TEXT_CHARS_TOTAL - activeTextChars()
          )
        );
        added += 1;
      } catch (error) {
        errors.push(error?.message || String(error));
      }
      continue;
    }

    errors.push(`不支持「${file.name}」；目前支持文本/代码/CSV 与图片。`);
  }

  if (imageBlocked) {
    errors.unshift(
      "图片附件默认关闭：请先在设置 → 高级设置中启用「发送图片附件」，并确认模型支持视觉输入。"
    );
  }

  renderAttachments();
  updateSendState();
  if (errors.length) {
    toast(errors.slice(0, 2).join(" "));
  } else if (added > 0) {
    els.input.focus({ preventScroll: true });
  }
}

function renderAttachments() {
  els.attachmentRow.replaceChildren();
  els.attachmentRow.hidden = state.attachments.length === 0;
  els.attachCount.hidden = state.attachments.length === 0;
  els.attachCount.textContent = String(state.attachments.length);

  for (const attachment of state.attachments) {
    const chip = document.createElement("div");
    chip.className = "attachment-chip";

    const preview = document.createElement("span");
    if (attachment.kind === "image" && attachment.dataUrl) {
      preview.className = "attachment-thumb";
      const img = document.createElement("img");
      img.src = attachment.dataUrl;
      img.alt = "";
      preview.append(img);
    } else {
      preview.className = "attachment-icon";
      preview.append(createIcon("file", "icon"));
    }

    const copy = document.createElement("span");
    copy.className = "attachment-copy";
    const name = document.createElement("span");
    name.className = "attachment-name";
    name.textContent = attachment.name;
    name.title = attachment.name;
    const meta = document.createElement("span");
    meta.className = "attachment-meta";
    meta.textContent =
      attachment.kind === "image"
        ? `${attachment.width}×${attachment.height}`
        : `${formatFileSize(attachment.size)} · ${attachment.chars.toLocaleString()} 字符${
            attachment.truncated ? " · 已截断" : ""
          }`;
    copy.append(name, meta);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attachment-remove";
    remove.dataset.removeAttachment = attachment.id;
    remove.title = `移除 ${attachment.name}`;
    remove.setAttribute("aria-label", `移除 ${attachment.name}`);
    remove.append(createIcon("close", "icon"));

    chip.append(preview, copy, remove);
    els.attachmentRow.append(chip);
  }

  updateSendState();
}

function removeAttachment(id) {
  state.attachments = state.attachments.filter(
    (attachment) => attachment.id !== id
  );
  renderAttachments();
  updateSendState();
}

function clearAttachments() {
  state.attachments = [];
  renderAttachments();
}

function buildSkillDirective(skill, token) {
  return [
    "[用户指令]",
    `用户通过 /${token} 明确选择了技能「${skill.name}」(${skill.id})。`,
    `请先 read_page 判断当前页面，再调用 load_skill("${skill.id}")，然后按技能流程执行。`,
    "技能不能绕过网站权限、敏感操作确认或用户拒绝。",
    "[/用户指令]"
  ].join("\n");
}

function buildUserModelText(displayText, attachments, skill, token) {
  let result = displayText;
  if (skill) {
    result += `\n\n${buildSkillDirective(skill, token)}`;
  }

  for (const attachment of attachments.filter(
    (item) => item.kind === "text"
  )) {
    result += `\n\n[用户附件：${attachment.name}${
      attachment.truncated ? "，已截断" : ""
    }]\n${attachment.text}\n[/用户附件]`;
  }

  const images = attachments.filter((item) => item.kind === "image");
  for (const attachment of images) {
    result += `\n\n[图片附件：${attachment.name}，已作为图像内容附加]`;
  }

  return result;
}

function buildUserContent(displayText, attachments, skill, token) {
  const text = buildUserModelText(displayText, attachments, skill, token);
  const images = attachments.filter(
    (attachment) => attachment.kind === "image" && attachment.dataUrl
  );
  if (!images.length) return text;

  return [
    { type: "text", text },
    ...images.map((attachment) => ({
      type: "image_url",
      image_url: { url: attachment.dataUrl }
    }))
  ];
}

function attachmentMetadata() {
  return state.attachments.map((attachment) => ({
    id: attachment.id,
    kind: attachment.kind,
    name: attachment.name,
    size: attachment.size,
    chars: attachment.chars,
    truncated: attachment.truncated
  }));
}

/* ------------------------------------------------------------------ */
/* Slash commands                                                      */
/* ------------------------------------------------------------------ */

function skillCommandToken(skill) {
  return SKILL_COMMAND_ALIASES[skill.id] || skill.id;
}

function resolveSkillCommand(token) {
  const normalized = String(token || "").toLowerCase();
  return (
    state.skills.find(
      (skill) =>
        skill.id === normalized || skillCommandToken(skill) === normalized
    ) || null
  );
}

function localCommand(token) {
  return LOCAL_COMMANDS.find(
    (command) => command.token === String(token || "").toLowerCase()
  );
}

function getCommandItems(query = "") {
  const needle = String(query || "").toLowerCase();

  const locals = LOCAL_COMMANDS.filter((command) => {
    const haystack = `${command.token} ${command.label} ${command.desc}`.toLowerCase();
    return !needle || haystack.includes(needle);
  }).map((command) => ({
    kind: "local",
    token: command.token,
    label: command.label,
    desc: command.desc,
    icon: command.icon,
    action: command.action
  }));

  const skills = state.skills
    .filter((skill) => {
      const token = skillCommandToken(skill);
      const haystack = `${token} ${skill.id} ${skill.name} ${skill.summary}`.toLowerCase();
      return !needle || haystack.includes(needle);
    })
    .map((skill) => ({
      kind: "skill",
      token: skillCommandToken(skill),
      label: skill.name,
      desc: skill.summary,
      icon: skill.icon,
      skill
    }));

  return [...locals, ...skills].sort((a, b) => {
    if (needle) {
      const aExact = a.token.startsWith(needle) ? 0 : 1;
      const bExact = b.token.startsWith(needle) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
    }
    return a.kind === b.kind ? 0 : a.kind === "local" ? -1 : 1;
  });
}

function renderCommandMenu() {
  els.commandList.replaceChildren();

  if (!state.commandItems.length) {
    const empty = document.createElement("div");
    empty.className = "command-empty";
    empty.textContent = "没有匹配的指令。";
    els.commandList.append(empty);
    state.commandIndex = 0;
    return;
  }

  state.commandItems.forEach((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `command-item${index === state.commandIndex ? " is-selected" : ""}`;
    button.dataset.commandIndex = String(index);
    button.setAttribute("role", "option");
    button.setAttribute(
      "aria-selected",
      index === state.commandIndex ? "true" : "false"
    );

    const icon = document.createElement("span");
    icon.className = "command-icon";
    icon.append(createIcon(item.icon || "spark", "icon"));

    const copy = document.createElement("span");
    copy.className = "command-copy";
    const name = document.createElement("span");
    name.className = "command-name";
    const token = document.createElement("span");
    token.className = "command-token";
    token.textContent = `/${item.token}`;
    const label = document.createElement("span");
    label.textContent = item.label;
    name.append(token, label);
    const desc = document.createElement("span");
    desc.className = "command-desc";
    desc.textContent = item.desc;
    copy.append(name, desc);

    const kind = document.createElement("span");
    kind.className = "command-kind";
    kind.textContent = item.kind === "local" ? "指令" : "技能";

    button.append(icon, copy, kind);
    els.commandList.append(button);
  });

  const selected = els.commandList.querySelector(".is-selected");
  selected?.scrollIntoView({ block: "nearest" });
}

function updateCommandMenu() {
  const value = els.input.value;
  const match = /^\/([a-z0-9_-]*)$/i.exec(value);
  if (!match) {
    hideCommandMenu();
    return;
  }

  state.commandItems = getCommandItems(match[1]);
  state.commandIndex = 0;
  state.commandMenuOpen = true;
  els.commandMenu.hidden = false;
  renderCommandMenu();
}

function hideCommandMenu() {
  state.commandMenuOpen = false;
  state.commandItems = [];
  state.commandIndex = 0;
  els.commandMenu.hidden = true;
}

function moveCommandSelection(delta) {
  if (!state.commandItems.length) return;
  state.commandIndex =
    (state.commandIndex + delta + state.commandItems.length) %
    state.commandItems.length;
  renderCommandMenu();
}

function executeLocalAction(action) {
  switch (action) {
    case "memory":
      openMemory();
      return;
    case "new": {
      if (state.running) {
        toast("当前任务仍在执行，请先停止。");
        return;
      }
      startNewChat();
      return;
    }
    case "file":
      els.fileInput.click();
      return;
    case "skills":
      openSkillsDialog();
      return;
    case "research":
    case "templates":
    case "workflows":
      openWorkbench(action);
      return;
    case "settings":
      openSettings();
      return;
    case "stop":
      if (state.running) stopAgent();
      else toast("当前没有正在执行的任务。");
      return;
    default:
      return;
  }
}

function selectCommand(index) {
  const item = state.commandItems[index];
  if (!item) {
    hideCommandMenu();
    return;
  }

  hideCommandMenu();
  if (item.kind === "local") {
    els.input.value = "";
    autoResizeInput();
    updateSendState();
    executeLocalAction(item.action);
    return;
  }

  els.input.value = `/${item.token} `;
  autoResizeInput();
  updateSendState();
  els.input.focus({ preventScroll: true });
}

function parseSlashInput(raw) {
  const match = /^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i.exec(raw);
  if (!match) return { type: "invalid" };

  const token = match[1].toLowerCase();
  const args = String(match[2] || "").trim();

  const command = localCommand(token);
  if (command) {
    return { type: "local", command, args };
  }

  const skill = resolveSkillCommand(token);
  if (skill) {
    return { type: "skill", skill, token, args };
  }

  return { type: "unknown", token };
}

function approvalKey(round, callId) {
  return `${round || 0}:${callId || ""}`;
}

function findToolEvent(round, callId) {
  const eventId = state.toolKeyToEventId.get(approvalKey(round, callId));
  return eventId ? state.events.find((event) => event.id === eventId) : null;
}

/**
 * Agent guard. It runs before each tool, enforces site rules and asks the user
 * when the configured policy requires it. The actual click/type is kept in the
 * content script and only runs after this resolves with allowed=true.
 */
async function requestToolApproval({ callId, name, args, round, signal }) {
  if (state.stopping) {
    return {
      allowed: false,
      cancelled: true,
      reason: "任务正在停止，操作未执行。"
    };
  }

  const context = await tools.getPageContext().catch(() => null);
  if (!context && (PAGE_TOOLS.has(name) || MUTATING_TOOLS.has(name))) {
    return { allowed: false, blocked: true, reason: "无法确认当前标签页，任务已停止。" };
  }

  if (state.stopping) {
    return {
      allowed: false,
      cancelled: true,
      reason: "任务正在停止，操作未执行。"
    };
  }

  const currentSite = siteFromUrl(context?.url || "");
  const mode = normalizeApprovalMode(state.settings.approvalMode);
  const siteRules = await loadSiteRules();
  const currentRule = getSiteRule(siteRules, context?.url || currentSite);
  let targetSite = targetSiteFromTool(name, args);
  const targetRule = targetSite ? getSiteRule(siteRules, targetSite) : "allow";
  const mutating = MUTATING_TOOLS.has(name);
  const pageBound = PAGE_TOOLS.has(name);

  const blockPossible =
    (pageBound && currentSite && currentRule === "block") ||
    (targetSite && targetRule === "block");
  // Another side panel may have changed the screenshot mode since this
  // window opened. Use the saved choice for this observation only.
  const targeted = ["click_element", "type_text", "select_option", "press_key"].includes(name);
  const visionConfig = !blockPossible && (targeted || name === "inspect_control")
    ? await loadSettings() : null;
  const inspection = name === "inspect_control" && visionConfig?.visionAssist;
  if (!blockPossible && !mutating && !inspection) {
    return { allowed: true };
  }

  let preview = null;
  const needsTarget = inspection || targeted;
  if (needsTarget && !blockPossible) {
    preview = await tools.previewAction(name, args);
    targetSite = targetSiteFromTool(name, args, preview);
    if (["STALE_ELEMENT","ELEMENT_NOT_VISIBLE"].includes(preview?.code)) {
      return { allowed:true, observation:{
        ok:false, summary:"控件已失效 · 未执行操作",
        modelText:"页面重绘或控件已失效，原操作未执行。请 read_page 获取新编号，按最新控件信息重新判断。禁止猜编号或照截图坐标点击。",
        detail:{code:preview.code, actionExecuted:false}
      }};
    }
    if (name === "type_text" && preview?.target?.month_part?.kind === "endpoint" &&
        preview.tabId === context?.tabId && preview.page?.url === context?.url) {
      return { allowed:true, observation:{
        ok:false, summary:"双栏月份选择器 · 未直接写入",
        modelText:"原操作未执行。双栏月份输入可能写错端点。请 read_page 核对完整年月，逐次点击月份格，每次重读。确认前检查两个端点。",
        detail:{code:"MONTH_RANGE", actionExecuted:false}
      }};
    }
    if (inspection && !preview?.approvalId) return { allowed: true };
    if (!preview?.approvalId || preview.tabId !== context?.tabId || preview.page?.url !== context?.url) {
      return { allowed: false, blocked: true, reason: "无法复核当前控件，请刷新页面信息后重试。" };
    }
  }

  if (state.stopping) {
    return {
      allowed: false,
      cancelled: true,
      reason: "任务正在停止，操作未执行。"
    };
  }

  const assessment = assessToolGate({
    tool: name,
    args,
    site: currentSite,
    pageUrl: context?.url || "",
    preview,
    siteRules,
    approvalMode: mode
  });

  if (assessment.blocked) {
    return {
      allowed: false,
      blocked: true,
      level: "block",
      reason: assessment.reason
    };
  }

  if (preview && (name !== "press_key" || /^(Enter|Space|Spacebar)$/.test(String(args.key || "").trim()))) {
    const visual = await visualInspector.inspect({
      context, preview, settings:visionConfig, signal, requested:inspection && args.visual === true,
      onStatus:text => showActivity(text, "第 " + round + " 步")
    });
    if (visual?.stop) return { allowed:false, cancelled:true, reason:"已停止控件辨别和当前任务。" };
    if (visual && (!visual.cached || inspection || visual.contextOnly)) {
      const id = preview.visualId;
      const source = visual.manual ? "手动标注" : visual.scope === "viewport" ? "网页全屏重试" :
        visual.scope === "picker" ? "月份弹层重试" : visual.automatic ? "自动截图辨别" : "截图辨别";
      const failure = visual.code?.startsWith("MODEL_") ? "已截图，辨别失败" :
        visual.unavailable ? "未能截图" : "已跳过截图";
      const status = failure + (visual.reason ? " · " + visual.reason : "");
      const result = visual.unavailable
        ? status + "。请重新读取页面，不要盲点。"
        : visual.skip ? status + "。请依据页面信息判断，不确定时询问用户。"
        : source + "（仅观察，可能有误）" + JSON.stringify(visual.label) +
          (visual.layout ? "\n页面读取的年份布局为" + visual.layout + "。请按完整年月重新 read_page 核实。" : "") +
          (visual.clipped ? "\n日期弹层有部分在可见区域外，截图不能证明画面外的状态。" : "") +
          (visual.contextOnly ? "\n原控件被遮挡，仅识别前景，不能据此操作被遮挡的控件。请重新 read_page。" : "");
      return { allowed:true, observation:{
        ok: !visual.unavailable,
        summary: id + " · " + (visual.unavailable || visual.skip ? status :
          source + " · " + truncate(visual.label, 80)) + (inspection ? "" : " · 未执行操作"),
        modelText: (inspection ? "" : "原操作未执行。先结合以下观察重新判断。\n") +
          (visual.unavailable ? "" : formatControlCard(preview.target) + "\n") + result,
        detail:{ element_id:id, visual:result, code:visual.code, scope:visual.scope, actionExecuted:false }
      }};
    }
  }

  const binding = { tabId: context?.tabId, url: context?.url, approvalId: preview?.approvalId };
  if (!assessment.required) {
    if (assessment.fullAccess) {
      const latestRules = await loadSiteRules();
      if (getSiteRule(latestRules, context.url) !== "full") {
        return { allowed: false, blocked: true, reason: "完全访问权限已发生变化，操作已停止。" };
      }
      binding.confirmed = true;
    }
    return { allowed: true, binding };
  }

  const event = findToolEvent(round, callId);
  if (!event) {
    return {
      allowed: false,
      reason: "需要确认的操作无法显示确认卡片，已安全阻止。"
    };
  }

  const key = approvalKey(round, callId);
  const approval = {
    ...assessment,
    detail: [currentSite, targetSite || argumentSummary(name, args),
      name === "type_text" && args.submit ? "输入后提交" : ""].filter(Boolean).join(" · "),
    key,
    callId,
    round
  };

  event.status = "waiting";
  event.approval = approval;
  event.summary = assessment.targetName
    ? `目标：「${assessment.targetName}」`
    : assessment.level === "site"
      ? "此网站的操作需要确认"
      : "执行前需要你的确认";
  applyToolState(eventNodes.get(event.id), event);

  els.activity.classList.add("is-waiting");
  showActivity("等待你的确认…", `第 ${state.currentRound} 步`);

  const decision = await new Promise((resolve) => {
    state.pendingApprovals.set(key, {
      resolve,
      eventId: event.id,
      callId,
      round,
      assessment
    });
  });

  els.activity.classList.remove("is-waiting");
  if (state.running) {
    showActivity("继续执行…", `第 ${state.currentRound} 步`);
  }
  if (!decision.allowed) return decision;
  const rules = await loadSiteRules();
  const latest = await tools.getPageContext().catch(() => null);
  if (state.stopping || latest?.tabId !== binding.tabId || latest?.url !== binding.url ||
      getSiteRule(rules, currentSite) === "block" ||
      (targetSite && getSiteRule(rules, targetSite) === "block")) {
    return { allowed: false, blocked: true, reason: "确认期间页面或权限已变化，本次操作已取消。" };
  }
  return { ...decision, binding: { ...binding, confirmed: true } };
}

async function handleApprovalDecision(key, choice) {
  const pending = state.pendingApprovals.get(key);
  if (!pending) return;

  state.pendingApprovals.delete(key);

  let allowed = choice !== "deny";
  let reason = "";

  if (choice === "allow-site" && pending.assessment.allowSite && pending.assessment.site) {
    try {
      const latest = await loadSiteRules();
      if (getSiteRule(latest, pending.assessment.site) === "ask") {
        state.siteRules = await saveSiteRules(setSiteRule(latest, pending.assessment.site, "allow"));
        updateSitePolicyIndicator();
      }
    } catch {
      toast("未能保存网站权限，本次仅允许一次。");
    }
  }

  if (!allowed) {
    reason = "你拒绝了此操作。";
  }

  const event = state.events.find((item) => item.id === pending.eventId);
  if (event) {
    event.status = allowed ? "running" : "denied";
    event.summary = allowed ? "已获批准，执行中…" : "你拒绝了此操作";
    if (event.approval) {
      event.approval = { ...event.approval, decision: choice };
    }
    applyToolState(eventNodes.get(event.id), event);
  }

  els.activity.classList.remove("is-waiting");
  if (state.running) {
    showActivity(
      allowed ? "正在复核操作目标…" : "已拒绝，正在停止…",
      `第 ${state.currentRound} 步`
    );
  }

  pending.resolve({ allowed, reason, rememberSite: choice === "allow-site" });
}

function cancelPendingApprovals(reason = "任务已停止，未执行。") {
  if (!state.pendingApprovals.size) return;

  for (const [key, pending] of [...state.pendingApprovals.entries()]) {
    state.pendingApprovals.delete(key);
    const event = state.events.find((item) => item.id === pending.eventId);
    if (event) {
      event.status = "cancelled";
      event.summary = reason;
      if (event.approval) {
        event.approval = { ...event.approval, decision: "cancelled" };
      }
      applyToolState(eventNodes.get(event.id), event);
    }
    pending.resolve({ allowed: false, cancelled: true, reason });
  }

  els.activity.classList.remove("is-waiting");
}

/* ------------------------------------------------------------------ */
/* Agent events                                                       */
/* ------------------------------------------------------------------ */

function ensureAssistantEvent(round) {
  if (state.currentAssistantEventId) {
    const existing = state.events.find(
      (event) => event.id === state.currentAssistantEventId
    );
    if (existing) return existing;
  }

  const event = addEvent({
    type: "assistant",
    text: "",
    streaming: true,
    round,
    model: state.settings.model
  });
  state.currentAssistantEventId = event.id;
  return event;
}

function finalizeStreamingAssistant() {
  if (!state.currentAssistantEventId) return;
  const event = state.events.find(
    (item) => item.id === state.currentAssistantEventId
  );
  if (event?.streaming) {
    event.streaming = false;
    renderAssistantBody(event);
  }
}

function handleAgentEvent(type, payload = {}) {
  switch (type) {
    case "round-start": {
      state.currentRound = payload.round || state.currentRound;
      state.currentAssistantEventId = null;
      showActivity("准备中…", `第 ${state.currentRound} 步`);
      break;
    }

    case "status": {
      if (state.running) {
        showActivity(payload.text || "处理中…", `第 ${state.currentRound} 步`);
      }
      break;
    }

    case "assistant-delta": {
      const event = ensureAssistantEvent(payload.round || state.currentRound);
      event.text = payload.text || "";
      event.streaming = true;
      scheduleAssistantRender(event.id);
      if (state.running) {
        showActivity("模型正在回复…", `第 ${state.currentRound} 步`);
      }
      break;
    }

    case "assistant-done": {
      const event = state.currentAssistantEventId || payload.text?.trim()
        ? ensureAssistantEvent(payload.round || state.currentRound)
        : null;
      if (event) {
        event.text = payload.text || event.text || "";
        event.streaming = false;
        if (state.assistantFrame) {
          cancelAnimationFrame(state.assistantFrame);
          state.assistantFrame = null;
        }
        renderAssistantBody(event);
        if (!event.text.trim() && !payload.hasTools) {
          const node = eventNodes.get(event.id);
          node?.remove();
          eventNodes.delete(event.id);
          state.events = state.events.filter((item) => item.id !== event.id);
        }
      }
      if (state.running && payload.hasTools) {
        showActivity("正在执行操作…", `第 ${state.currentRound} 步`);
      }
      scheduleSave();
      break;
    }

    case "tool-start": {
      const key = `${payload.round || 0}:${payload.callId || uid("call")}`;
      const displayArgs = sanitizeArgsForDisplay(payload.name, payload.args);
      const event = addEvent({
        type: "tool",
        callId: payload.callId,
        round: payload.round || state.currentRound,
        name: payload.name,
        args: displayArgs,
        status: "running",
        summary: argumentSummary(payload.name, payload.args),
        startedAt: performance.now()
      });
      state.toolKeyToEventId.set(key, event.id);
      showActivity(`${toolLabel(payload.name)}…`, `第 ${state.currentRound} 步`);
      break;
    }

    case "tool-end": {
      const key = `${payload.round || 0}:${payload.callId || ""}`;
      let eventId = state.toolKeyToEventId.get(key);
      let event = state.events.find((item) => item.id === eventId);

      if (!event) {
        event = addEvent({
          type: "tool",
          callId: payload.callId,
          round: payload.round || state.currentRound,
          name: payload.name,
          args: sanitizeArgsForDisplay(payload.name, payload.args || {}),
          status: "cancelled",
          summary: "已停止，未执行"
        });
        eventId = event.id;
        state.toolKeyToEventId.set(key, eventId);
      }

      const result = payload.result || {};
      const verificationFailed =
        payload.name === "check_task" && result.detail?.passed === false;
      const status = result.cancelled
        ? "cancelled"
        : result.denied || result.blocked
          ? "denied"
          : verificationFailed || result.ok === false
            ? "error"
            : "ok";
      const startedAt = event.startedAt || performance.now();
      const durationMs = performance.now() - startedAt;

      updateEvent(event.id, {
        status,
        summary: result.summary || (status === "ok" ? "完成" : "执行失败"),
        detail: result.detail || {},
        rawPreview:
          typeof result.modelText === "string"
            ? result.modelText.slice(0, 2200)
            : "",
        durationMs
      });
      applyToolState(eventNodes.get(event.id), event);

      if (result.ok) {
        if (payload.name === "read_page" && result.detail?.pageProfile) {
          updatePageInsight(result.detail);
        }
        if (payload.name === "load_skill" && result.detail?.skillId) {
          activateSkill(result.detail);
        }
      }

      state.toolKeyToEventId.delete(key);
      if (state.running) {
        showActivity(status === "error" ? "操作失败，继续分析…" : "继续分析…", `第 ${state.currentRound} 步`);
      }
      scheduleSave();
      break;
    }

    case "notice": {
      addEvent({
        type: "notice",
        text: payload.text || "",
        icon: payload.text?.includes("已停止") ? false : true
      });
      scheduleSave();
      break;
    }

    case "workflows-updated": {
      if (Array.isArray(payload.workflows)) {
        state.workflows = payload.workflows;
        tools.setWorkflows(state.workflows);
        if (els.skillsDialog.open) renderWorkflowList();
      }
      break;
    }

    case "error": {
      addEvent({
        type: "error",
        title: payload.status === 401 || payload.status === 403
          ? "模型认证失败"
          : "请求失败",
        text: payload.message || "模型请求失败。",
        detail: truncate(payload.detail || "", 500),
        showSettings: true
      });
      scheduleSave();
      break;
    }

    case "done": {
      finalizeStreamingAssistant();
      setRunning(false);
      state.stopping = false;
      state.pendingApprovals.clear();
      state.currentAssistantEventId = null;
      state.currentRound = 0;
      updateSendState();
      scheduleSave(true);
      if (!els.settingsDialog.open) {
        els.input.focus({ preventScroll: true });
      }
      break;
    }

    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Send / stop / new chat                                             */
/* ------------------------------------------------------------------ */

async function sendMessage() {
  if (state.running) return;

  const rawText = els.input.value.trim();
  const attachments = [...state.attachments];
  if (!rawText && !attachments.length) return;

  let skill = null;
  let skillToken = "";
  let displayText = rawText;

  if (rawText.startsWith("/")) {
    const parsed = parseSlashInput(rawText);

    if (parsed.type === "local") {
      hideCommandMenu();
      els.input.value = "";
      autoResizeInput();
      updateSendState();
      executeLocalAction(parsed.command.action);
      return;
    }

    if (parsed.type === "invalid") {
      toast("指令格式不正确。输入 / 查看可用指令。");
      return;
    }

    if (parsed.type === "unknown") {
      toast(`未知指令 /${parsed.token}。输入 / 查看可用指令。`);
      return;
    }

    skill = parsed.skill;
    skillToken = parsed.token;
    displayText =
      parsed.args || `请使用「${skill.name}」技能处理当前页面。`;
  }

  if (!isConfigured(state.settings)) {
    toast("先在设置中连接一个大模型。");
    openSettings();
    return;
  }

  if (
    attachments.some((attachment) => attachment.kind === "image") &&
    !state.settings.sendImages
  ) {
    toast("图片附件需要在设置 → 高级设置中启用「发送图片附件」。");
    openSettings();
    return;
  }

  if (!displayText && attachments.length) {
    displayText = "请查看我附加的文件。";
  }

  const userContent = buildUserContent(
    displayText,
    attachments,
    skill,
    skillToken
  );
  const metadata = attachmentMetadata();

  hideCommandMenu();
  els.input.value = "";
  clearAttachments();
  autoResizeInput();
  updateSendState();
  setWelcomeVisible(false);

  const userEvent = { type: "user", text: displayText };
  if (metadata.length) userEvent.attachments = metadata;
  if (skill) {
    userEvent.skill = { id: skill.id, name: skill.name, icon: skill.icon };
  }

  addEvent(userEvent, { scroll: true });
  setRunning(true);
  visualInspector.reset();
  agent.setSettings(state.settings);
  state.currentRound = 1;
  state.stopping = false;
  showActivity("正在连接模型…", "第 1 步");

  try {
    await agent.send(displayText, { content: userContent });
  } catch (error) {
    console.error("[PagePilot] Send failed:", error);
    handleAgentEvent("error", {
      message: error?.message || String(error),
      status: error?.status || 0,
      detail: error?.detail || String(error?.stack || "")
    });
    handleAgentEvent("done", { reason: "error" });
  }
}

function stopAgent() {
  if (!state.running) return;
  state.stopping = true;
  cancelPendingApprovals("任务已停止，操作未执行。");
  showActivity("正在停止…", `第 ${state.currentRound} 步`);
  agent.stop();
}

function startNewChat() {
  if (state.running) {
    toast("当前任务仍在执行，请先停止。");
    return;
  }

  if (
    (state.events.length > 0 || agent.memoryNote) &&
    !window.confirm("开始新对话？当前对话会从本机清除。")
  ) {
    return;
  }

  agent.setMessages([]);
  agent.memoryNote = "";
  updateMemoryLabel();
  tools.resetEpisode();
  state.events = [];
  state.currentAssistantEventId = null;
  state.currentRound = 0;
  state.toolKeyToEventId.clear();
  state.pendingApprovals.clear();
  state.insight = null;
  renderPageInsight();
  eventNodes.clear();
  els.messages.replaceChildren();
  setWelcomeVisible(true);
  if (els.thread.scrollTop) els.thread.scrollTop = 0;
  syncScrollButton();
  clearChat().catch(() => {});
  els.input.value = "";
  clearAttachments();
  hideCommandMenu();
  autoResizeInput();
  updateSendState();
  els.input.focus({ preventScroll: true });
  toast("已开始新对话。");
}

/* ------------------------------------------------------------------ */
/* Page context                                                       */
/* ------------------------------------------------------------------ */

function updateSitePolicyIndicator(context = state.pageContext) {
  const site = siteFromUrl(context?.url || "");
  state.currentSite = site;
  const accessible = context?.accessible !== false;
  const rule = getSiteRule(state.siteRules, context?.url || site);

  els.btnSitePolicy.classList.remove("is-ask", "is-block", "is-full");
  els.btnSitePolicy.setAttribute("aria-label", "网站权限 · " + SITE_POLICIES[rule].label);
  if (!site || !accessible) {
    els.btnSitePolicy.disabled = true;
    els.btnSitePolicy.title = site
      ? "此页面不支持网站权限设置"
      : "网站权限不可用";
    return;
  }

  els.btnSitePolicy.disabled = false;
  els.btnSitePolicy.title = `网站权限：${SITE_POLICIES[rule].label} · ${site}`;
  if (rule === "ask") els.btnSitePolicy.classList.add("is-ask");
  if (rule === "full") els.btnSitePolicy.classList.add("is-full");
  if (rule === "block") els.btnSitePolicy.classList.add("is-block");
}

function renderPageContext(context) {
  state.pageContext = context;
  if (state.insight?.url && context.url && state.insight.url !== context.url) {
    clearPageInsight();
  }
  const accessible = context.accessible !== false;
  els.pageCard.classList.toggle("is-restricted", !accessible);

  els.pageTitle.textContent =
    context.title || (accessible ? "无标题页面" : "此页面不可读取");
  els.pageUrl.textContent = formatUrl(context.url);
  els.pageUrl.title = context.url || "";
  els.pageCard.title = context.note || context.url || "";
  updateSitePolicyIndicator(context);

  const favicon = context.favIconUrl;
  els.pageAvatar.replaceChildren();
  if (favicon && /^(https?:|data:image\/)/i.test(favicon)) {
    const img = document.createElement("img");
    img.src = favicon;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => {
      els.pageAvatar.replaceChildren(createPageInitial(context));
    });
    els.pageAvatar.append(img);
  } else {
    els.pageAvatar.append(createPageInitial(context));
  }
}

function createPageInitial(context) {
  const source =
    (hostnameOf(context.url) || context.title || "?").replace(/^www\./, "");
  const char = Array.from(source.trim())[0] || "?";
  const span = document.createElement("span");
  span.textContent = char.toUpperCase();
  return span;
}

async function refreshPageContext({ spin = false, toastOnFinish = false } = {}) {
  if (spin) els.btnRefreshPage.classList.add("is-loading");
  try {
    const context = await tools.getPageContext();
    renderPageContext(context);
    if (toastOnFinish) toast("页面信息已更新。");
  } catch (error) {
    renderPageContext({
      title: "没有可读取的页面",
      url: "",
      accessible: false,
      note: error?.message || "无法读取当前页面"
    });
    if (toastOnFinish) toast(error?.message || "无法读取当前页面。");
  } finally {
    if (spin) {
      setTimeout(() => els.btnRefreshPage.classList.remove("is-loading"), 220);
    }
  }
}

function schedulePageRefresh() {
  clearTimeout(state.refreshTimer);
  state.refreshTimer = setTimeout(() => refreshPageContext(), 240);
}

/* ------------------------------------------------------------------ */
/* Site permissions                                                    */
/* ------------------------------------------------------------------ */

function renderSiteRulesList() {
  els.siteRulesList.replaceChildren();
  const entries = Object.entries(state.draftSiteRules).sort(([a], [b]) =>
    a.localeCompare(b)
  );

  if (!entries.length) {
    const hint = document.createElement("p");
    hint.className = "empty-hint";
    hint.textContent = "还没有单独设置过网站。";
    els.siteRulesList.append(hint);
    return;
  }

  for (const [site, rule] of entries) {
    const row = document.createElement("div");
    row.className = "site-rule-row";

    const domain = document.createElement("span");
    domain.className = "site-rule-domain";
    domain.textContent = site;
    domain.title = site;

    const badge = document.createElement("span");
    badge.className = "site-rule-badge is-" + rule;
    badge.textContent = SITE_POLICIES[rule]?.label || rule;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "site-rule-remove";
    remove.dataset.siteRemove = site;
    remove.title = `移除 ${site} 的权限设置`;
    remove.setAttribute("aria-label", `移除 ${site} 的权限设置`);
    remove.append(createIcon("close", "icon"));

    row.append(domain, badge, remove);
    els.siteRulesList.append(row);
  }
}

async function openSitePolicy() {
  const context = await tools.getPageContext().catch(() => null);
  const site = siteFromUrl(context?.url || "");
  if (!site || context?.accessible === false) {
    toast("当前页面不支持网站权限设置，请切换到普通网页。");
    return;
  }

  state.siteDialogSite = site;
  state.siteDialogOrigin = originFromUrl(context.url);
  state.siteRules = await loadSiteRules();
  state.initialSiteRules = { ...state.siteRules };
  state.draftSiteRules = { ...state.siteRules };
  $("#fullOrigin").textContent = state.siteDialogOrigin;
  $("#sitePolicyError").hidden = true;
  els.sitePolicyDomain.textContent = site;
  els.sitePolicyUrl.textContent = formatUrl(context.url);

  const currentRule = getSiteRule(state.draftSiteRules, state.siteDialogOrigin);
  const input = els.sitePolicyOptions.querySelector(
    `input[name="sitePolicy"][value="${currentRule}"]`
  );
  if (input) input.checked = true;
  renderSiteRulesList();

  if (!els.sitePolicyDialog.open) els.sitePolicyDialog.showModal();
}

function closeSitePolicy() {
  if (els.sitePolicyDialog.open) els.sitePolicyDialog.close();
}

async function saveSitePolicy(event) {
  event?.preventDefault();
  if (!state.siteDialogSite) return;

  const selected = els.sitePolicyOptions.querySelector(
    'input[name="sitePolicy"]:checked'
  );
  const rule = selected?.value || "allow";

  try {
    const context = await tools.getPageContext();
    if (originFromUrl(context.url) !== state.siteDialogOrigin || !context.accessible) {
      throw new Error("当前页面已改变，请关闭后重新打开网站权限。");
    }
    const latest = await loadSiteRules();
    const keys = new Set([...Object.keys(latest), ...Object.keys(state.initialSiteRules)]);
    if ([...keys].some(key => latest[key] !== state.initialSiteRules[key])) {
      throw new Error("其他窗口已更新权限，请关闭后重新打开。");
    }
    if (rule === "full" && getSiteRule(latest, state.siteDialogOrigin) !== "full") {
      const replaced = latest[state.siteDialogSite]
        ? "这会移除 " + state.siteDialogSite + " 原有的域名规则。\n" : "";
      if (!window.confirm(replaced + "对 " + state.siteDialogOrigin +
          " 开启完全访问？\n此来源的提交、发送、删除和支付等操作都将跳过插件确认。")) return;
    }
    const saved = await saveSiteRules(
      setSiteRule(state.draftSiteRules, state.siteDialogOrigin, rule)
    );
    state.siteRules = saved;
    updateSitePolicyIndicator();
    closeSitePolicy();
    toast(`已更新 ${state.siteDialogSite} 的网站权限。`);
  } catch (error) {
    $("#sitePolicyError").textContent = error?.message || "保存网站权限失败。";
    $("#sitePolicyError").hidden = false;
  }
}

/* ------------------------------------------------------------------ */
/* Page insight + skill library                                       */
/* ------------------------------------------------------------------ */

const SKILL_ICON_IDS = new Set([
  "file",
  "cart",
  "search",
  "book",
  "lock",
  "sliders",
  "mail",
  "table",
  "send",
  "spark",
  "list",
  "globe",
  "eye",
  "keyboard",
  "cursor",
  "clock",
  "terminal"
]);

function skillIconName(skill) {
  return SKILL_ICON_IDS.has(skill.icon) ? skill.icon : "spark";
}

function renderPageInsight() {
  const insight = state.insight;
  if (!insight) {
    els.pageInsight.hidden = true;
    return;
  }

  const active = insight.activeSkill;
  if (!insight.profile && !active) {
    els.pageInsight.hidden = true;
    return;
  }

  els.pageInsight.hidden = false;
  els.insightDesc.classList.toggle("is-active", Boolean(active));

  if (active) {
    const type = insight.profile
      ? `${insight.profile.label} · ${Math.round(insight.profile.confidence * 100)}%`
      : "技能已加载";
    els.insightType.textContent = type;
    els.insightDesc.textContent = `当前技能：「${active.name}」 · 按流程执行`;
    return;
  }

  const profile = insight.profile;
  const top = insight.recommendations?.[0];
  const workflow = insight.workflowMatches?.[0];
  els.insightType.textContent = `${profile.label} · ${Math.round(
    profile.confidence * 100
  )}% 匹配`;
  els.insightDesc.textContent = top
    ? `建议技能：「${top.name}」 · ${Math.round(top.score * 100)}%${
        workflow ? ` · 工作流「${workflow.name}」可复用` : ""
      }`
    : workflow
      ? `工作流记忆：「${workflow.name}」可复用 · 打开技能库查看`
      : "暂无匹配技能 · 可打开技能库";
}

function updatePageInsight(detail) {
  if (!detail?.pageProfile) return;
  const url = detail.url || state.pageContext?.url || "";
  const previous = state.insight;
  state.insight = {
    url,
    profile: detail.pageProfile,
    recommendations: Array.isArray(detail.recommendations)
      ? detail.recommendations
      : [],
    workflowMatches: Array.isArray(detail.workflowMatches)
      ? detail.workflowMatches
      : [],
    activeSkill:
      previous?.url === url && previous.activeSkill
        ? previous.activeSkill
        : null
  };
  renderPageInsight();
}

function activateSkill(detail) {
  if (!detail?.skillId) return;
  const skill = state.skills.find((item) => item.id === detail.skillId);
  if (!skill) return;

  const activeSkill = {
    id: skill.id,
    name: skill.name,
    icon: skill.icon
  };

  if (state.insight) {
    state.insight.activeSkill = activeSkill;
  } else {
    state.insight = {
      url: state.pageContext?.url || "",
      profile: null,
      recommendations: [],
      activeSkill
    };
  }
  renderPageInsight();
}

function clearPageInsight() {
  state.insight = null;
  renderPageInsight();
}

function openSkillsDialog(focusWorkflows = false) {
  renderSkillsList();
  renderWorkflowList();
  if (!els.skillsDialog.open) els.skillsDialog.showModal();
  const scroller = els.workflowList.closest(".dialog-scroll");
  scroller.scrollTop = 0;
  if (focusWorkflows === true) {
    els.workflowList.closest(".workflow-section").scrollIntoView({ block: "start" });
  }
}

function closeSkillsDialog() {
  if (els.skillsDialog.open) els.skillsDialog.close();
}

function renderSkillsList() {
  els.skillsList.replaceChildren();
  els.skillsCount.textContent = `${state.skills.length} 个`;

  if (!state.skills.length) {
    const hint = document.createElement("p");
    hint.className = "empty-hint";
    hint.textContent = "技能库为空。";
    els.skillsList.append(hint);
    return;
  }

  for (const skill of state.skills) {
    const item = document.createElement("div");
    item.className = `skill-item${skill.source === "custom" ? " is-custom" : ""}`;

    const head = document.createElement("div");
    head.className = "skill-item-head";

    const icon = document.createElement("span");
    icon.className = "skill-item-icon";
    icon.append(createIcon(skillIconName(skill), "icon"));

    const copy = document.createElement("div");
    copy.className = "skill-item-copy";

    const title = document.createElement("div");
    title.className = "skill-item-title";
    const name = document.createElement("span");
    name.textContent = skill.name;
    const source = document.createElement("span");
    source.className = `skill-source${skill.source === "custom" ? " is-custom" : ""}`;
    source.textContent = skill.source === "custom" ? "自定义" : "内置";
    title.append(name, source);

    const summary = document.createElement("div");
    summary.className = "skill-item-summary";
    summary.textContent = skill.summary;

    copy.append(title, summary);

    const actions = document.createElement("div");
    actions.className = "skill-item-actions";
    if (skill.source === "custom") {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "skill-icon-btn";
      remove.dataset.skillDelete = skill.id;
      remove.title = `删除自定义技能 ${skill.name}`;
      remove.setAttribute("aria-label", `删除自定义技能 ${skill.name}`);
      remove.append(createIcon("close", "icon"));
      actions.append(remove);
    }

    head.append(icon, copy, actions);

    const types = document.createElement("div");
    types.className = "skill-types";
    for (const type of skill.pageTypes || []) {
      const badge = document.createElement("span");
      badge.className = "skill-type";
      badge.textContent = PAGE_TYPES[type]?.label || type;
      types.append(badge);
    }

    const details = document.createElement("details");
    details.className = "skill-details";
    const summaryToggle = document.createElement("summary");
    summaryToggle.textContent = "查看操作流程";
    const playbook = document.createElement("pre");
    playbook.className = "skill-playbook";
    playbook.textContent = skill.playbook;
    const guardrails = document.createElement("div");
    guardrails.className = "skill-playbook-guardrails";
    guardrails.textContent = skill.guardrails?.length
      ? `约束：${skill.guardrails.join(" / ")}`
      : "";
    details.append(summaryToggle, playbook);
    if (guardrails.textContent) details.append(guardrails);

    item.append(head, types, details);
    els.skillsList.append(item);
  }
}

function workflowComposer(workflow) {
  const form = document.createElement("form");
  form.className = "workflow-compose";
  const variables = workflow.slots.filter(slot => !slot.secret && slot.name !== "secret");
  workflow.steps.forEach((step, index) => {
    if (step.action === "select_option" && step.option_slot) {
      variables.push({
        name: "option_step_" + (index + 1),
        label: "第 " + (index + 1) + " 步选项 · " + (step.target.name || step.target.role)
      });
    }
  });
  for (const variable of variables) {
    const label = document.createElement("label");
    label.className = "field";
    const caption = document.createElement("span");
    caption.className = "field-label";
    caption.textContent = variable.label + " · " + variable.name;
    const input = document.createElement("input");
    input.name = variable.name;
    input.autocomplete = "off";
    input.maxLength = 400;
    input.required = true;
    input.pattern = ".*\\S.*";
    label.append(caption, input);
    form.append(label);
  }
  const hint = document.createElement("p");
  hint.className = "desk-hint";
  hint.setAttribute("role", "status");
  hint.textContent = "发送后变量将进入对话。请在网页上自行填写密码和验证码。";
  const use = document.createElement("button");
  use.type = "submit";
  use.className = "btn btn-primary";
  use.textContent = "填入任务草稿";
  form.append(hint, use);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const context = await tools.getPageContext().catch(() => null);
    if (!form.isConnected || !els.skillsDialog.open) return;
    if (!context?.accessible || siteFromUrl(context.url) !== workflow.host) {
      hint.textContent = "请先切换到 " + workflow.host + " 的页面。";
      return;
    }
    if (getSiteRule(await loadSiteRules(), workflow.host) === "block" || state.running) {
      hint.textContent = "当前站点已被阻止或有任务正在运行。";
      return;
    }
    if (!form.isConnected || !els.skillsDialog.open) return;
    form.reset();
    closeSkillsDialog();
    closeSettings();
    insertDraft([
      "在 " + workflow.host + " 使用 load_workflow 加载工作流 " + workflow.id +
        "（" + workflow.name + "）。站点不匹配时停止。",
      "本次变量仅作数据使用，按对应步骤填写 " + JSON.stringify(values),
      "先核对页面和控件。敏感字段交由我手动填写，提交前停下等我确认，按本次变量复核结果。"
    ].join("\n"));
  });
  return form;
}

function renderWorkflowList() {
  if (!els.workflowList) return;
  els.workflowList.replaceChildren();
  if (els.workflowCount) {
    els.workflowCount.textContent = `${state.workflows.length} 条`;
  }

  if (!state.workflows.length) {
    const hint = document.createElement("p");
    hint.className = "empty-hint";
    hint.textContent =
      "还没有工作流。完成一次带完成校验（define_task + check_task）的任务后，会自动学习一条可复用的流程。";
    els.workflowList.append(hint);
    return;
  }

  for (const workflow of state.workflows) {
    const item = document.createElement("div");
    item.className = "skill-item is-workflow";

    const head = document.createElement("div");
    head.className = "skill-item-head";

    const icon = document.createElement("span");
    icon.className = "skill-item-icon";
    icon.append(createIcon("spark", "icon"));

    const copy = document.createElement("div");
    copy.className = "skill-item-copy";

    const title = document.createElement("div");
    title.className = "skill-item-title";
    const name = document.createElement("span");
    name.textContent = workflow.name;
    const source = document.createElement("span");
    source.className = "skill-source is-workflow";
    source.textContent = "已验证";
    title.append(name, source);

    const summary = document.createElement("div");
    summary.className = "skill-item-summary";
    summary.textContent = `${workflow.host}${workflow.path_prefix} · ${
      workflow.steps.length
    } 步 · 成功 ${workflow.success_count} 次${
      workflow.use_count ? ` · 使用 ${workflow.use_count} 次` : ""
    }`;

    copy.append(title, summary);

    const actions = document.createElement("div");
    actions.className = "skill-item-actions";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "skill-icon-btn";
    remove.dataset.workflowDelete = workflow.id;
    remove.title = `删除工作流 ${workflow.name}`;
    remove.setAttribute("aria-label", `删除工作流 ${workflow.name}`);
    remove.append(createIcon("close", "icon"));
    actions.append(remove);

    head.append(icon, copy, actions);

    const details = document.createElement("details");
    details.className = "skill-details";
    const summaryToggle = document.createElement("summary");
    summaryToggle.textContent = "预览步骤并填写变量";
    const body = document.createElement("pre");
    body.className = "skill-playbook";
    body.textContent = formatWorkflowDetail(workflow);
    details.append(summaryToggle, body, workflowComposer(workflow));

    item.append(head, details);
    els.workflowList.append(item);
  }
}

async function deleteWorkflow(workflowId) {
  const workflow = state.workflows.find((item) => item.id === workflowId);
  if (!workflow) return;
  if (!window.confirm(`删除工作流「${workflow.name}」？`)) return;

  try {
    const next = state.workflows.filter((item) => item.id !== workflowId);
    state.workflows = await saveWorkflows(next);
    tools.setWorkflows(state.workflows);
    renderWorkflowList();
    toast(`已删除工作流「${workflow.name}」。`);
  } catch (error) {
    toast(`删除失败：${error?.message || error}`);
  }
}

async function handleSkillFileSelected() {
  const file = els.skillFileInput.files?.[0];
  if (!file) return;

  try {
    if (file.size > 500_000) throw new Error("文件超过 500KB。");
    const imported = parseSkillPack(await file.text());
    if (state.customSkills.length + imported.length > MAX_CUSTOM_SKILLS) {
      throw new Error(`自定义技能最多 ${MAX_CUSTOM_SKILLS} 个。`);
    }

    const nextCustom = [...state.customSkills, ...imported];
    const nextSkills = mergeSkills(BUILTIN_SKILLS, nextCustom);
    const saved = await saveCustomSkills(nextCustom);

    state.customSkills = saved;
    state.skills = nextSkills;
    tools.setSkills(state.skills);
    renderSkillsList();
    toast(`已导入 ${imported.length} 个技能。`);
  } catch (error) {
    toast(`导入失败：${error?.message || error}`);
  } finally {
    els.skillFileInput.value = "";
  }
}

function exportCustomSkills() {
  if (!state.customSkills.length) {
    toast("还没有自定义技能可导出。");
    return;
  }

  const blob = new Blob([createSkillPack(state.customSkills)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "pagepilot-skills.json";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("技能包已导出。");
}

async function deleteCustomSkill(skillId) {
  const skill = state.customSkills.find((item) => item.id === skillId);
  if (!skill) return;
  if (!window.confirm(`删除自定义技能「${skill.name}」？`)) return;

  try {
    const nextCustom = state.customSkills.filter((item) => item.id !== skillId);
    const saved = await saveCustomSkills(nextCustom);
    state.customSkills = saved;
    state.skills = mergeSkills(BUILTIN_SKILLS, saved);
    tools.setSkills(state.skills);
    if (state.insight?.activeSkill?.id === skillId) {
      state.insight.activeSkill = null;
      renderPageInsight();
    }
    renderSkillsList();
    toast(`已删除技能「${skill.name}」。`);
  } catch (error) {
    toast(`删除失败：${error?.message || error}`);
  }
}

/* ------------------------------------------------------------------ */
/* Settings                                                           */
/* ------------------------------------------------------------------ */

function updateSettingsUi() {
  const configured = isConfigured(state.settings);
  els.configNotice.hidden = configured;
  els.modelName.textContent = configured
    ? truncate(state.settings.model, 34)
    : "未配置模型";
  els.modelPill.title = configured
    ? modelLabel(state.settings)
    : "点击连接模型";
  els.modelDot.classList.toggle("is-ready", configured);
}

function renderProviderTabs(provider) {
  for (const button of els.providerTabs.querySelectorAll("[data-provider]")) {
    const active = button.dataset.provider === provider;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  }
}

function renderApprovalTabs(mode) {
  const normalized = normalizeApprovalMode(mode);
  state.draftApprovalMode = normalized;
  for (const button of els.approvalTabs.querySelectorAll("[data-approval-mode]")) {
    const active = button.dataset.approvalMode === normalized;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
  els.approvalHint.textContent = APPROVAL_MODES[normalized].description;
}

function updateProviderDetails(provider) {
  const info = PROVIDERS[provider] || PROVIDERS.custom;
  els.inputBaseUrl.placeholder =
    provider === "custom" ? "http://localhost:11434/v1" : info.baseUrl;
  els.inputModel.placeholder =
    provider === "custom" ? "填写模型名称" : info.model;

  if (info.keyUrl) {
    els.keyLink.href = info.keyUrl;
    els.keyLink.hidden = false;
  } else {
    els.keyLink.hidden = true;
  }
}

function updateMemoryLabel() {
  const mode = normalizeMemoryMode(state.settings.memoryMode);
  const label = memoryProfile(mode).label + (mode === "long" ? "" : "记忆");
  $("#memoryLabel").textContent = label;
  $("#btnMemory").title = "上下文记忆 · " + label + (agent.memoryNote ? " · 含置顶备注" : "");
  $("#btnMemory").classList.toggle("is-pinned", Boolean(agent.memoryNote));
}

function selectMemoryMode(mode) {
  const profile = memoryProfile(mode);
  for (const button of $("#memoryModes").children) {
    button.setAttribute("aria-pressed", String(button.dataset.memory === mode));
  }
  $("#memoryBudget").textContent = "请求约 " + profile.request / 10000 +
    " 万字符 · 本地历史约 " + profile.history / 10000 + " 万字符";
  $("#memoryGuide").textContent = {
    lite: "适合短问答或小窗口模型。按较小预算节选旧记录，保存后无法恢复被裁掉的内容。",
    smart: "优先保留最初目标、历史问答与最近操作。空间不足时先省略较早的网页快照。",
    long: "适合支持大上下文的模型。保留更多历史，长对话可能增加费用或超过模型限制。"
  }[mode];
  const history = messagesForStorage(agent.getMessages());
  const turns = history.filter(m => m.role === "user").length;
  $("#memoryStats").textContent = "当前历史 " + turns + " 轮，约 " +
    Math.max(0, JSON.stringify(history).length - 2).toLocaleString() + " 字符。字符数与模型 token 数不同。";
}

function updateNoteCount() {
  $("#memoryCount").textContent = $("#memoryNote").value.length + " / 2,000";
}

function openMemory() {
  if (state.running) return toast("请先停止或等待当前任务完成。");
  $("#memoryError").hidden = true;
  $("#memoryNote").value = agent.memoryNote;
  updateNoteCount();
  selectMemoryMode(normalizeMemoryMode(state.settings.memoryMode));
  $("#memoryDialog").showModal();
}

async function handleSaveMemory(event) {
  event.preventDefault();
  const mode = $("#memoryModes [aria-pressed=true]").dataset.memory;
  const note = $("#memoryNote").value.trim();
  const previous = agent.memoryNote;
  $("#saveMemory").disabled = true;
  try {
    state.settings.memoryMode = await saveMemoryMode(mode);
    agent.setSettings(state.settings);
    agent.memoryNote = note;
    await saveChatNow();
    agent.setMessages(agent.getMessages());
    updateMemoryLabel();
    $("#memoryDialog").close();
    toast("已保存记忆设置。");
  } catch (error) {
    agent.memoryNote = previous;
    updateMemoryLabel();
    $("#memoryError").textContent = "未能完整保存记忆设置。请检查浏览器存储空间后重试。";
    $("#memoryError").hidden = false;
  } finally {
    $("#saveMemory").disabled = false;
  }
}

function renderVisionTrigger(mode) {
  const active = $("#inputVisionAssist").checked;
  $("#visionTriggerPanel").hidden = !active;
  $("#visionTriggers").dataset.selected = mode;
  for (const item of $("#visionTriggers").children) {
    item.setAttribute("aria-pressed", String(item.dataset.trigger === mode));
  }
  $("#visionTriggerHint").textContent = {
    manual: "先询问是否截图。点击「截取并预览」后才会在本机截图，发送前再确认。",
    preview: "自动在本机截取控件附近画面。每次发送给视觉模型前由你确认。",
    auto: "仅对勾选网站自动发图，不弹截图确认。局部信息不足时可扩大到月份弹层。网页全屏重试需要单独勾选，可能包含更多隐私信息并增加费用。网页操作仍按权限确认。"
  }[mode];
  $("#visionAutoPanel").hidden = mode !== "auto";
}

function populateVisionSites(settings) {
  const list = $("#visionAutoSites");
  list.replaceChildren();
  const context = state.pageContext;
  const origin = context?.accessible ? originFromUrl(context.url) : "";
  const current = getSiteRule(state.siteRules, origin) === "block" ? "" : origin;
  const savedSites = settings.visionAutoSites || [];
  const sites = new Set([current, ...savedSites].filter(Boolean));
  for (const site of sites) {
    const row = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = site;
    checkbox.checked = savedSites.includes(site);
    const text = document.createElement("span");
    text.textContent = (site === current ? "当前网站 · " : "") + site;
    row.append(checkbox, text);
    list.append(row);
    const extra = document.createElement("label");
    extra.className = "vision-viewport";
    const wide = document.createElement("input");
    wide.type = "checkbox";
    wide.dataset.viewport = site;
    wide.checked = settings.visionViewportSites?.includes(site) || false;
    const update = () => {
      if (!checkbox.checked) wide.checked = false;
      wide.disabled = !checkbox.checked || (site !== current && !wide.checked);
    };
    checkbox.onchange = update;
    update();
    extra.append(wide, "局部辨别失败时，自动发送网页可见区全屏截图重试一次");
    list.append(extra);
  }
  $("#visionAutoHint").textContent = current ?
    "仅匹配相同协议、主机和端口。未勾选网站时不截图。取消勾选并保存即可撤销，完全访问不会自动授权发图。" :
    "请在允许访问的普通网页打开设置，添加该网站。已授权的网站可以在此取消勾选。";
  renderVisionTrigger(settings.visionTrigger || "preview");
}

async function confirmVisionSites(settings) {
  if (!settings.visionAssist || settings.visionTrigger !== "auto") {
    settings.visionAutoSites = [];
    settings.visionViewportSites = [];
    settings.visionAutoTarget = "";
    return true;
  }
  const sites = settings.visionAutoSites;
  const saved = await loadSettings();
  if (saved.visionAutoTarget !== state.settings.visionAutoTarget ||
      JSON.stringify(saved.visionViewportSites) !== JSON.stringify(state.settings.visionViewportSites) ||
      JSON.stringify(saved.visionAutoSites) !== JSON.stringify(state.settings.visionAutoSites)) {
    throw new Error("其他窗口已修改截图权限，请重新打开侧栏后再设置。");
  }
  if (!sites.length) {
    settings.visionAutoTarget = "";
    return true;
  }
  const wide = settings.visionViewportSites;
  const added = sites.filter(site => !saved.visionAutoSites.includes(site) ||
    (wide.includes(site) && !saved.visionViewportSites.includes(site)));
  if (added.length) {
    const context = await tools.getPageContext();
    const rules = await loadSiteRules();
    if (!context.accessible || added.length !== 1 || originFromUrl(context.url) !== added[0] ||
        getSiteRule(rules, context.url) === "block") {
      throw new Error("当前网站或访问权限有变化，请重新打开设置。");
    }
  }
  let target;
  try {
    target = visualSettings(settings);
    settings.visionAutoTarget = visionDestination(settings);
  } catch {
    throw new Error("自动辨别需要安全的视觉接口，请使用 HTTPS 或本机地址。");
  }
  if (!added.length && saved.visionAutoTarget === settings.visionAutoTarget &&
      saved.visionAssist && saved.visionTrigger === "auto") return true;
  return window.confirm("允许以下网站自动发送控件和日期弹层截图？\n" + sites.join("\n") +
    (wide.length ? "\n\n以下网站还可在局部辨别失败时发送整个网页可见区一次（不含桌面）。图片可能含简历、聊天等个人信息，遮盖无法保证完整。\n" + wide.join("\n") : "") +
    "\n\n接收方为 " + new URL(target.baseUrl).origin + " · " + target.model +
    "。遇到未知控件时将跳过截图预览，图片可能包含隐私信息，模型调用可能产生费用。识别文字会返回主模型。网页操作仍按原权限确认。");
}

function populateSettingsForm() {
  const settings = state.settings;
  state.draftProvider = settings.provider;
  renderProviderTabs(settings.provider);
  updateProviderDetails(settings.provider);
  renderApprovalTabs(settings.approvalMode);
  els.inputBaseUrl.value = settings.baseUrl || "";
  els.inputApiKey.value = settings.apiKey || "";
  els.inputModel.value = settings.model || "";
  els.inputMaxSteps.value = String(settings.maxSteps);
  els.inputTemperature.value = String(settings.temperature);
  els.inputSendImages.checked = Boolean(settings.sendImages);
  $("#inputVisionAssist").checked = settings.visionAssist !== false;
  populateVisionSites(settings);
  $("#inputVisionModel").value = settings.visionModel || "";
  $("#inputVisionBaseUrl").value = settings.visionBaseUrl || "";
  $("#inputVisionApiKey").value = settings.visionApiKey || "";
  if (els.inputLearnWorkflows) {
    els.inputLearnWorkflows.checked = settings.learnWorkflows !== false;
  }
  els.inputApiKey.type = "password";
  els.btnToggleKey.classList.remove("is-visible");
  els.testResult.hidden = true;
  els.testResult.className = "test-result";
  els.testResult.textContent = "";
}

function openSettings() {
  populateSettingsForm();
  if (!els.settingsDialog.open) els.settingsDialog.showModal();
  setTimeout(() => els.inputBaseUrl.focus({ preventScroll: true }), 80);
}

function closeSettings() {
  if (els.settingsDialog.open) els.settingsDialog.close();
}

function selectProvider(provider) {
  if (!Object.hasOwn(PROVIDERS, provider)) return;
  const previous = state.draftProvider;
  if (provider === previous) return;

  state.draftProvider = provider;
  renderProviderTabs(provider);
  updateProviderDetails(provider);

  const info = PROVIDERS[provider];
  if (provider !== "custom") {
    els.inputBaseUrl.value = info.baseUrl;
    els.inputModel.value = info.model;
  } else if (previous !== "custom") {
    els.inputBaseUrl.value = "";
    els.inputModel.value = "";
  }

  els.inputApiKey.value = "";
  els.inputApiKey.type = "password";
  els.btnToggleKey.classList.remove("is-visible");
  els.testResult.hidden = true;
}

function readSettingsForm() {
  return normalizeSettings({
    provider: state.draftProvider,
    baseUrl: els.inputBaseUrl.value,
    apiKey: els.inputApiKey.value,
    model: els.inputModel.value,
    maxSteps: els.inputMaxSteps.value,
    temperature: els.inputTemperature.value,
    approvalMode: state.draftApprovalMode,
    memoryMode: state.settings.memoryMode,
    sendImages: els.inputSendImages.checked,
    visionAssist: $("#inputVisionAssist").checked,
    visionTrigger: $("#visionTriggers").dataset.selected,
    visionAutoSites: [...$("#visionAutoSites").querySelectorAll("input:checked:not([data-viewport])")].map(box => box.value),
    visionViewportSites: [...$("#visionAutoSites").querySelectorAll("input[data-viewport]:checked")].map(box => box.dataset.viewport),
    visionModel: $("#inputVisionModel").value,
    visionBaseUrl: $("#inputVisionBaseUrl").value,
    visionApiKey: $("#inputVisionApiKey").value,
    learnWorkflows: els.inputLearnWorkflows
      ? els.inputLearnWorkflows.checked
      : true
  });
}

function showTestResult(message, type) {
  els.testResult.hidden = false;
  els.testResult.className = `test-result is-${type}`;
  els.testResult.textContent = message;
}

async function handleSaveSettings(event) {
  event.preventDefault();
  const nextSettings = readSettingsForm();
  if (nextSettings.visionAssist && nextSettings.visionBaseUrl) {
    try {
      visualSettings(nextSettings);
    } catch {
      showTestResult("视觉接口请使用 HTTPS 或本机地址，密钥请单独填写。", "error");
      return;
    }
  }
  if (nextSettings.visionApiKey && !nextSettings.visionBaseUrl) {
    showTestResult("请填写独立视觉接口地址，或清空独立密钥。", "error");
    return;
  }
  const error = validateSettings(nextSettings);
  if (error) {
    showTestResult(error, "error");
    return;
  }

  els.btnSave.disabled = true;
  try {
    if (!(await confirmVisionSites(nextSettings))) return;
    const saved = await saveSettings(nextSettings);
    state.settings = saved;
    agent.setSettings(saved);
    updateSettingsUi();
    closeSettings();
    if (saved.visionAssist && saved.visionTrigger === "auto" && !saved.visionAutoSites.length) {
      toast("已保存自动辨别，勾选并授权网站后才会截图。");
    } else {
      toast(isConfigured(saved) ? "模型已连接。" : "设置已保存。");
    }
    els.input.focus({ preventScroll: true });
  } catch (error) {
    showTestResult(`保存失败：${error?.message || error}`, "error");
  } finally {
    els.btnSave.disabled = false;
  }
}

async function handleTestConnection() {
  const nextSettings = readSettingsForm();
  const error = validateSettings(nextSettings);
  if (error) {
    showTestResult(error, "error");
    return;
  }

  state.testController?.abort();
  state.testController = new AbortController();
  els.btnTest.disabled = true;
  els.btnTest.querySelector("span").textContent = "测试中…";
  showTestResult("正在连接模型服务…", "loading");

  try {
    const reply = await testConnection(nextSettings, state.testController.signal);
    showTestResult(`连接成功。模型回复：${truncate(reply, 90)}`, "ok");
  } catch (error) {
    if (error?.name !== "AbortError") {
      showTestResult(error?.message || "连接失败。", "error");
    }
  } finally {
    state.testController = null;
    els.btnTest.disabled = false;
    els.btnTest.querySelector("span").textContent = "测试连接";
  }
}

/* ------------------------------------------------------------------ */
/* Persistence                                                        */
/* ------------------------------------------------------------------ */

function scheduleSave(immediate = false) {
  if (state.saveTimer) clearTimeout(state.saveTimer);
  if (immediate) {
    saveChatNow().catch(() => {});
    return;
  }
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null;
    saveChatNow().catch(() => {});
  }, 450);
}

async function saveChatNow() {
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
  }

  const profile = memoryProfile(state.settings.memoryMode);
  const events = state.events.slice(-profile.events).map((event) => {
    if (event.type === "assistant") {
      return { ...event, streaming: false };
    }
    if (event.type === "tool") {
      const interrupted = ["running", "waiting"].includes(event.status);
      const { approval, ...rest } = event;
      return {
        ...rest,
        status: interrupted ? "cancelled" : event.status,
        summary: interrupted ? "上次任务已中断" : event.summary,
        rawPreview: String(event.rawPreview || "").slice(0, 2200)
      };
    }
    if (event.type === "error") {
      return { ...event, detail: String(event.detail || "").slice(0, 500) };
    }
    return event;
  });

  // Tool detail payloads can dwarf the model history. Cap the UI transcript
  // separately so the extended modes fit in local extension storage.
  let available = 1400000;
  const kept = [];
  for (const event of events.reverse()) {
    const size = JSON.stringify(event).length;
    if (size > available) continue;
    kept.push(event);
    available -= size;
  }
  await saveChat({
    events: kept.reverse(),
    memoryNote: agent.memoryNote,
    messages: trimMessageForStorage(
      agent.getMessages(), profile.history
    )
  });
}

async function restoreChat() {
  let chat;
  try {
    chat = await loadChat();
  } catch {
    return;
  }
  if (!chat) return;

  const validTypes = new Set(["user", "assistant", "tool", "notice", "error"]);
  const events = chat.events
    .filter(
      (event) =>
        event &&
        typeof event === "object" &&
        typeof event.id === "string" &&
        validTypes.has(event.type)
    )
    .map((event) => {
      if (event.type === "assistant") {
        return { ...event, streaming: false };
      }
      if (
        event.type === "tool" &&
        ["running", "waiting"].includes(event.status)
      ) {
        const { approval, ...rest } = event;
        return {
          ...rest,
          status: "cancelled",
          summary: "上次任务已中断",
          durationMs: null
        };
      }
      return event;
    });

  agent.memoryNote = chat.memoryNote || "";
  if (Array.isArray(chat.messages)) {
    agent.setMessages(chat.messages);
  }
  if (!events.length) return;
  renderRestoredEvents(events);
  setWelcomeVisible(false);
}

/* ------------------------------------------------------------------ */
/* Toast                                                              */
/* ------------------------------------------------------------------ */

function toast(message) {
  if (state.toastTimer) clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add("is-visible");
  state.toastTimer = setTimeout(() => {
    els.toast.classList.remove("is-visible");
    state.toastTimer = null;
  }, 2600);
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                       */
/* ------------------------------------------------------------------ */

function bindEvents() {
  els.btnSend.addEventListener("click", () => {
    if (state.running) stopAgent();
    else sendMessage();
  });

  els.input.addEventListener("input", () => {
    autoResizeInput();
    updateSendState();
    updateCommandMenu();
  });

  els.input.addEventListener("keydown", (event) => {
    if (state.commandMenuOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        moveCommandSelection(1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        moveCommandSelection(-1);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        hideCommandMenu();
        return;
      }
      if (
        (event.key === "Enter" && !event.isComposing) ||
        event.key === "Tab"
      ) {
        event.preventDefault();
        selectCommand(state.commandIndex);
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (state.running) {
        toast("任务正在执行，请先停止或等待完成。");
        return;
      }
      sendMessage();
    }
  });

  els.input.addEventListener("paste", (event) => {
    const files = Array.from(event.clipboardData?.files || []);
    if (!files.length) return;
    event.preventDefault();
    handleFiles(files).catch((error) =>
      toast(`添加附件失败：${error?.message || error}`)
    );
  });

  els.btnAttach.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", () => {
    handleFiles(els.fileInput.files).catch((error) =>
      toast(`添加附件失败：${error?.message || error}`)
    );
    els.fileInput.value = "";
  });

  els.attachmentRow.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-remove-attachment]");
    if (remove) removeAttachment(remove.dataset.removeAttachment);
  });

  for (const eventName of ["dragenter", "dragover"]) {
    els.composer.addEventListener(eventName, (event) => {
      event.preventDefault();
      els.composer.classList.add("is-dragging");
    });
  }
  els.composer.addEventListener("dragleave", (event) => {
    if (!els.composer.contains(event.relatedTarget)) {
      els.composer.classList.remove("is-dragging");
    }
  });
  els.composer.addEventListener("drop", (event) => {
    event.preventDefault();
    els.composer.classList.remove("is-dragging");
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length) {
      handleFiles(files).catch((error) =>
        toast(`添加附件失败：${error?.message || error}`)
      );
    }
  });

  els.commandList.addEventListener("click", (event) => {
    const item = event.target.closest("[data-command-index]");
    if (!item) return;
    selectCommand(Number(item.dataset.commandIndex));
  });

  document.addEventListener("click", (event) => {
    if (
      state.commandMenuOpen &&
      !event.target.closest("#commandMenu") &&
      !event.target.closest("#composer")
    ) {
      hideCommandMenu();
    }
  });

  for (const button of els.suggestions.querySelectorAll("[data-prompt]")) {
    button.addEventListener("click", () => {
      els.input.value = button.dataset.prompt || "";
      autoResizeInput();
      updateSendState();
      els.input.focus({ preventScroll: true });
      if (!isConfigured(state.settings)) {
        toast("先连接模型，再发送这条指令。");
        openSettings();
      }
    });
  }

  els.btnNewChat.addEventListener("click", startNewChat);
  els.btnSettings.addEventListener("click", openSettings);
  els.modelPill.addEventListener("click", openSettings);
  els.configNotice.addEventListener("click", openSettings);
  els.btnRefreshPage.addEventListener("click", () =>
    refreshPageContext({ spin: true, toastOnFinish: true })
  );
  els.btnSitePolicy.addEventListener("click", openSitePolicy);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[SITE_RULES_KEY]) return;
    loadSiteRules().then(rules => {
      state.siteRules = rules;
      updateSitePolicyIndicator();
    }).catch(() => {});
  });
  $("#btnMemory").onclick = openMemory;
  $("#closeMemory").onclick = $("#cancelMemory").onclick = () => $("#memoryDialog").close();
  $("#memoryDialog").onclose = () => { $("#memoryNote").value = ""; };
  $("#memoryModes").onclick = event => {
    if (event.target.dataset.memory) selectMemoryMode(event.target.dataset.memory);
  };
  $("#memoryNote").oninput = updateNoteCount;
  $("#clearMemoryNote").onclick = () => {
    $("#memoryNote").value = "";
    updateNoteCount();
    $("#memoryNote").focus();
  };
  $("#memoryForm").onsubmit = handleSaveMemory;
  els.btnInsightSkills.addEventListener("click", openSkillsDialog);
  els.btnOpenSkills.addEventListener("click", () => {
    closeSettings();
    openSkillsDialog();
  });

  els.scrollBottom.addEventListener("click", () => scrollToBottom(true));
  els.thread.addEventListener("scroll", syncScrollButton, { passive: true });

  els.messages.addEventListener("click", (event) => {
    const approval = event.target.closest("[data-approval]");
    if (approval) {
      handleApprovalDecision(
        approval.dataset.approvalKey,
        approval.dataset.approval
      ).catch((error) => console.warn("[PagePilot] Approval failed:", error));
      return;
    }

    const action = event.target.closest("[data-action='settings']");
    if (action) {
      openSettings();
      return;
    }

    const toggle = event.target.closest(".tool-toggle");
    if (!toggle || toggle.classList.contains("is-static")) return;
    const card = toggle.closest(".tool-card");
    const raw = card?.querySelector(".tool-raw");
    if (!card || !raw || !raw.textContent.trim()) return;
    const open = !card.classList.contains("is-open");
    card.classList.toggle("is-open", open);
    raw.hidden = !open;
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
  });

  els.providerTabs.addEventListener("click", (event) => {
    const button = event.target.closest("[data-provider]");
    if (button) selectProvider(button.dataset.provider);
  });
  $("#inputVisionBaseUrl").addEventListener("input", () => {
    if ($("#inputVisionBaseUrl").value.trim() !== state.settings.visionBaseUrl) {
      $("#inputVisionApiKey").value = "";
    }
  });
  $("#visionTriggers").onclick = event => {
    if (event.target.dataset.trigger) renderVisionTrigger(event.target.dataset.trigger);
  };
  $("#inputVisionAssist").onchange = () => renderVisionTrigger($("#visionTriggers").dataset.selected);

  els.approvalTabs.addEventListener("click", (event) => {
    const button = event.target.closest("[data-approval-mode]");
    if (button) renderApprovalTabs(button.dataset.approvalMode);
  });

  els.btnToggleKey.addEventListener("click", () => {
    const visible = els.inputApiKey.type === "text";
    els.inputApiKey.type = visible ? "password" : "text";
    els.btnToggleKey.classList.toggle("is-visible", !visible);
    els.btnToggleKey.setAttribute(
      "aria-label",
      visible ? "显示 API Key" : "隐藏 API Key"
    );
  });

  els.btnCloseSettings.addEventListener("click", closeSettings);
  els.settingsForm.addEventListener("submit", handleSaveSettings);
  els.btnTest.addEventListener("click", handleTestConnection);

  els.settingsDialog.addEventListener("click", (event) => {
    if (event.target === els.settingsDialog) closeSettings();
  });

  els.settingsDialog.addEventListener("close", () => {
    state.testController?.abort();
    state.testController = null;
  });

  els.keyLink.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  els.sitePolicyForm.addEventListener("submit", saveSitePolicy);
  els.btnCloseSitePolicy.addEventListener("click", closeSitePolicy);
  els.btnCancelSitePolicy.addEventListener("click", closeSitePolicy);
  els.sitePolicyDialog.addEventListener("click", (event) => {
    if (event.target === els.sitePolicyDialog) closeSitePolicy();
  });
  els.siteRulesList.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-site-remove]");
    if (!remove) return;
    const site = remove.dataset.siteRemove;
    delete state.draftSiteRules[site];
    renderSiteRulesList();
    if (site === state.siteDialogSite || site === state.siteDialogOrigin) {
      const allow = els.sitePolicyOptions.querySelector(
        'input[name="sitePolicy"][value="allow"]'
      );
      if (allow) allow.checked = true;
    }
  });

  els.btnCloseSkills.addEventListener("click", closeSkillsDialog);
  els.btnCloseSkillsFooter.addEventListener("click", closeSkillsDialog);
  els.skillsDialog.addEventListener("click", (event) => {
    if (event.target === els.skillsDialog) closeSkillsDialog();
  });
  els.btnImportSkills.addEventListener("click", () =>
    els.skillFileInput.click()
  );
  els.btnExportSkills.addEventListener("click", exportCustomSkills);
  els.skillFileInput.addEventListener("change", () => {
    handleSkillFileSelected().catch((error) =>
      toast(`导入失败：${error?.message || error}`)
    );
  });
  els.skillsList.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-skill-delete]");
    if (!remove) return;
    deleteCustomSkill(remove.dataset.skillDelete).catch((error) =>
      toast(`删除失败：${error?.message || error}`)
    );
  });
  els.workflowList?.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-workflow-delete]");
    if (!remove) return;
    deleteWorkflow(remove.dataset.workflowDelete).catch((error) =>
      toast(`删除失败：${error?.message || error}`)
    );
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      saveChatNow().catch(() => {});
    }
  });

  window.addEventListener("pagehide", () => {
    saveChatNow().catch(() => {});
  });
}

function bindChromeEvents() {
  chrome.tabs.onActivated.addListener(schedulePageRefresh);
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (!tab.active) return;
    if (changeInfo.status === "complete" || changeInfo.title || changeInfo.url) {
      schedulePageRefresh();
    }
  });
  chrome.windows.onFocusChanged.addListener(schedulePageRefresh);
}

/* ------------------------------------------------------------------ */
/* Init                                                               */
/* ------------------------------------------------------------------ */

async function init() {
  bindEvents();
  bindChromeEvents();

  try {
    const [settings, siteRules, customSkills, workflows] = await Promise.all([
      loadSettings(),
      loadSiteRules(),
      loadCustomSkills(),
      loadWorkflows()
    ]);
    state.settings = settings;
    state.siteRules = siteRules;
    state.workflows = workflows;
    tools.setWorkflows(workflows);

    const builtinIds = new Set(BUILTIN_SKILLS.map((skill) => skill.id));
    const safeCustom = customSkills.filter(
      (skill) => !builtinIds.has(skill.id)
    );
    try {
      state.customSkills = safeCustom;
      state.skills = mergeSkills(BUILTIN_SKILLS, safeCustom);
    } catch {
      state.customSkills = [];
      state.skills = [...BUILTIN_SKILLS];
    }
  } catch {
    state.settings = { ...DEFAULT_SETTINGS };
    state.siteRules = {};
    state.customSkills = [];
    state.skills = [...BUILTIN_SKILLS];
  }

  tools.setSkills(state.skills);
  agent.setSettings(state.settings);
  updateSettingsUi();
  autoResizeInput();
  updateSendState();

  await restoreChat();
  updateMemoryLabel();
  await refreshPageContext();
  updateSettingsUi();
  updateSendState();
  syncScrollButton();

  if (!state.running) {
    els.input.focus({ preventScroll: true });
  }
}

init().catch((error) => {
  console.error("[PagePilot] Failed to initialize:", error);
  toast(`初始化失败：${error?.message || error}`);
});
