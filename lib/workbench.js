import { streamChatCompletion } from "./api.js";
import { validateSettings, loadSiteRules } from "./config.js";
import { getSiteRule, siteFromUrl } from "./policy.js";
import { renderMarkdown } from "./markdown.js";
import {
  MAX_SOURCES, MAX_EXCERPT, collectSources, downloadText, eligibleSource,
  reportMarkdown, researchMessages, sourceCsv
} from "./research.js";

const MODES = {
  compare: "按相同维度对比各页，列出关键差异、适用条件和待核实信息，并给出基于证据的选择建议。",
  brief: "汇总各页的核心结论和证据，合并重复信息，逐项标明来源和不同意见。",
  extract: "逐页列出名称、价格或金额、日期和适用条件，缺失项标记为未提及，注明来源编号。"
};
const BUILTINS = [
  ["文章速读", "阅读当前页面，提炼三个要点，并给出每个要点在原文中的位置。"],
  ["双语精读", "按段落提炼当前页的关键内容，给出原文短语、中文释义和术语对照。"],
  ["邮件草稿", "根据当前邮件梳理待办、截止时间和需要确认的信息，拟一封简短回复。仅输出草稿。"],
  ["表格核对", "读取可见表格，找出空值、重复项和异常值，注明行号、列名及可见范围。"],
  ["表单预填", "按附件填写当前表单，缺失字段留空，填好后逐项复核并等待我确认，停在提交前。"],
  ["提交前检查", "只读核对当前页面的收件人、金额、数量和日期，列出差异及缺失信息，保留当前页面状态。"]
].map(([name, prompt]) => ({ name, prompt }));
const TEMPLATE_KEY = "pp_task_templates_v1";
const $ = id => document.getElementById(id);
const isConfigured = settings => !validateSettings(settings);

