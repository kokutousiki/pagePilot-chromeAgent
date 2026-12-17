/**
 * Browser-action policy.
 *
 * Pure functions shared by the agent guard and the settings UI. No Chrome APIs
 * here, which keeps the risk rules easy to test and audit.
 */

export const APPROVAL_MODES = {
  auto: {
    label: "自动执行",
    short: "自动",
    description: "普通和敏感操作都直接执行，只保留网站阻止规则。"
  },
  sensitive: {
    label: "敏感操作确认",
    short: "敏感确认",
    description: "支付、删除、发送、登录、密码字段等高风险操作需要你确认。"
  },
  all: {
    label: "所有操作确认",
    short: "全部确认",
    description: "每次点击、输入、选择或导航前都需要你确认。"
  }
};

export const SITE_POLICIES = {
  allow: {
    label: "允许",
    description: "沿用全局操作确认设置。"
  },
  full: {
    label: "完全访问",
    description: "此来源的操作无需逐次确认，包含敏感操作。"
  },
  ask: {
    label: "询问",
    description: "在本网站每次点击、输入、选择或导航前询问。"
  },
  block: {
    label: "阻止",
    description: "禁止 PagePilot 读取或操作本网站。"
  }
};

export const MUTATING_TOOLS = new Set([
  "click_element",
  "type_text",
  "select_option",
  "press_key",
  "navigate",
  "go_back",
  "open_tab"
]);

export const PAGE_TOOLS = new Set([
  "define_task",
  "read_page",
  "inspect_control",
  "wait_for",
  "click_element",
  "type_text",
  "select_option",
  "press_key",
  "scroll_page",
  "go_back",
  "check_task"
]);

const HIGH_RISK_TERMS =
  /(支付|付款|下单|订单|购买|结算|转账|汇款|充值|提现|退款|checkout|pay now|pay\b|purchase|buy\b|place order|order now|transfer|withdraw|refund)/i;
const DESTRUCTIVE_TERMS =
  /(删除|移除|清空|注销|解绑|停用|关闭账户|取消账户|delete|remove|clear all|deactivate|unsubscribe|close account)/i;
const EXTERNAL_TERMS =
  /(发送|发布|提交|申请|上传|send|publish|post\b|submit|apply|upload)/i;
const AUTH_TERMS =
  /(登录|注册|授权|sign in|log in|login|authorize|create account)/i;
const SECRET_FIELD_TERMS =
  /(密码|口令|验证码|动态码|信用卡|银行卡|卡号|cvv|cvc|安全码|身份证|护照|password|passcode|verification code|one-time code|credit card|card number|security code|ssn|social security)/i;
const SENSITIVE_AUTOCOMPLETE =
  /(current-password|new-password|cc-number|cc-csc|cc-exp|one-time-code|cc-name)/i;

export function normalizeApprovalMode(value) {
  return Object.hasOwn(APPROVAL_MODES, value) ? value : "sensitive";
}

export function normalizeSiteKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

export function siteFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    return normalizeSiteKey(parsed.host);
  } catch {
    return "";
  }
}

export function originFromUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.origin : "";
  } catch {
    return "";
  }
}

export function normalizeSiteRules(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const rules = {};
  for (const [rawSite, rawRule] of Object.entries(input)) {
    if (rawRule === "full") {
      const origin = originFromUrl(rawSite);
      // Never upgrade a host-wide rule, wildcard or path into full access.
      if (origin && rawSite === origin) rules[origin] = "full";
      continue;
    }
    const site = normalizeSiteKey(rawSite);
    if (!site || !["ask", "block"].includes(rawRule)) continue;
    rules[site] = rawRule;
  }
  return rules;
}

export function getSiteRule(rules, site) {
  const origin = originFromUrl(site);
  const key = origin ? siteFromUrl(origin) : normalizeSiteKey(site);
  const rule = rules?.[key];
  if (rule === "block" || rule === "ask") return rule;
  return origin && rules?.[origin] === "full" ? "full" : "allow";
}

