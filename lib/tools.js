/**
 * Browser tools exposed to the model.
 *
 * Every tool returns a short user-facing summary plus a text payload that is
 * appended to the model conversation. Chrome APIs live here so the agent loop
 * stays independent from the page implementation.
 */

import {
  BUILTIN_SKILLS,
  classifyPage,
  formatPageInsight,
  formatSkillCatalog,
  formatSkillDetail,
  recommendSkills,
  skillById
} from "./skills.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const TOOL_META = {
  read_page: { label: "读取页面", icon: "eye" },
  click_element: { label: "点击元素", icon: "cursor" },
  type_text: { label: "输入文字", icon: "keyboard" },
  select_option: { label: "选择选项", icon: "list" },
  press_key: { label: "按键", icon: "keyboard" },
  scroll_page: { label: "滚动页面", icon: "scroll" },
  navigate: { label: "打开网址", icon: "globe" },
  go_back: { label: "返回上一页", icon: "back" },
  list_tabs: { label: "查看标签页", icon: "tabs" },
  switch_tab: { label: "切换标签页", icon: "tabs" },
  open_tab: { label: "新建标签页", icon: "plus" },
  wait: { label: "等待", icon: "clock" },
  wait_for: { label: "等待页面条件", icon: "clock" },
  inspect_control: { label: "检查控件", icon: "search" },
  list_skills: { label: "查看技能", icon: "list" },
  load_skill: { label: "加载技能", icon: "spark" }
};