function node(tag, className, text = "") {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function button(label, handler, className = "desk-link") {
  const item = node("button", className, label);
  item.type = "button";
  item.addEventListener("click", handler);
  return item;
}

export function setupWorkbench({ settings, insertDraft, openWorkflows, openSettings, isBusy, toast }) {
  const dialog = $("deskDialog");
  const action = $("deskAction");
  const status = $("deskStatus");
  const picker = $("sourcePicker");
  const review = $("researchReview");
  const editor = $("templateEditor");
  const list = $("templateList");
  const output = $("researchOutput");
  let panel = "";
  let tabs = [];
  let pages = [];
  let templates = [];
  let editing = null;
  let controller = null;
  let report = "";
  let generation = 0;

  function resetReport() {
    report = "";
    output.replaceChildren();
    $("exportReport").hidden = true;
  }

  function clearDesk() {
    generation++;
    panel = "";
    status.textContent = "";
    list.replaceChildren();
    templates = [];
    editing = null;
    controller?.abort();
    controller = null;
    pages = [];
    tabs = [];
    $("sourceList").replaceChildren();
    $("sourcePreview").replaceChildren();
    $("sourceFilter").value = "";
    $("otherModel").value = "";
    $("researchTask").value = "";
    $("researchReview").querySelector("details.desk-extra").open = false;
    editor.reset();
    resetReport();
  }

  function showTemplates() {
    editor.hidden = true;
    list.hidden = false;
    list.replaceChildren();
    action.hidden = false;
    action.disabled = false;
    action.textContent = "新建模板";
    for (const template of [...templates, ...BUILTINS]) {
      const row = node("div", "desk-item");
      const pick = button("", () => {
        dialog.close();
        insertDraft(template.prompt);
      }, "desk-pick");
      pick.append(node("strong", "", template.name), node("span", "desk-summary", template.prompt));
      row.append(pick);
      if (template.id) {
        row.append(button("编辑", () => editTemplate(template)), button("删除", async () => {
          if (!window.confirm("删除模板「" + template.name + "」？")) return;
          await persist(templates.filter(t => t.id !== template.id));
        }));
      }
      list.append(row);
    }
  }

  function editTemplate(template = null) {
    editing = template?.id || null;
    list.hidden = true;
    editor.hidden = false;
    action.hidden = true;
    $("templateName").value = template?.name || "";
    $("templatePrompt").value = template?.prompt || "";
    $("templateName").focus();
  }

  async function persist(next) {
    const version = generation;
    try {
      await chrome.storage.local.set({ [TEMPLATE_KEY]: next });
      if (version !== generation) return;
      templates = next;
      status.textContent = "";
      showTemplates();
    } catch {
      status.textContent = "模板保存失败，请检查浏览器的本地存储。";
    }
  }

  editor.addEventListener("submit", event => {
    event.preventDefault();
    const name = $("templateName").value.trim();
    const prompt = $("templatePrompt").value.trim();
    if (!name || !prompt) {
      status.textContent = "请填写模板名称和任务内容。";
      return;
    }
    const template = { id: editing || crypto.randomUUID(), name, prompt };
    persist([template, ...templates.filter(t => t.id !== template.id)]);
  });

  function updateAction() {
    if (panel !== "research") return;
    action.hidden = false;
    action.disabled = false;
    if (controller) {
      action.textContent = "停止";
    } else if (!picker.hidden) {
      const count = tabs.filter(entry => entry.box.checked).length;
      action.textContent = count ? "本地预览 · " + count + " 页" : "本地预览";
      action.disabled = !count;
    } else {
      const useTwo = $("otherModel").closest("details").open && $("otherModel").value.trim();
      action.textContent = !isConfigured(settings()) ? "连接模型" :
        report ? "重新分析" : useTwo ? "发送给两个模型" : "发送给模型";
    }
  }

  function selectMode(mode) {
    $("researchTask").value = MODES[mode];
    for (const item of $("researchModes").children) {
      item.setAttribute("aria-pressed", String(item.dataset.mode === mode));
    }
  }

  async function loadTabs() {
    const version = ++generation;
    tabs = [];
    pages = [];
    resetReport();
    picker.hidden = false;
    review.hidden = true;
    $("sourcePreview").replaceChildren();
    $("sourceFilter").value = "";
    const sourceList = $("sourceList");
    sourceList.replaceChildren();
    status.textContent = "正在查找可用网页…";
    updateAction();
    try {
      const [available, rules] = await Promise.all([
        chrome.tabs.query({ currentWindow: true }), loadSiteRules()
      ]);
      if (version !== generation) return;
      for (const tab of available.filter(item => eligibleSource(item, rules))) {
        const row = node("label", "desk-item");
        const box = node("input", "");
        box.type = "checkbox";
        box.checked = Boolean(tab.active);
        const copy = node("span", "desk-pick");
        copy.append(node("strong", "", tab.title || tab.url), node("span", "", new URL(tab.url).host));
        row.append(box, copy);
        tabs.push({ tab, row, box });
        box.onchange = () => {
          const excess = tabs.filter(t => t.box.checked).length > MAX_SOURCES;
          if (excess) box.checked = false;
          status.textContent = excess ? "一次最多选择 6 个网页。" : "";
          updateAction();
        };
        sourceList.append(row);
      }
      status.textContent = tabs.length ? "" : "请先在当前窗口打开普通网页，再点刷新。";
      updateAction();
    } catch {
      if (version === generation) status.textContent = "标签页读取失败，请刷新重试。";
    }
  }

  function renderPreview() {
    picker.hidden = true;
    review.hidden = false;
    const fields = $("sourcePreview");
    fields.replaceChildren();
    pages.forEach((page, i) => {
      const details = node("details", "desk-source");
      const title = node("summary", "", "[" + (i + 1) + "] " + page.title);
      const excerpt = node("textarea", "desk-input");
      excerpt.maxLength = MAX_EXCERPT;
      excerpt.rows = 6;
      excerpt.value = page.text;
      excerpt.setAttribute("aria-label", "来源 " + (i + 1) + " 正文");
      excerpt.oninput = () => { page.text = excerpt.value; };
      details.append(title, node("p", "desk-hint", page.host + (page.truncated ? " · 原文已截取" : "")), excerpt);
      fields.append(details);
    });
    const target = settings();
    const receiver = isConfigured(target) ?
      target.model + " · " + new URL(target.baseUrl).host : "待配置模型";
    $("researchPrivacy").textContent = "展开可删改摘录。发送时将分析要求、标题、域名和摘录交给 " +
      receiver + "。每页最多 6,000 字符，本次分析只读。";
    if (!$("researchTask").value) selectMode("compare");
  }

  async function analyze(signal) {
    const task = $("researchTask").value.trim();
    if (!task || pages.some(page => !page.text.trim())) throw new Error("请补全分析要求和每页摘录。");
    const primary = { ...settings() };
    const secondary = $("otherModel").closest("details").open ? $("otherModel").value.trim() : "";
    if (secondary === primary.model) throw new Error("请填写不同的第二模型 ID。");
    const models = secondary ? [primary.model, secondary] : [primary.model];
    const rules = await loadSiteRules();
    signal.throwIfAborted();
    if (pages.some(page => getSiteRule(rules, siteFromUrl(page.url)) === "block")) {
      throw new Error("来源权限已变化，请重新选择网页。");
    }
    const messages = researchMessages(task, pages);
    const boxes = models.map(model => {
      const block = node("section", "desk-answer");
      const body = node("div", "desk-stream", "等待回答…");
      block.append(node("strong", "", model), body);
      output.append(block);
      return body;
    });
    status.textContent = "正在分析 " + pages.length + " 个来源…";
    boxes[0].parentElement.scrollIntoView({ block: "nearest" });
    const results = await Promise.allSettled(models.map(async (model, i) => {
      const answer = await streamChatCompletion({
        settings: { ...primary, model }, messages, signal,
        onDelta(text) { if (!signal.aborted) boxes[i].textContent = text; }
      });
      if (!answer.content?.trim()) throw new Error("模型未返回正文");
      boxes[i].replaceChildren(renderMarkdown(answer.content));
      return { model, text: answer.content };
    }));
    signal.throwIfAborted();
    const answers = [];
    results.forEach((result, i) => {
      if (result.status === "fulfilled") answers.push(result.value);
      else boxes[i].textContent = result.reason?.message || "请求失败，请检查模型配置。";
    });
    if (answers.length) {
      report = reportMarkdown(task, pages, answers);
      $("exportReport").hidden = false;
    }
    status.textContent = "收到 " + answers.length + "/" + models.length + " 份报告。请按来源编号核对结论。";
    output.scrollIntoView({ block: "start" });
  }

  function lock(locked) {
    for (const input of dialog.querySelectorAll("input, textarea, button:not(#deskAction, #closeDesk)")) {
      input.disabled = locked;
    }
    updateAction();
  }

  async function run() {
    if (panel === "templates") return editTemplate();
    if (controller) {
      controller.abort();
      return;
    }
    if (picker.hidden && !isConfigured(settings())) {
      dialog.close();
      openSettings();
      return;
    }
    const operation = new AbortController();
    controller = operation;
    lock(true);
    resetReport();
    try {
      if (!picker.hidden) {
        status.textContent = "正在本地提取正文…";
        const selected = tabs.filter(entry => entry.box.checked).map(entry => entry.tab);
        const rules = await loadSiteRules();
        operation.signal.throwIfAborted();
        const collected = await collectSources(selected, rules, operation.signal);
        pages = collected.pages;
        status.textContent = collected.failed.length ?
          "以下页面未能读取，可重选后再试：" + collected.failed.join("、") : "";
        if (pages.length) renderPreview();
      } else {
        await analyze(operation.signal);
      }
    } catch (error) {
      if (controller === operation) {
        status.textContent = operation.signal.aborted ? "已停止。" : error.message;
      }
    } finally {
      if (controller === operation) {
        controller = null;
        lock(false);
      }
    }
  }

  async function open(name) {
    if (isBusy()) return toast("请先停止或等待当前任务完成。");
    if (name === "workflows") return openWorkflows();
    panel = name;
    const research = name === "research";
    $("deskTitle").textContent = research ? "多页对比" : "任务模板";
    $("researchPane").hidden = !research;
    $("templatesPane").hidden = research;
    status.textContent = "";
    lock(false);
    dialog.showModal();
    if (research) return loadTabs();
    const version = ++generation;
    list.replaceChildren();
    editor.hidden = true;
    action.hidden = true;
    try {
      const data = await chrome.storage.local.get(TEMPLATE_KEY);
      if (version !== generation) return;
      templates = data[TEMPLATE_KEY] || [];
      showTemplates();
    } catch {
      if (version === generation) status.textContent = "暂时无法读取本机模板。";
    }
  }

  $("workbenchBar").onclick = event => {
    const entry = event.target.closest("[data-desk]");
    if (entry) open(entry.dataset.desk);
  };
  $("closeDesk").onclick = () => dialog.close();
  dialog.addEventListener("close", clearDesk);
  $("cancelTemplate").onclick = showTemplates;
  $("changeSources").onclick = loadTabs;
  $("refreshSources").onclick = loadTabs;
  $("sourceFilter").oninput = event => {
    const query = event.target.value.trim().toLowerCase();
    for (const { row } of tabs) row.hidden = !row.textContent.toLowerCase().includes(query);
  };
  $("researchModes").onclick = event => {
    const mode = event.target.dataset.mode;
    if (mode) {
      selectMode(mode);
      resetReport();
      updateAction();
    }
  };
  $("researchReview").addEventListener("input", () => {
    resetReport();
    updateAction();
  });
  $("otherModel").closest("details").ontoggle = updateAction;
  $("exportCsv").onclick = () => downloadText(sourceCsv(pages), "PagePilot-sources.csv", "text/csv");
  $("exportReport").onclick = () => downloadText(report, "PagePilot-report.md");
  action.onclick = run;
  return open;
}
