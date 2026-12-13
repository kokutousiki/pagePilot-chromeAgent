/**
 * Task contract: an explicit, checkable definition of "done".
 *
 * Adapted from two places. WorkArena scores a task with programmatic checks
 * against the resulting state instead of trusting the agent's own summary;
 * WebVoyager only ends an episode with ANSWER and then judges the final state.
 * A browser extension has neither a task server nor a judge, but `read_page`
 * already returns the URL, the visible text and every field's current value —
 * enough to evaluate a small closed set of assertions deterministically.
 *
 * Checks are intentionally limited and declarative. They are not code, not
 * selectors and not an LLM call, so a malicious page or a confused model cannot
 * turn "verification" into "execution".
 */

export const CONTRACT_SCHEMA = "pagepilot.contract.v1";
export const MAX_CHECKS = 6;
export const MAX_CONTRACT_STEPS = 64;

export const CHECK_TYPES = {
  text_present: "页面出现文字",
  text_absent: "页面不再出现文字",
  url_contains: "URL 包含",
  field_filled: "字段已填写",
  field_equals: "字段值等于",
  element_present: "存在控件",
  element_absent: "控件已消失"
};

const CHECK_TYPE_IDS = Object.keys(CHECK_TYPES);

function clean(value, max = 160) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function lower(value) {
  return clean(value, 400).toLowerCase();
}

export function normalizeCheck(input) {
  if (!input || typeof input !== "object") {
    throw new Error("校验项必须是一个对象。");
  }
  const type = String(input.type || "").trim();
  if (!CHECK_TYPE_IDS.includes(type)) {
    throw new Error(
      `不支持的校验类型「${type || "(空)"}」；可用：${CHECK_TYPE_IDS.join(", ")}。`
    );
  }

  const value = clean(input.value, 120);
  const label = clean(input.label, 60);

  if (type === "text_present" || type === "text_absent") {
    if (value.length < 2) throw new Error(`「${type}」需要至少 2 个字符的页面文字。`);
    return { type, value, label: label || `页面文字「${value}」` };
  }

  if (type === "url_contains") {
    if (!value) throw new Error("「url_contains」需要一个 URL 片段。");
    return { type, value, label: label || `URL 包含 ${value}` };
  }

  if (type === "field_filled") {
    if (!value) throw new Error("「field_filled」需要字段名或标签。");
    return { type, value, label: label || `字段「${value}」已填写` };
  }

  if (type === "field_equals") {
    if (!value) throw new Error("「field_equals」需要字段名或标签。");
    const expected = clean(input.expected, 120);
    if (!expected) throw new Error("「field_equals」需要 expected（期望值）。");
    return {
      type,
      value,
      expected,
      label: label || `字段「${value}」等于「${expected}」`
    };
  }

  if (!value) throw new Error(`「${type}」需要控件名称。`);
  const role = clean(input.role, 30);
  return {
    type,
    value,
    label: label || `${role ? `[${role}] ` : ""}控件「${value}」${type === "element_absent" ? "消失" : "存在"}`,
    ...(role ? { role } : {})
  };
}