export const TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "read_page",
      description:
        "读取当前活动标签页，返回标题、URL、正文、滚动位置以及带 element_id 的可交互元素。会等待短暂加载并返回 ready/stable；不稳定时不要点击。会把 cursor:pointer 但没有语义角色的自定义控件标成 clickable，并给出 control_type/context/strategies。element_id 在同一页面会复用，但只对最新快照中列出的元素有效；页面重渲染后可能失效。",
      parameters: {
        type: "object",
        properties: {
          include_text: {
            type: "boolean",
            description: "是否返回页面正文，默认 true。只需要找元素时可以设为 false。"
          },
          query: {
            type: "string",
            description:
              "可选。按文字过滤可交互元素，并只返回正文中与查询相关的片段。适合在长页面中定位内容。"
          },
          max_text_chars: {
            type: "integer",
            description: "正文最大字符数，500-20000，默认 9000。",
            minimum: 500,
            maximum: 20000
          },
          max_elements: {
            type: "integer",
            description: "最多返回的可交互元素数量，10-320，默认 240。",
            minimum: 10,
            maximum: 320
          }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "inspect_control",
      description:
        "检查一个未命名、自定义或行为不确定的控件，返回控件类型、上下文、状态、可用操作和建议策略；不执行点击。遇到陌生控件先调用一次，再决定 click/select/type，避免反复 read_page 猜。",
      parameters: {
        type: "object",
        properties: {
          element_id: {
            type: "string",
            description: "要检查的 element_id。"
          }
        },
        required: ["element_id"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "wait_for",
      description:
        "等待页面正文出现指定文字，适合等待加载、弹层或联动配置完成。不要用连续 read_page 轮询；先 wait_for 一次，再 read_page。",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "要等待出现的页面文字。"
          },
          timeout_ms: {
            type: "integer",
            description: "超时时间，500-15000 毫秒，默认 4000。",
            minimum: 500,
            maximum: 15000
          }
        },
        required: ["text"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "click_element",
      description:
        "点击最近一次 read_page 返回的元素。未命名/自定义控件会自动尝试 pointer、DOM、键盘等策略并返回 state_changed/attempts；state_changed=false 时不要连续重复点击，改用 inspect_control 或 wait_for。",
      parameters: {
        type: "object",
        properties: {
          element_id: {
            type: "string",
            description: "read_page 返回的 element_id，例如 e12。"
          }
        },
        required: ["element_id"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "type_text",
      description:
        "在输入框、文本域或可编辑区域输入文字。默认覆盖原内容。submit=true 会尝试提交所在表单。",
      parameters: {
        type: "object",
        properties: {
          element_id: {
            type: "string",
            description: "输入框的 element_id。"
          },
          text: {
            type: "string",
            description: "要输入的完整文字。"
          },
          clear: {
            type: "boolean",
            description: "是否先清空原内容，默认 true。"
          },
          submit: {
            type: "boolean",
            description: "输入后是否尝试提交表单，默认 false。"
          }
        },
        required: ["element_id", "text"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "select_option",
      description:
        "选择下拉选项，按可见文字或 value 匹配。支持原生 select，也支持飞书式自定义下拉（显示“请选择选项”或当前值的控件）；element_id 指向下拉控件本身，不要指向隐藏的选项。",
      parameters: {
        type: "object",
        properties: {
          element_id: {
            type: "string",
            description: "下拉控件本身的 element_id（不是隐藏选项）。"
          },
          option: {
            type: "string",
            description: "要选择的选项文字或 value。"
          }
        },
        required: ["element_id", "option"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "press_key",
      description:
        "向当前焦点发送按键。Tab 会真实移动焦点，Space 会激活按钮/勾选框/自定义选项，方向键可切换单选项。不要用它输入普通文字，输入文字请用 type_text。",
      parameters: {
        type: "object",
        properties: {
          key: {
            type: "string",
            enum: [
              "Enter",
              "Escape",
              "Tab",
              "ArrowUp",
              "ArrowDown",
              "ArrowLeft",
              "ArrowRight",
              "Backspace",
              "Delete",
              "Home",
              "End",
              "PageUp",
              "PageDown",
              " ",
              "Space"
            ],
            description: "要发送的按键。"
          }
        },
        required: ["key"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "scroll_page",
      description: "滚动当前页面或页面内最大的滚动容器（如飞书表单内容区）。会自动选择可滚动的内容区域；滚动后应 read_page 获取新区域的元素。",
      parameters: {
        type: "object",
        properties: {
          direction: {
            type: "string",
            enum: ["down", "up", "top", "bottom"],
            description: "滚动方向。"
          },
          amount: {
            type: "integer",
            description: "向下或向上滚动的像素数，默认约一屏。",
            minimum: 100,
            maximum: 6000
          }
        },
        required: ["direction"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "navigate",
      description:
        "让当前活动标签页打开一个完整 URL（必须包含 http:// 或 https://）。仅在需要访问新网址时使用。",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "完整的 http(s) URL。"
          }
        },
        required: ["url"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "go_back",
      description: "让当前活动标签页返回浏览历史中的上一页。",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "list_tabs",
      description:
        "列出当前浏览器窗口中的标签页及 tab_id。只在用户要求整理、查看或切换标签页时使用。",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "switch_tab",
      description: "切换到当前窗口中指定的标签页。切换后应 read_page 观察新页面。",
      parameters: {
        type: "object",
        properties: {
          tab_id: {
            type: "integer",
            description: "list_tabs 返回的 tab_id。"
          }
        },
        required: ["tab_id"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "open_tab",
      description: "在新标签页中打开一个 URL，并将其设为活动标签页。",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "要打开的完整 http(s) URL。"
          }
        },
        required: ["url"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "wait",
      description:
        "短暂等待页面加载或异步更新（0.2-5 秒）。适合点击后等待数据出现；之后仍需 read_page 确认。",
      parameters: {
        type: "object",
        properties: {
          seconds: {
            type: "number",
            description: "等待秒数，0.2-5。",
            minimum: 0.2,
            maximum: 5
          }
        },
        required: ["seconds"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "list_skills",
      description:
        "列出可用技能及其适用页面类型。页面画像没有推荐、或想换一种处理流程时使用。技能是操作 playbook，不是权限工具。",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "load_skill",
      description:
        "加载一个技能的完整操作流程和约束。先根据 read_page 的页面画像判断页面类型，再选择匹配技能；不要为了用技能而强行套用。加载技能不会绕过网站权限或敏感操作确认。",
      parameters: {
        type: "object",
        properties: {
          skill_id: {
            type: "string",
            description: "技能 id，例如 form_fill；来自页面画像建议或 list_skills。"
          }
        },
        required: ["skill_id"],
        additionalProperties: false
      }
    }
  }
];

function clean(value, max = 200) {
  if (value == null) return "";
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
}

function normalizeUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("没有提供 URL。");

  let candidate = raw;
  if (candidate.startsWith("//")) candidate = `https:${candidate}`;
  else if (/^[\w.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("URL 格式不正确，请提供完整的 http(s) 地址。");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("只能打开 http(s) 网页，不能打开浏览器内部页面或本地文件。");
  }

  return url.href;
}

function isRestrictedPage(tab) {
  const url = tab?.url || tab?.pendingUrl || "";
  if (!url) return { restricted: true, reason: "当前没有可读取的页面。" };

  if (
    /^(chrome|edge|brave|opera|vivaldi|about|devtools|view-source|chrome-extension|moz-extension):/i.test(
      url
    )
  ) {
    return {
      restricted: true,
      reason:
        "Chrome 内部页面（如 chrome://、新标签页或扩展页面）不允许扩展读取。请切换到普通网页。"
    };
  }

  if (
    /^https?:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(
      url
    )
  ) {
    return {
      restricted: true,
      reason:
        "Chrome 网上应用店禁止扩展注入脚本，无法读取或操作该页面。"
    };
  }

  if (/^https?:\/\/docs\.google\.com\/.*\/pdf/i.test(url)) {
    return {
      restricted: true,
      reason:
        "该 PDF 预览页可能无法注入脚本。可以尝试下载后用其他方式阅读。"
    };
  }

  if (/^file:/i.test(url)) {
    return {
      restricted: false,
      reason:
        "本地文件只有在扩展的「允许访问文件网址」打开后才能读取；若失败请切换普通网页。"
    };
  }

  return { restricted: false };
}

function textExcerpt(text, query, limit = 2200) {
  if (!text || !query) return "";
  const lowerText = text.toLowerCase();
  const lowerQuery = String(query).toLowerCase();
  const index = lowerText.indexOf(lowerQuery);
  if (index < 0) return "";

  const start = Math.max(0, index - Math.floor(limit * 0.35));
  const end = Math.min(text.length, start + limit);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

function formatSelectOptions(options) {
  if (!Array.isArray(options) || !options.length) return "";
  return options
    .slice(0, 12)
    .map((option) => {
      const label = clean(option.label || option.value, 50);
      return option.selected ? `*${label}*` : label;
    })
    .join(" | ");
}

function formatSnapshot(snapshot, query, pageInsight = "") {
  const lines = [];
  lines.push(`[页面] ${snapshot.title || "(无标题)"}`);
  lines.push(`[URL] ${snapshot.url}`);
  lines.push(
    `[状态] ${snapshot.ready_state} · ${
      snapshot.ready === false ? "页面仍在加载" : "页面已就绪"
    }${snapshot.stable === false ? "（DOM 仍在变化）" : ""} · 元素 ${
      snapshot.element_count ?? snapshot.elements.length
    } 个 · 页面滚动 ${snapshot.viewport.scroll_y}/${snapshot.viewport.page_height}px · 视口 ${snapshot.viewport.width}×${snapshot.viewport.height}`
  );

  if (snapshot.scroll_containers?.length) {
    lines.push(
      `[内容滚动区] ${snapshot.scroll_containers
        .map(
          (container) =>
            `「${clean(container.name, 60)}」${container.scroll_y}/${container.page_height}px${
              container.at_bottom ? "（已到底）" : ""
            }`
        )
        .join(" · ")}`
    );
  }

  if (pageInsight) {
    lines.push("");
    lines.push(pageInsight);
  }

  if (snapshot.headings?.length) {
    lines.push(
      `[标题结构] ${snapshot.headings
        .map((heading) => `H${heading.level} ${heading.text}`)
        .join(" / ")}`
    );
  }

  if (snapshot.text) {
    const excerpt = textExcerpt(snapshot.text.text, query);
    const body = excerpt || snapshot.text.text;
    if (body) {
      lines.push("");
      lines.push(query ? "[正文片段]" : "[正文]");
      lines.push(body);
      if (snapshot.text.truncated && !excerpt) {
        lines.push(
          `…（正文已截断，共 ${snapshot.text.totalChars} 字符；可用 query 或滚动后重读）`
        );
      }
    } else {
      lines.push("[正文] （无可提取文字，可能是图片、视频或画布页面）");
    }
  }

  lines.push("");
  lines.push(
    "[可交互元素] element_id 在最新快照中有效；同一元素跨读取会复用编号："
  );
  if (!snapshot.elements.length) {
    lines.push(
      query
        ? `没有找到与「${query}」匹配的可交互元素。`
        : "没有找到可见的可交互元素。"
    );
  } else {
    for (const element of snapshot.elements) {
      const details = [];
      if (element.type) details.push(`type=${element.type}`);
      if (element.placeholder) details.push(`placeholder="${element.placeholder}"`);
      if (element.value && element.type !== "password") {
        details.push(`value="${clean(element.value, 80)}"`);
      }
      if (element.checked != null) details.push(`checked=${element.checked}`);
      if (element.required) details.push("required");
      if (element.readonly) details.push("readonly");
      if (element.invalid) details.push("invalid");
      if (element.autocomplete) details.push(`autocomplete=${element.autocomplete}`);
      if (element.disabled) details.push("disabled");
      if (element.expanded) details.push(`expanded=${element.expanded}`);
      if (element.href) details.push(`href=${clean(element.href, 150)}`);
      if (element.context) details.push(`context="${clean(element.context, 80)}"`);
      if (element.heuristic) details.push("clickable");
      if (element.control_type) details.push(`control=${element.control_type}`);
      if (element.suggested_strategies?.length) {
        details.push(`try=${element.suggested_strategies.join("/")}`);
      }
      if (element.nearby_text) {
        details.push(`nearby="${clean(element.nearby_text, 90)}"`);
      }
      if (element.options?.length) {
        details.push(`options="${formatSelectOptions(element.options)}"`);
      }

      lines.push(
        `- ${element.id} [${element.role}] "${clean(element.name, 100)}"${
          details.length ? ` ${details.join(" ")}` : ""
        }`
      );
    }
  }

  if (snapshot.elements_truncated) {
    lines.push(
      `（仅显示前 ${snapshot.elements.length} 个元素，共 ${snapshot.total_elements} 个；可用 query 定位或滚动后重读）`
    );
  }

  if (snapshot.iframes?.length) {
    lines.push("");
    lines.push(
      `[嵌入框] ${snapshot.iframes
        .map((frame) => `${frame.title || "iframe"}: ${frame.src}`)
        .join(" | ")}`
    );
    lines.push(
      "（当前只读取主文档；跨域 iframe 或 closed Shadow DOM 内部元素不可达。若正文与元素明显不匹配，不要盲点，向用户说明限制。）"
    );
  }

  return lines.join("\n");
}

function formatControlCard(target) {
  if (!target) return "[控件] 没有返回控件信息。";
  const lines = [
    `[控件] ${target.element_id || ""} [${target.control_type || target.role || "unknown"}] "${clean(target.name, 100)}"`,
    `[标签] ${clean(target.context || "无", 100)}`,
    `[附近] ${clean(target.nearby_text || "无", 160)}`,
    `[状态] disabled=${target.state?.disabled} expanded=${target.state?.expanded ?? "-"} selected=${target.state?.selected ?? "-"} checked=${target.state?.checked ?? "-"} value="${clean(target.state?.value || "", 80)}"`,
    `[可用操作] ${(target.affordances || []).join(" / ") || "inspect"}`,
    `[建议策略] ${(target.suggested_strategies || []).join(" → ") || "inspect"}`,
    `[区域] ${target.rect ? `${target.rect.x},${target.rect.y} ${target.rect.width}×${target.rect.height}` : "未知"}${target.shadow ? " · open shadow" : ""}`
  ];
  return lines.join("\n");
}

async function withTimeout(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class BrowserTools {
  constructor() {
    this.windowId = null;
    this.skills = [...BUILTIN_SKILLS];
  }

  setSkills(skills) {
    this.skills =
      Array.isArray(skills) && skills.length ? [...skills] : [...BUILTIN_SKILLS];
  }

  async getActiveTab() {
    let tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tabs.length) {
      tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    }
    if (!tabs.length) {
      throw new Error("找不到活动标签页。请先打开一个普通网页。");
    }
    const tab = tabs[0];
    if (tab.windowId != null) this.windowId = tab.windowId;
    return tab;
  }

  async getPageContext() {
    const tab = await this.getActiveTab();
    const access = isRestrictedPage(tab);
    return {
      tabId: tab.id,
      windowId: tab.windowId,
      title: tab.title || "",
      url: tab.url || "",
      favIconUrl: tab.favIconUrl || "",
      status: tab.status || "",
      accessible: !access.restricted,
      note: access.reason || ""
    };
  }

  async ensureContentScript(tab) {
    const access = isRestrictedPage(tab);
    if (access.restricted) throw new Error(access.reason);

    const ping = () =>
      withTimeout(
        chrome.tabs.sendMessage(tab.id, { type: "PP_CMD", command: "ping" }),
        1200,
        "页面脚本未响应"
      );

    try {
      const result = await ping();
      if (result?.ok) return;
    } catch {
      // Content scripts from before the extension was installed need a nudge.
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"]
      });
    } catch (error) {
      const message = String(error?.message || error);
      if (/cannot access|missing host permission|The extensions gallery/i.test(message)) {
        throw new Error(
          "无法访问当前页面。Chrome 内部页面、应用商店和部分受保护页面不允许扩展注入脚本。"
        );
      }
      throw new Error(`注入页面脚本失败：${message}`);
    }

    await sleep(100);
    const result = await ping();
    if (!result?.ok) {
      throw new Error("页面脚本已注入但没有响应，请刷新页面后再试。");
    }
  }

  async sendToTab(tab, command, args = {}) {
    await this.ensureContentScript(tab);
    const response = await withTimeout(
      chrome.tabs.sendMessage(tab.id, {
        type: "PP_CMD",
        command,
        args
      }),
      20000,
      "页面操作超时。页面可能正忙或已跳转。"
    );

    if (!response) throw new Error("页面没有返回结果。");
    if (!response.ok) {
      const error = new Error(response.error || "页面操作失败。");
      error.code = response.code;
      throw error;
    }
    return response;
  }

  /**
   * Read-only target metadata used by the approval guard. It never clicks or
   * types; a failure simply means the policy cannot classify the target.
   */
  async previewAction(name, args = {}) {
    if (!["click_element", "type_text", "select_option"].includes(name)) {
      return null;
    }
    if (!args.element_id) return null;

    try {
      const tab = await this.getActiveTab();
      const response = await this.sendToTab(tab, "inspect", {
        element_id: args.element_id
      });
      return response;
    } catch (error) {
      return {
        ok: false,
        error: error?.message || String(error)
      };
    }
  }

  async waitForTabLoad(tabId, timeout = 12000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === "complete") {
          await sleep(250);
          return tab;
        }
      } catch {
        return null;
      }
      await sleep(200);
    }

    try {
      return await chrome.tabs.get(tabId);
    } catch {
      return null;
    }
  }

  async activeTabAfterAction() {
    try {
      await sleep(180);
      return await this.getActiveTab();
    } catch {
      return null;
    }
  }

  async readPage(args, tab) {
    if (tab.status === "loading") {
      tab = (await this.waitForTabLoad(tab.id, 8000)) || tab;
    }

    const snapshot = await this.sendToTab(tab, "snapshot", {
      include_text: args.include_text !== false,
      query: typeof args.query === "string" ? args.query : "",
      max_text_chars: args.max_text_chars,
      max_elements: args.max_elements
    });

    const profile = classifyPage(snapshot);
    const corpus = `${snapshot.title || ""} ${snapshot.text?.text || ""}`.toLowerCase();
    const recommendations = recommendSkills(
      profile,
      this.skills,
      corpus,
      3
    );
    const pageInsight = formatPageInsight(profile, recommendations);
    const text = formatSnapshot(snapshot, clean(args.query, 120), pageInsight);
    const count = snapshot.elements.length;
    const pageName = clean(snapshot.title, 60) || "当前页面";

    return {
      ok: true,
      summary: `${pageName} · ${profile.primary.label} · ${count} 个可交互元素`,
      modelText: text,
      detail: {
        title: snapshot.title,
        url: snapshot.url,
        elements: count,
        element_count: snapshot.element_count ?? count,
        ready: snapshot.ready !== false,
        stable: snapshot.stable !== false,
        dom_version: snapshot.dom_version || 0,
        text_chars: snapshot.text?.text?.length || 0,
        pageProfile: {
          type: profile.primary.type,
          label: profile.primary.label,
          confidence: profile.primary.confidence,
          reasons: profile.primary.reasons,
          candidates: profile.candidates
        },
        recommendations
      }
    };
  }

  async execute(name, args = {}) {
    const started = performance.now();

    try {
      let result;

      switch (name) {
        case "list_skills": {
          result = {
            ok: true,
            summary: `共 ${this.skills.length} 个技能`,
            modelText: formatSkillCatalog(this.skills),
            detail: {
              count: this.skills.length,
              skills: this.skills.map((skill) => ({
                id: skill.id,
                name: skill.name,
                pageTypes: skill.pageTypes,
                source: skill.source
              }))
            }
          };
          break;
        }

        case "load_skill": {
          const skillId = clean(args.skill_id, 50);
          if (!skillId) throw new Error("缺少 skill_id。");
          const skill = skillById(this.skills, skillId);
          if (!skill) {
            throw new Error(
              `找不到技能「${skillId}」。可先调用 list_skills 查看可用技能。`
            );
          }
          result = {
            ok: true,
            summary: `已加载「${skill.name}」技能`,
            modelText: formatSkillDetail(skill),
            detail: {
              skillId: skill.id,
              name: skill.name,
              icon: skill.icon,
              source: skill.source,
              pageTypes: skill.pageTypes
            }
          };
          break;
        }

        case "read_page": {
          const tab = await this.getActiveTab();
          result = await this.readPage(args, tab);
          break;
        }

        case "inspect_control": {
          if (!args.element_id) throw new Error("缺少 element_id。");
          const tab = await this.getActiveTab();
          const response = await this.sendToTab(tab, "inspect", {
            element_id: args.element_id
          });
          result = {
            ok: true,
            summary: `已检查控件 ${args.element_id}`,
            modelText: formatControlCard(response.target),
            detail: response
          };
          break;
        }

        case "wait_for": {
          const text = clean(args.text, 200);
          if (!text) throw new Error("缺少要等待的文字。");
          const tab = await this.getActiveTab();
          const response = await this.sendToTab(tab, "wait_for", {
            text,
            timeout_ms: args.timeout_ms
          });
          result = {
            ok: true,
            summary: `已等到「${text}」`,
            modelText: `已等到页面出现「${text}」，用时 ${response.elapsed_ms}ms。请重新 read_page 确认元素。`,
            detail: response
          };
          break;
        }

        case "click_element": {
          if (!args.element_id) throw new Error("缺少 element_id。");
          const tab = await this.getActiveTab();
          const response = await this.sendToTab(tab, "click", {
            element_id: args.element_id
          });
          const current = await this.activeTabAfterAction();
          result = {
            ok: true,
            summary: response.name
              ? `已点击「${clean(response.name, 60)}」`
              : `已点击 ${args.element_id}`,
            modelText: `${response.message}\n当前 URL: ${
              current?.url || response.url || tab.url
            }\n${response.note || ""}`,
            detail: response
          };
          break;
        }

        case "type_text": {
          if (!args.element_id) throw new Error("缺少 element_id。");
          if (typeof args.text !== "string") throw new Error("缺少要输入的文字。");
          const tab = await this.getActiveTab();
          const response = await this.sendToTab(tab, "type_text", {
            element_id: args.element_id,
            text: args.text,
            clear: args.clear !== false,
            submit: Boolean(args.submit)
          });
          result = {
            ok: true,
            summary: response.sensitive
              ? "已填写密码字段"
              : `已输入 ${response.typed_length} 个字符${
                  response.submitted ? "并提交" : ""
                }`,
            modelText: response.message,
            detail: {
              element_id: response.element_id,
              name: response.name,
              typed_length: response.typed_length,
              submitted: response.submitted,
              verified: response.verified,
              sensitive: response.sensitive
            }
          };
          break;
        }

        case "select_option": {
          if (!args.element_id) throw new Error("缺少 element_id。");
          if (!args.option) throw new Error("缺少选项文字。");
          const tab = await this.getActiveTab();
          const response = await this.sendToTab(tab, "select_option", {
            element_id: args.element_id,
            option: args.option
          });
          result = {
            ok: true,
            summary: `已选择「${clean(response.option, 50)}」`,
            modelText: response.message,
            detail: response
          };
          break;
        }

        case "press_key": {
          const tab = await this.getActiveTab();
          const response = await this.sendToTab(tab, "press_key", {
            key: args.key
          });
          result = {
            ok: true,
            summary: `已发送 ${args.key}`,
            modelText: response.message,
            detail: response
          };
          break;
        }

        case "scroll_page": {
          const tab = await this.getActiveTab();
          const response = await this.sendToTab(tab, "scroll", {
            direction: args.direction,
            amount: args.amount
          });
          result = {
            ok: true,
            summary: response.message,
            modelText: `${response.message} ${
              response.target === "container"
                ? `内容区「${response.container_name}」`
                : "页面"
            }滚动 ${response.scroll_y} / ${Math.max(
              0,
              response.page_height - response.viewport_height
            )}px${response.at_bottom ? "（已到底部）" : ""}${
              response.target === "container"
                ? `；window.scrollY=${response.window_scroll_y}`
                : ""
            }`,
            detail: response
          };
          break;
        }

        case "navigate": {
          const url = normalizeUrl(args.url);
          const tab = await this.getActiveTab();
          await chrome.tabs.update(tab.id, { url });
          const loaded = await this.waitForTabLoad(tab.id, 15000);
          result = {
            ok: true,
            summary: `已打开 ${clean(new URL(url).hostname, 50)}`,
            modelText: `已导航到 ${url}\n页面标题: ${
              loaded?.title || "(加载中或未获取)"
            }\n请调用 read_page 查看页面内容。`,
            detail: { url, title: loaded?.title || "" }
          };
          break;
        }

        case "go_back": {
          const tab = await this.getActiveTab();
          if (tab.id == null) throw new Error("找不到当前标签页。");
          await chrome.tabs.goBack(tab.id);
          const loaded = await this.waitForTabLoad(tab.id, 10000);
          result = {
            ok: true,
            summary: "已返回上一页",
            modelText: `已返回上一页。当前 URL: ${loaded?.url || ""}\n标题: ${
              loaded?.title || ""
            }\n请调用 read_page 确认页面内容。`,
            detail: { url: loaded?.url || "" }
          };
          break;
        }

        case "list_tabs": {
          const tab = await this.getActiveTab();
          const tabs = await chrome.tabs.query({ windowId: tab.windowId });
          const visibleTabs = tabs.slice(0, 40);
          result = {
            ok: true,
            summary: `当前窗口共 ${tabs.length} 个标签页`,
            modelText: [
              `当前窗口共 ${tabs.length} 个标签页：`,
              ...visibleTabs.map(
                (item) =>
                  `- tab_id=${item.id}${item.active ? " (当前)" : ""} "${clean(
                    item.title,
                    80
                  )}" ${clean(item.url, 180)}`
              ),
              tabs.length > visibleTabs.length
                ? `（仅显示前 ${visibleTabs.length} 个标签页）`
                : ""
            ]
              .filter(Boolean)
              .join("\n"),
            detail: { count: tabs.length }
          };
          break;
        }

        case "switch_tab": {
          const tabId = Number(args.tab_id);
          if (!Number.isInteger(tabId)) throw new Error("tab_id 必须是整数。");
          const target = await chrome.tabs.get(tabId);
          await chrome.tabs.update(tabId, { active: true });
          if (target.windowId != null) {
            await chrome.windows.update(target.windowId, { focused: true });
          }
          const loaded = await this.waitForTabLoad(tabId, 8000);
          result = {
            ok: true,
            summary: `已切换到「${clean(loaded?.title || target.title, 50)}」`,
            modelText: `已切换到 tab_id=${tabId}。\n标题: ${
              loaded?.title || target.title || ""
            }\nURL: ${loaded?.url || target.url || ""}\n请调用 read_page 查看页面。`,
            detail: { tab_id: tabId, title: loaded?.title || "" }
          };
          break;
        }

        case "open_tab": {
          const url = normalizeUrl(args.url);
          const tab = await chrome.tabs.create({ url, active: true });
          const loaded = await this.waitForTabLoad(tab.id, 15000);
          result = {
            ok: true,
            summary: `已新建标签页 ${clean(new URL(url).hostname, 50)}`,
            modelText: `已在新标签页打开 ${url}\n标题: ${
              loaded?.title || ""
            }\n请调用 read_page 查看页面。`,
            detail: { tab_id: tab.id, url, title: loaded?.title || "" }
          };
          break;
        }

        case "wait": {
          const seconds = Math.max(0.2, Math.min(Number(args.seconds) || 1, 5));
          await sleep(seconds * 1000);
          const tab = await this.getActiveTab();
          result = {
            ok: true,
            summary: `等待 ${seconds} 秒`,
            modelText: `已等待 ${seconds} 秒。当前页面「${clean(
              tab.title,
              80
            )}」状态：${tab.status || "unknown"}。需要时请 read_page 确认内容。`,
            detail: { seconds, title: tab.title || "" }
          };
          break;
        }

        default:
          throw new Error(`未知工具：${name}`);
      }

      return {
        ...result,
        ok: true,
        elapsed_ms: Math.round(performance.now() - started)
      };
    } catch (error) {
      const message = error?.message || String(error);
      return {
        ok: false,
        summary: message,
        modelText: `操作失败：${message}\n如果元素引用失效，请先 read_page；如果是页面限制，请向用户说明。不要重复相同的失败操作。`,
        detail: { error: message, code: error?.code || "" },
        elapsed_ms: Math.round(performance.now() - started)
      };
    }
  }
}