export function setSiteRule(rules, site, rule) {
  const next = { ...normalizeSiteRules(rules) };
  const origin = originFromUrl(site);
  const key = origin ? siteFromUrl(origin) : normalizeSiteKey(site);
  if (!key) return next;
  if (rule === "full") {
    if (origin) {
      delete next[key];
      next[origin] = "full";
    }
    return next;
  }
  if (origin) delete next[origin];
  if (rule === "ask" || rule === "block") {
    for (const entry of Object.keys(next)) {
      if (next[entry] === "full" && siteFromUrl(entry) === key) delete next[entry];
    }
    next[key] = rule;
  } else delete next[key];
  return next;
}

export function navigationUrl(input) {
  const raw = String(input || "").trim();
  if (raw.startsWith("//")) return "https:" + raw;
  if (/^[\w.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(raw)) return "https://" + raw;
  return raw;
}

function targetUrl(tool, args, preview) {
  if (["navigate", "open_tab"].includes(tool)) return navigationUrl(args?.url);
  const target = preview?.target;
  if (tool === "click_element" || (tool === "press_key" && /^(Enter|Space|Spacebar)$/.test(String(args?.key || "").trim()))) {
    return target?.destination || target?.href || target?.form_action || "";
  }
  if (tool === "type_text" && args?.submit) return target?.destination || target?.form_action || "";
  return "";
}

export function targetSiteFromTool(tool, args, preview) {
  return siteFromUrl(targetUrl(tool, args, preview));
}

function detectClickRisk(preview) {
  const target = preview?.target || {};
  const text = [
    target.name,
    target.context,
    target.placeholder,
    target.href,
    target.formAction,
    target.ariaLabel
  ]
    .filter(Boolean)
    .join(" ");

  if (HIGH_RISK_TERMS.test(text)) {
    return { sensitive: true, label: "支付/交易" };
  }
  if (DESTRUCTIVE_TERMS.test(text)) {
    return { sensitive: true, label: "删除/解绑" };
  }
  if (EXTERNAL_TERMS.test(text)) {
    return { sensitive: true, label: "提交/发送/发布" };
  }
  if (AUTH_TERMS.test(text)) {
    return { sensitive: true, label: "登录/授权" };
  }

  const name = String(target.name || "").trim();
  if (!name || name.startsWith("(未命名")) {
    // The target has no accessible name. This is exactly the kind of control
    // that caused blind clicks in the Feishu form: never execute it silently
    // under the default sensitive mode.
    return { sensitive: true, label: "未命名控件" };
  }

  return { sensitive: false, label: "" };
}

function detectTypeRisk(args, preview) {
  const target = preview?.target || {};
  if (args?.submit) return { sensitive: true, label: "提交表单" };
  if (target.type === "password") return { sensitive: true, label: "密码字段" };
  if (SENSITIVE_AUTOCOMPLETE.test(target.autocomplete || "")) {
    return { sensitive: true, label: "敏感信息字段" };
  }
  const text = [target.name, target.placeholder, target.ariaLabel]
    .filter(Boolean)
    .join(" ");
  if (SECRET_FIELD_TERMS.test(text)) {
    return { sensitive: true, label: "敏感信息字段" };
  }
  return { sensitive: false, label: "" };
}

export function assessToolGate({
  tool,
  args = {},
  site = "",
  pageUrl = "",
  preview = null,
  siteRules = {},
  approvalMode = "sensitive"
}) {
  const mode = normalizeApprovalMode(approvalMode);
  const origin = originFromUrl(pageUrl || site);
  const currentSite = origin ? siteFromUrl(origin) : normalizeSiteKey(site);
  const rule = getSiteRule(siteRules, origin || currentSite);
  const destination = targetUrl(tool, args, preview);
  const targetSite = siteFromUrl(destination);
  const targetRule = targetSite ? getSiteRule(siteRules, targetSite) : "allow";
  const full = rule === "full" && tool !== "go_back" &&
    (destination ? originFromUrl(destination) === origin : !["navigate", "open_tab"].includes(tool));

  if (PAGE_TOOLS.has(tool) && currentSite && rule === "block") {
    return {
      blocked: true,
      required: false,
      level: "block",
      site: currentSite,
      targetName: "",
      riskLabel: "",
      allowSite: false,
      reason: `网站 ${currentSite} 已被设为“阻止”，PagePilot 不能读取或操作它。`,
      detail: "可在页面右上角的盾牌按钮中调整这个网站的权限。"
    };
  }

  if (targetSite && targetRule === "block") {
    return {
      blocked: true,
      required: false,
      level: "block",
      site: currentSite,
      targetName: "",
      riskLabel: "",
      allowSite: false,
      reason: `目标网站 ${targetSite} 已被设为“阻止”。`,
      detail: "可在页面右上角的盾牌按钮中调整网站权限。"
    };
  }

  if (!MUTATING_TOOLS.has(tool)) {
    return {
      blocked: false,
      required: false,
      level: "",
      site: currentSite,
      targetName: "",
      riskLabel: "",
      allowSite: false,
      reason: "",
      detail: ""
    };
  }

  const target = preview?.target || {};
  const rawName = String(target.name || "").trim();
  const unnamed = !rawName || rawName.startsWith("(未命名");
  const targetName = (
    unnamed
      ? target.context
        ? `未命名控件（附近：${target.context}）`
        : target.placeholder || "未命名控件"
      : rawName
  ).slice(0, 140);
  let risk = { sensitive: false, label: "" };
  if (tool === "click_element") risk = detectClickRisk(preview);
  else if (tool === "type_text") risk = detectTypeRisk(args, preview);
  else if (tool === "press_key") {
    const key = String(args?.key || "").trim();
    if (key === "Enter") risk = { sensitive: true, label: "回车，可能提交或激活控件" };
    else if (key === "Space" || key === "Spacebar") risk = detectClickRisk(preview);
  }

  let required = false;
  let level = "";
  let allowSite = false;

  if (rule === "ask" || targetRule === "ask") {
    required = true;
    level = "site";
    allowSite = rule === "ask" && (!targetSite || currentSite === targetSite);
  }
  if (!full && mode === "all") {
    required = true;
    level = "all";
  }
  if (!full && mode === "sensitive" && risk.sensitive) {
    required = true;
    level = "sensitive";
    allowSite = false;
  }

  if (!required) {
    return {
      blocked: false,
      required: false,
      level: "",
      site: currentSite,
      targetName,
      fullAccess: full,
      riskLabel: risk.label,
      allowSite: false,
      reason: "",
      detail: ""
    };
  }

  // "Allow this site" only makes sense when the site-level ask rule is the
  // reason for the prompt. It must not silently bypass a global all/sensitive
  // policy.
  if (level !== "site") allowSite = false;

  let reason = `当前模式为“所有操作确认”，执行前需要你的许可。`;
  if (level === "sensitive") {
    reason = `检测到${risk.label}操作${targetName ? `「${targetName}」` : ""}，需要你的许可。`;
  } else if (level === "site") {
    reason = `网站 ${rule === "ask" ? currentSite : targetSite} 被设为“询问”，执行前需要你的许可。`;
  }

  return {
    blocked: false,
    required,
    level,
    site: currentSite,
    targetSite,
    targetName,
    riskLabel: risk.label,
    allowSite,
    reason,
    detail:
      level === "site"
        ? "本网站普通点击和输入将逐次询问；高风险操作始终受全局策略保护。"
        : "确认只影响本次操作，不会改变网站权限或全局模式。"
  };
}

export function maskSensitiveValue(value) {
  const text = String(value || "");
  return text ? `（${text.length} 个字符，已隐藏）` : "（空）";
}