export function normalizeContract(input) {
  if (!input || typeof input !== "object") {
    throw new Error("任务契约必须是一个对象。");
  }
  const goal = clean(input.goal, 200);
  if (!goal) throw new Error("任务契约需要 goal（一句话目标）。");

  const checks = Array.isArray(input.checks) ? input.checks : [];
  if (!checks.length) {
    throw new Error(
      "任务契约至少需要 1 个 checks；没有可验证条件就不算“完成”，也无法学习工作流。"
    );
  }
  if (checks.length > MAX_CHECKS) {
    throw new Error(`任务契约最多 ${MAX_CHECKS} 个 checks。`);
  }

  const normalizedChecks = checks.map(normalizeCheck);
  const seen = new Set();
  const unique = [];
  for (const check of normalizedChecks) {
    const key = `${check.type}:${check.value}:${check.expected || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(check);
  }

  const requestedSteps = Number(input.max_steps);
  const maxSteps =
    Number.isFinite(requestedSteps) && requestedSteps > 0
      ? Math.max(2, Math.min(MAX_CONTRACT_STEPS, Math.round(requestedSteps)))
      : 0;

  return {
    schema: CONTRACT_SCHEMA,
    goal,
    checks: unique,
    max_steps: maxSteps,
    created_at: Number(input.created_at) || Date.now()
  };
}

/* ------------------------------------------------------------------ */
/* Evaluation over a read_page snapshot                                */
/* ------------------------------------------------------------------ */

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function elementHaystack(element) {
  return [element?.name, element?.context, element?.placeholder, element?.label]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function findElement(snapshot, hint, role = "") {
  const needle = lower(hint);
  const elements = Array.isArray(snapshot?.elements) ? snapshot.elements : [];
  let best = null;
  let bestScore = 0;

  for (const element of elements) {
    const haystack = elementHaystack(element);
    if (!haystack || !needle) continue;
    let score = 0;
    if (haystack === needle) score = 4;
    else if (haystack.includes(needle)) score = 3;
    else if (needle.includes(haystack) && haystack.length >= 2) score = 1;
    if (!score) continue;
    if (role && String(element.role || "").toLowerCase() === role.toLowerCase()) {
      score += 2;
    }
    if (score > bestScore) {
      best = element;
      bestScore = score;
    }
  }

  return best;
}

function maskValue(element, value) {
  const text = String(value ?? "");
  if (!text) return "空";
  if (element?.type === "password") return "已填写（内容不显示）";
  return `「${clean(text, 40)}」`;
}

export function evaluateChecks(snapshot, checks) {
  const url = String(snapshot?.url || "");
  const body = normalizeText(snapshot?.text?.text || "");
  const list = Array.isArray(checks) ? checks : [];
  const results = [];

  for (const check of list) {
    const type = check?.type;
    let passed = false;
    let evidence = "";

    if (type === "text_present" || type === "text_absent") {
      const needle = normalizeText(check.value);
      const hit = needle.length >= 2 && body.includes(needle);
      passed = type === "text_present" ? hit : !hit;
      evidence = hit
        ? `正文包含「${check.value}」`
        : `正文未包含「${check.value}」`;
    } else if (type === "url_contains") {
      passed = url.toLowerCase().includes(lower(check.value));
      evidence = `当前 URL ${passed ? "包含" : "不包含"}「${check.value}」`;
    } else if (type === "field_filled" || type === "field_equals") {
      const element = findElement(snapshot, check.value);
      if (!element) {
        evidence = `未找到字段「${check.value}」`;
      } else {
        const current = String(element.value ?? "").trim();
        if (type === "field_filled") {
          passed = current.length > 0;
          evidence = `字段「${element.name || check.value}」当前值 ${maskValue(element, current)}`;
        } else {
          passed = lower(current) === lower(check.expected);
          evidence = `字段「${element.name || check.value}」当前值 ${maskValue(
            element,
            current
          )}，期望「${check.expected}」`;
        }
      }
    } else if (type === "element_present" || type === "element_absent") {
      const element = findElement(snapshot, check.value, check.role);
      passed = type === "element_present" ? Boolean(element) : !element;
      evidence = element
        ? `找到控件 [${element.role}]「${element.name || check.value}」`
        : `未找到控件「${check.value}」`;
    } else {
      evidence = `未知校验类型「${type}」`;
    }

    results.push({
      type,
      value: check.value,
      ...(check.expected ? { expected: check.expected } : {}),
      passed,
      evidence
    });
  }

  const passedCount = results.filter((item) => item.passed).length;
  return {
    passed: results.length > 0 && passedCount === results.length,
    total: results.length,
    passedCount,
    results
  };
}

export function formatContract(contract) {
  if (!contract) return "";
  const lines = [`[任务契约] ${contract.goal}`];
  contract.checks.forEach((check, index) => {
    lines.push(`  ${index + 1}. ${check.label}`);
  });
  lines.push(
    "完成前必须调用 check_task；全部通过才算完成。未通过时继续操作或向用户说明，不要直接宣称完成。"
  );
  return lines.join("\n");
}

export function formatVerdict(verdict) {
  if (!verdict) return "";
  const head = verdict.passed
    ? `[校验] 通过 ${verdict.passedCount}/${verdict.total} 项，任务完成条件满足。`
    : `[校验] 未通过（${verdict.passedCount}/${verdict.total}）。逐项结果：`;
  const lines = [head];
  for (const item of verdict.results || []) {
    lines.push(`- ${item.passed ? "PASS" : "FAIL"} ${item.evidence}`);
  }
  if (!verdict.passed) {
    lines.push(
      "不要声称任务已完成。根据失败项继续操作、换定位方式，或向用户说明还缺什么。"
    );
  }
  return lines.join("\n");
}
