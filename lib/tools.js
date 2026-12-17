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
import { MUTATING_TOOLS, navigationUrl, siteFromUrl } from "./policy.js";
import {
  evaluateChecks,
  formatContract,
  formatVerdict,
  normalizeCheck,
  normalizeContract
} from "./contract.js";
import {
  formatWorkflowDetail,
  formatWorkflowList,
  formatWorkflowRecommendations,
  induceWorkflow,
  markWorkflowUsed,
  matchWorkflows,
  mergeWorkflow,
  normalizeWorkflowList
} from "./workflows.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Action tools that can become workflow steps. */
const TRACE_ACTIONS = new Set([
  "click_element",
  "type_text",
  "select_option",
  "press_key"
]);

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
  load_skill: { label: "加载技能", icon: "spark" },
  define_task: { label: "定义完成条件", icon: "check" },
  check_task: { label: "校验任务", icon: "check" },
  list_workflows: { label: "查看工作流", icon: "spark" },
  load_workflow: { label: "加载工作流", icon: "spark" }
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
          },
          visual: {
            type: "boolean",
            description: "仅当控件作用确实不明确时设为 true。按用户的视觉设置辨别控件，图片不能授权操作。"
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
  },
  {
    type: "function",
    function: {
      name: "define_task",
      description:
        "在开始多步任务前，把“完成”定义成可验证的条件。goal 是一句话目标；checks 是 1-6 条对页面状态的断言，完成前必须调用 check_task 验证。校验只读取 URL、正文、字段值和控件，不执行代码；没有可验证条件的任务不应宣称完成。简单单步任务可以不定义。",
      parameters: {
        type: "object",
        properties: {
          goal: {
            type: "string",
            description: "一句话说明任务完成时应达到的状态。"
          },
          checks: {
            type: "array",
            minItems: 1,
            maxItems: 6,
            description:
              "完成条件。至少一项必须来自任务本身（例如成功提示、目标字段值、结果 URL），不要只用“URL 包含 http”这类恒真条件。",
            items: {
              type: "object",
              properties: {
                type: {
                  type: "string",
                  enum: [
                    "text_present",
                    "text_absent",
                    "url_contains",
                    "field_filled",
                    "field_equals",
                    "element_present",
                    "element_absent"
                  ],
                  description: "校验类型。"
                },
                value: {
                  type: "string",
                  description:
                    "text_* 用页面文字；url_contains 用 URL 片段；field_* 用字段名或标签；element_* 用控件名称。"
                },
                expected: {
                  type: "string",
                  description: "仅 field_equals 使用：字段应有的值。"
                },
                role: {
                  type: "string",
                  description: "仅 element_* 使用：可选的控件角色，如 button、textbox。"
                },
                label: {
                  type: "string",
                  description: "给用户看的简短说明。"
                }
              },
              required: ["type", "value"],
              additionalProperties: false
            }
          },
          max_steps: {
            type: "integer",
            description: "可选：预计最大操作步数，2-64。",
            minimum: 2,
            maximum: 64
          }
        },
        required: ["goal", "checks"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "check_task",
      description:
        "对当前页面执行任务契约里的校验，返回逐项 PASS/FAIL 和证据。只有全部通过才能说任务完成；未通过时按失败项继续操作、换定位方式，或向用户说明还缺什么。失败后不要直接给出“已完成”的总结。",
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
      name: "list_workflows",
      description:
        "列出本机保存的已验证工作流（站点、路径、步数、成功次数）。工作流来自之前通过 check_task 的任务，只是文本步骤，不是可执行脚本。",
      parameters: {
        type: "object",
        properties: {
          host: {
            type: "string",
            description: "可选：只看某个站点，例如 example.com。"
          }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "load_workflow",
      description:
        "加载一条已验证工作流的完整步骤和变量。read_page 的 [工作流记忆] 有匹配项时，先加载再按步骤执行；{{变量}} 需要用户提供或页面已有，不要编造。工作流不会绕过网站权限和敏感操作确认。",
      parameters: {
        type: "object",
        properties: {
          workflow_id: {
            type: "string",
            description: "工作流 id，例如 wf_1a2b3c4d。"
          }
        },
        required: ["workflow_id"],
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

  const candidate = navigationUrl(raw);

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

export function isRestrictedPage(tab) {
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

  for (const range of snapshot.month_ranges || []) {
    lines.push("[月份范围] " + range.layout + "。起始=" + (range.values[0] || "待核对") +
      "，结束=" + (range.values[1] || "待核对") + "。标记=" + (range.marked.join("、") || "未知") +
      "。按完整年月逐次点击月份格，每次重读。请勿直接输入，核对两端后再确定。");
  }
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
      if (element.month_part) details.push("month_part=" + element.month_part);
      if (element.month_marked) details.push("marked");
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

export function formatControlCard(target) {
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
  if (target.month_part) lines.push("[月份范围] " + target.month_part.layout + " · " + target.month_part.label +
    (target.month_part.marked ? " · 有选中标记" : " · 选中状态须读回核实"));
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
    /** Verified, reusable workflows (workflow memory). */
    this.workflows = [];
    /** Optional async sink so the panel can persist learned workflows. */
    this.workflowSink = null;
    this.resetEpisode();
  }

  resetEpisode() {
    this.initialChecks = null;
    this.actionCount = 0;
    this.observationOnly = false;
    this.contract = null;
    this.contractVerified = false;
    this.trace = [];
    this.traceFrozen = false;
    this.lastSnapshot = null;
    this.pageType = "unknown";
    this.goal = "";
  }

  setSkills(skills) {
    this.skills =
      Array.isArray(skills) && skills.length ? [...skills] : [...BUILTIN_SKILLS];
  }

  setWorkflows(workflows) {
    this.workflows = normalizeWorkflowList(workflows);
  }

  getWorkflows() {
    return this.workflows;
  }

  setWorkflowSink(sink) {
    this.workflowSink = typeof sink === "function" ? sink : null;
  }

  /**
   * Start a fresh episode. A continuation ("继续") keeps the contract and the
   * trace; a new task after a verified one starts clean.
   */
  beginEpisode(goalText = "") {
    const text = String(goalText || "").trim();
    const continuation = /^(继续|接着|往下|continue|go on|keep going)/i.test(text);
    if (!(continuation && this.contract)) {
      this.goal = clean(text, 300);
    }
    if (!this.contract || this.contractVerified) {
      this.contract = null;
      this.initialChecks = null;
      this.actionCount = 0;
      this.observationOnly = false;
      this.contractVerified = false;
      this.trace = [];
      this.traceFrozen = false;
    }
  }

  getContract() {
    return this.contract;
  }

  getTrace() {
    return this.trace;
  }

  async saveWorkflows(next) {
    this.workflows = normalizeWorkflowList(next);
    if (this.workflowSink) {
      await this.workflowSink(this.workflows);
    }
    return this.workflows;
  }

  /**
   * Turn the current verified episode into a workflow. Returns null when the
   * episode did not pass its contract, was too short, or produced nothing
   * reusable. Never stores typed values: only element descriptors and slots.
   */
  async learnFromTrace() {
    if (!this.contract || !this.contractVerified) return null;
    const candidate = induceWorkflow({
      goal: this.contract.goal,
      title: this.lastSnapshot?.title || "",
      url: this.trace[0]?.url || this.lastSnapshot?.url || "",
      pageType: this.pageType,
      checks: this.contract.checks,
      trace: this.trace
    });
    if (!candidate) return null;

    const before = this.workflows.length;
    const next = mergeWorkflow(this.workflows, candidate);
    await this.saveWorkflows(next);
    const stored = next.find((item) => item.id === candidate.id) || candidate;
    return {
      ...stored,
      merged: next.length === before && before > 0
    };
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

  async sendToTab(tab, command, args = {}, binding = null) {
    await this.ensureContentScript(tab);
    const response = await withTimeout(
      chrome.tabs.sendMessage(tab.id, {
        type: "PP_CMD",
        command,
        binding,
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
    if (!["click_element", "type_text", "select_option", "press_key", "inspect_control"].includes(name)) {
      return null;
    }
    if (!args.element_id && name !== "press_key") return null;

    try {
      const tab = await this.getActiveTab();
      const response = await this.sendToTab(tab, "inspect", {
        element_id: name === "press_key" ? "" : args.element_id,
        forApproval: true
      });
      return { ...response, tabId: tab.id };
    } catch (error) {
      return {
        ok: false,
        code: error?.code,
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
    this.lastSnapshot = snapshot;
    this.pageType = profile.primary.type;

    const workflowMatches = matchWorkflows(
      {
        url: snapshot.url,
        title: snapshot.title,
        pageType: profile.primary.type,
        goal: this.goal
      },
      this.workflows,
      3
    );
    const pageInsight = [
      formatPageInsight(profile, recommendations),
      this.workflows.length ? formatWorkflowRecommendations(workflowMatches) : ""
    ]
      .filter(Boolean)
      .join("\n\n");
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
        recommendations,
        workflowMatches: workflowMatches.map((item) => ({
          id: item.workflow.id,
          name: item.workflow.name,
          score: item.score,
          steps: item.workflow.steps.length,
          reasons: item.reasons
        }))
      }
    };
  }

  async execute(name, args = {}, binding = null) {
    const started = performance.now();

    try {
      let result;
      if (MUTATING_TOOLS.has(name) || name === "switch_tab" || name === "check_task") {
        // Later actions invalidate completion, but must never be appended to
        // the frozen workflow that originally satisfied the contract.
        this.contractVerified = false;
        this.observationOnly = false;
      }
      const actionTab = MUTATING_TOOLS.has(name) && (name !== "open_tab" || binding)
        ? await this.getActiveTab() : null;
      if (binding && actionTab &&
          (actionTab.id !== binding.tabId || actionTab.url !== binding.url)) {
        throw Object.assign(new Error("标签页或地址已变化，已停止操作。"), { code: "TARGET_CHANGED" });
      }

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

        case "define_task": {
          const contract = normalizeContract({
            goal: args.goal,
            checks: args.checks,
            max_steps: args.max_steps
          });
          const tab = await this.getActiveTab();
          const initial = await this.sendToTab(tab, "snapshot", {
            include_text: true, max_text_chars: 20000, max_elements: 320
          });
          this.lastSnapshot = initial;
          const baseline = evaluateChecks(initial, contract.checks);
          this.initialChecks = {
            site: siteFromUrl(initial.url),
            passed: baseline.passed,
            passedCount: baseline.passedCount,
            flags: baseline.results.map(check => check.passed)
          };
          this.actionCount = 0;
          this.observationOnly = false;
          this.contract = contract;
          this.contractVerified = false;
          this.trace = [];
          this.traceFrozen = false;
          this.goal = contract.goal;
          result = {
            ok: true,
            summary: `完成条件已定义（${contract.checks.length} 项校验）`,
            modelText: formatContract(contract) + (baseline.passed
              ? "\n注意：初始页面已满足全部条件。告知用户原有状态，不要重复提交或声称是本次操作完成的。"
              : "\n初始页面已满足 " + baseline.passedCount + "/" + baseline.total + " 项。"),
            detail: {
              baseline: this.initialChecks,
              goal: contract.goal,
              checks: contract.checks,
              max_steps: contract.max_steps
            }
          };
          break;
        }

        case "check_task": {
          if (!this.contract) {
            throw new Error(
              "还没有任务契约。多步任务开始前先调用 define_task(goal, checks)，再用 check_task 验证。"
            );
          }
          const tab = await this.getActiveTab();
          const snapshot = await this.sendToTab(tab, "snapshot", {
            include_text: true,
            max_text_chars: 20000,
            max_elements: 320
          });
          this.lastSnapshot = snapshot;
          const verdict = evaluateChecks(snapshot, this.contract.checks);
          const initial = this.initialChecks;
          // An already satisfied assertion or a change without any action is
          // evidence of page state only, not of a completed agent operation.
          this.observationOnly = verdict.passed && (!initial || initial.passed || !this.actionCount);
          this.contractVerified = verdict.passed && !this.observationOnly;
          const evidence = {
            source: "page_snapshot",
            site: siteFromUrl(snapshot.url),
            initial,
            actions: this.actionCount,
            observationOnly: this.observationOnly,
            newlySatisfied: verdict.results.flatMap((item, index) =>
              item.passed && initial?.flags[index] === false ? [index + 1] : [])
          };
          const note = this.observationOnly
            ? (initial?.passed ? "初始页面已满足条件" : "仅观察到页面状态") + "，未证明本次执行。"
            : "";
          // Learn the trajectory that satisfied the contract, not whatever the
          // model does after it.
          if (this.contractVerified) this.traceFrozen = true;
          result = {
            ok: true,
            summary: note || (verdict.passed
              ? `页面校验通过 ${verdict.passedCount}/${verdict.total}`
              : `校验未通过 ${verdict.passedCount}/${verdict.total}`),
            modelText: this.observationOnly
              ? note + "请告知用户现状，不要重复提交或声称由本次操作完成。"
              : formatVerdict(verdict) + "\n核验来自当前页面，不能单独证明服务端已保存。",
            detail: {
              passed: this.contractVerified,
              stateSatisfied: verdict.passed,
              evidence,
              total: verdict.total,
              passedCount: verdict.passedCount,
              results: verdict.results,
              goal: this.contract.goal
            }
          };
          break;
        }

        case "list_workflows": {
          const host = clean(args.host, 80).toLowerCase();
          const list = host
            ? this.workflows.filter((workflow) => workflow.host === host)
            : this.workflows;
          result = {
            ok: true,
            summary: `共 ${list.length} 条工作流`,
            modelText: formatWorkflowList(list),
            detail: {
              count: list.length,
              workflows: list.map((workflow) => ({
                id: workflow.id,
                name: workflow.name,
                host: workflow.host,
                steps: workflow.steps.length,
                success_count: workflow.success_count
              }))
            }
          };
          break;
        }

        case "load_workflow": {
          const workflowId = clean(args.workflow_id, 40);
          if (!workflowId) throw new Error("缺少 workflow_id。");
          const workflow = this.workflows.find(
            (item) => item.id === workflowId
          );
          if (!workflow) {
            throw new Error(
              `找不到工作流「${workflowId}」。可先调用 list_workflows 查看已保存的工作流。`
            );
          }
          const next = markWorkflowUsed(this.workflows, workflow.id);
          try {
            await this.saveWorkflows(next);
          } catch (error) {
            // A storage hiccup must not block the playbook the model asked for.
            console.warn("[PagePilot] Failed to persist workflow usage:", error);
          }
          result = {
            ok: true,
            summary: `已加载工作流「${workflow.name}」`,
            modelText: formatWorkflowDetail(workflow),
            detail: {
              workflowId: workflow.id,
              name: workflow.name,
              host: workflow.host,
              steps: workflow.steps.length,
              slots: workflow.slots
            }
          };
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
          const tab = actionTab;
          const response = await this.sendToTab(tab, "click", {
            element_id: args.element_id
          }, binding);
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
          const response = await this.sendToTab(actionTab, "type_text", {
            element_id: args.element_id,
            text: args.text,
            clear: args.clear !== false,
            submit: Boolean(args.submit)
          }, binding);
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
          const response = await this.sendToTab(actionTab, "select_option", {
            element_id: args.element_id,
            option: args.option
          }, binding);
          result = {
            ok: true,
            summary: `已选择「${clean(response.option, 50)}」`,
            modelText: response.message,
            detail: response
          };
          break;
        }

        case "press_key": {
          const response = await this.sendToTab(actionTab, "press_key", {
            key: args.key
          }, binding);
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
          const tab = actionTab;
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
          const tab = actionTab;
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
          const tab = await chrome.tabs.create({ url, active: true,
            ...(actionTab?.windowId != null ? {windowId: actionTab.windowId} : {}) });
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

      const finalResult = {
        ...result,
        ok: true,
        elapsed_ms: Math.round(performance.now() - started)
      };
      if (this.contract && MUTATING_TOOLS.has(name)) this.actionCount++;
      this._recordTrace(name, args, finalResult);
      return finalResult;
    } catch (error) {
      const message = error?.message || String(error);
      return {
        ok: false,
        blocked: error?.code === "TARGET_CHANGED",
        summary: message,
        modelText: `操作失败：${message}\n如果元素引用失效，请先 read_page；如果是页面限制，请向用户说明。不要重复相同的失败操作。`,
        detail: { error: message, code: error?.code || "" },
        elapsed_ms: Math.round(performance.now() - started)
      };
    }
  }

  /**
   * Record one successful action for later workflow induction. Typed text is
   * never stored; only the element descriptor and the action kind are kept.
   */
  _recordTrace(name, args, result) {
    if (this.traceFrozen) return;
    if (!TRACE_ACTIONS.has(name) || !result?.ok) return;
    const elementId = String(args?.element_id || "");
    const element = elementId
      ? this.lastSnapshot?.elements?.find((item) => item.id === elementId)
      : null;
    if (name === "press_key" && !element) return;

    const step = {
      name,
      ok: true,
      args:
        name === "select_option"
          ? { option: clean(args?.option, 60) }
          : name === "press_key"
            ? { key: clean(args?.key, 20) }
            : {},
      element: element
        ? {
            role: element.role,
            name: element.name,
            context: element.context,
            tag: element.tag,
            type: element.type,
            autocomplete: element.autocomplete
          }
        : null,
      url: result.detail?.url || this.lastSnapshot?.url || "",
      stateChanged:
        name === "click_element" ? result.detail?.state_changed !== false : true
    };
    this.trace.push(step);
  }
}
