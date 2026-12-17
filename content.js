/**
 * PagePilot content script.
 *
 * Runs in the page's main frame. It builds a compact, model-friendly snapshot
 * of the page and executes element-level actions requested by the side panel.
 *
 * Security boundary: this script never decides what to do. It only performs
 * concrete actions on the page when the trusted extension page asks for them.
 */
(() => {
  "use strict";

  if (window.__pagePilotContentLoaded) return;
  window.__pagePilotContentLoaded = true;

  const INTERACTIVE_SELECTOR = [
    "a[href]",
    "button",
    "input:not([type='hidden'])",
    "textarea",
    "select",
    "[contenteditable='true']",
    "[contenteditable='']",
    "[role='button']",
    "[role='link']",
    "[role='checkbox']",
    "[role='radio']",
    "[role='tab']",
    "[role='menuitem']",
    "[role='menuitemcheckbox']",
    "[role='menuitemradio']",
    "[role='combobox']",
    "[role='textbox']",
    "[role='searchbox']",
    "[role='switch']",
    "[role='option']",
    "[role='row']",
    "[role='gridcell']",
    "[role='treeitem']",
    "[role='columnheader']",
    "[tabindex]:not([tabindex='-1'])",
    "summary",
    "label[for]",
    "[onclick]"
  ].join(",");

  const ROLE_BY_TAG = {
    a: "link",
    button: "button",
    input: "textbox",
    textarea: "textbox",
    select: "combobox",
    summary: "button",
    option: "option"
  };

  const INPUT_ROLES = {
    button: "button",
    submit: "button",
    reset: "button",
    checkbox: "checkbox",
    radio: "radio",
    range: "slider",
    search: "searchbox",
    email: "textbox",
    tel: "textbox",
    url: "textbox",
    number: "spinbutton",
    file: "file"
  };

  const elementMap = new Map();
  const monthBindings = new Map();
  const elementIdByNode = new WeakMap();
  const documentId = crypto.getRandomValues(new Uint32Array(4)).join("-");
  let nextElementId = 1;
  let snapshotSequence = 0;
  let mutationVersion = 0;

  try {
    new MutationObserver(() => {
      mutationVersion += 1;
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true
    });
  } catch {
    // A page that blocks observation still supports snapshots.
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function cleanText(value, max = 160) {
    if (value == null) return "";
    return String(value)
      .replace(/\s+/g, " ")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .trim()
      .slice(0, max);
  }

  function isInteractive(el) {
    if (!(el instanceof Element)) return false;
    if (!el.matches(INTERACTIVE_SELECTOR)) return false;
    if (el instanceof HTMLInputElement && el.type === "hidden") return false;
    if (el instanceof HTMLInputElement && el.type === "file") return false;
    return true;
  }

  function isVisible(el) {
    if (!(el instanceof Element) || !el.isConnected) return false;

    const hiddenAncestor = el.closest(
      "[hidden], [inert], [aria-hidden='true'], [style*='display: none']"
    );
    if (hiddenAncestor) return false;

    const style = getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      Number.parseFloat(style.opacity || "1") < 0.05
    ) {
      return false;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;

    return true;
  }

  function isInViewport(el) {
    const rect = el.getBoundingClientRect();
    const width = window.innerWidth || document.documentElement.clientWidth;
    const height = window.innerHeight || document.documentElement.clientHeight;
    return (
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < height &&
      rect.left < width
    );
  }

  function collectInteractive(root, found) {
    for (const el of root.querySelectorAll(INTERACTIVE_SELECTOR)) {
      if (found.has(el)) continue;
      if (!isInteractive(el)) continue;
      if (!isVisible(el)) continue;
      found.add(el);
    }

    // Open shadow roots are common in modern component libraries. Walk them
    // without touching closed roots, which are intentionally inaccessible.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      if (node.shadowRoot) collectInteractive(node.shadowRoot, found);
      node = walker.nextNode();
    }
  }

  function sameText(a, b) {
    const left = cleanText(a || "", 200).replace(/\s+/g, " ");
    const right = cleanText(b || "", 200).replace(/\s+/g, " ");
    return Boolean(left) && left === right;
  }

  function hasNestedFormControl(el) {
    return Array.from(
      el.querySelectorAll(
        "button, a[href], input:not([type='hidden']), textarea, select"
      )
    ).some((control) => isVisible(control));
  }

  /**
   * Feishu/Lark-style option cards are often plain divs with cursor:pointer
   * and no role/tabindex/onclick attribute. The standard interactive selector
   * cannot see them, even though the text is in the page. This pass recovers
   * those controls without turning the whole page into clickable elements.
   */
  function collectClickableHeuristics(found, heuristicSet) {
    const candidates = [];
    let scanned = 0;

    for (const el of document.querySelectorAll("body *")) {
      if (++scanned > 12000) break;
      if (found.has(el)) continue;
      if (!isVisible(el)) continue;

      const tag = el.tagName.toLowerCase();
      if (["html", "body", "main", "form"].includes(tag)) continue;
      if (el.getAttribute("aria-hidden") === "true") continue;
      if (
        el.closest(
          "button, a[href], input, select, textarea, summary, [role='button'], [role='link'], [role='radio'], [role='checkbox'], [role='option']"
        )
      ) {
        continue;
      }

      const style = getComputedStyle(el);
      if (style.cursor !== "pointer" || style.pointerEvents === "none") continue;

      // Feishu custom selects keep every option in the DOM even when the
      // dropdown is closed. Do not expose those hidden options as clickable
      // targets; they are under another field and would be rejected anyway.
      const dropdown = el.closest(".b-select-dropdown-container");
      if (dropdown) {
        const menu = dropdown.parentElement?.querySelector(
          ".b-select-dropdown-menu"
        );
        if (!menu?.classList.contains("opened")) continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) continue;

      const text = cleanText(el.innerText || el.textContent || "", 160);
      const label = cleanText(
        el.getAttribute("aria-label") ||
          el.getAttribute("title") ||
          el.getAttribute("data-tooltip") ||
          "",
        100
      );

      // Text/label is required. Decorative icon wrappers are not useful
      // click targets and create noisy unnamed approvals.
      if (!text && !label) continue;
      if (text.length > 160) continue;
      if (
        rect.width * rect.height > window.innerWidth * window.innerHeight * 0.92 &&
        !label
      ) {
        continue;
      }
      if (hasNestedFormControl(el)) continue;

      candidates.push(el);
    }

    // If a span and its option card are both cursor:pointer, keep the outer
    // card so a click lands on the component's actual handler.
    const selected = new Set();
    for (const el of candidates) {
      let target = el;
      let parent = el.parentElement;
      let depth = 0;
      while (
        parent &&
        parent !== document.body &&
        depth < 4 &&
        !found.has(parent) &&
        !isInteractive(parent)
      ) {
        const parentStyle = getComputedStyle(parent);
        if (parentStyle.cursor !== "pointer") break;
        if (!sameText(el.innerText || el.textContent, parent.innerText || parent.textContent)) {
          break;
        }
        target = parent;
        parent = parent.parentElement;
        depth += 1;
      }
      selected.add(target);
    }

    const ordered = Array.from(selected).sort((a, b) => {
      const av = isInViewport(a) ? 0 : 1;
      const bv = isInViewport(b) ? 0 : 1;
      if (av !== bv) return av - bv;
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return br.width * br.height - ar.width * ar.height;
    });

    for (const el of ordered.slice(0, 60)) {
      found.add(el);
      heuristicSet.add(el);
    }
  }

  function getFieldLabel(el) {
    const group = el.closest(
      "[role='group'], [role='radiogroup'], fieldset, [data-field], .ud__form__item, .base-form-container_field_wrapper, .base-form-container_card_item"
    );
    if (!group) return "";
    return cleanText(
      group.getAttribute("aria-label") ||
        group.querySelector("label, legend")?.innerText ||
        group.querySelector(
          "[class*='title'], [class*='label'], [class*='Label']"
        )?.innerText ||
        "",
      100
    );
  }

  function getElementContext(el) {
    const parts = [];
    const describedBy = cleanText(el.getAttribute("aria-describedby"), 120);
    if (describedBy) {
      for (const id of describedBy.split(/\s+/)) {
        const node =
          el.ownerDocument?.getElementById(id) ||
          document.getElementById(id);
        const text = cleanText(node?.innerText || node?.textContent || "", 80);
        if (text) parts.push(text);
      }
    }

    for (const attr of ["data-tooltip", "data-tip", "data-original-title"]) {
      const text = cleanText(el.getAttribute(attr), 80);
      if (text) {
        parts.push(text);
        break;
      }
    }

    const fieldLabel = getFieldLabel(el);
    if (fieldLabel) parts.push(fieldLabel);

    const ownText = cleanText(
      el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        el.getAttribute("data-tooltip") ||
        el.innerText ||
        el.textContent ||
        "",
      120
    );
    if (!ownText || ownText === "(未命名)") {
      let sibling = el.previousElementSibling;
      let guard = 0;
      while (sibling && guard < 3) {
        const text = cleanText(sibling.innerText || sibling.textContent || "", 80);
        if (text && text.length <= 80) {
          parts.push(text);
          break;
        }
        sibling = sibling.previousElementSibling;
        guard += 1;
      }
    }

    const parent = el.parentElement;
    const parentLabel = cleanText(
      parent?.getAttribute("aria-label") || parent?.getAttribute("title") || "",
      80
    );
    if (parentLabel) parts.push(parentLabel);

    return cleanText(Array.from(new Set(parts)).join(" · "), 120);
  }

  function resolveLabelledBy(el) {
    const ids = (el.getAttribute("aria-labelledby") || "").trim();
    if (!ids) return "";
    const doc = el.ownerDocument || document;
    return ids
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.innerText || "")
      .join(" ");
  }

  function getElementName(el) {
    const candidates = [
      el.getAttribute("aria-label"),
      resolveLabelledBy(el),
      el.getAttribute("alt"),
      el.getAttribute("title"),
      el.getAttribute("data-tooltip"),
      el.getAttribute("data-tip"),
      el.getAttribute("placeholder"),
      el.labels?.[0]?.innerText
    ];

    for (const candidate of candidates) {
      const text = cleanText(candidate);
      if (text) return text;
    }

    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (["button", "submit", "reset"].includes(el.type)) {
        const value = cleanText(el.value);
        if (value) return value;
      }
      if (el instanceof HTMLTextAreaElement) {
        const value = cleanText(el.value);
        if (value) return value;
      }
    }

    if (el instanceof HTMLSelectElement) {
      const selected = el.selectedOptions?.[0];
      if (selected) return cleanText(selected.textContent);
    }

    const text = cleanText(el.innerText || el.textContent || "");
    if (text) return text;

    const iconLabel = cleanText(
      el.querySelector?.("svg title")?.textContent ||
        el.querySelector?.("img[alt]")?.getAttribute("alt") ||
        "",
      100
    );
    if (iconLabel) return iconLabel;

    if (el.isContentEditable) {
      const fieldLabel = getFieldLabel(el);
      if (fieldLabel) return fieldLabel;
    }

    if (el.tagName === "A") {
      const href = el.getAttribute("href") || "";
      if (href) return cleanText(href, 100);
    }

    return "(未命名)";
  }

  function getRole(el) {
    const explicit = cleanText(el.getAttribute("role"), 40);
    if (explicit) return explicit;

    if (el instanceof HTMLInputElement) {
      return INPUT_ROLES[el.type] || "textbox";
    }

    return ROLE_BY_TAG[el.tagName.toLowerCase()] || "element";
  }

  function getElementValue(el) {
    if (el instanceof HTMLInputElement) {
      if (el.type === "password") return "(已隐藏)";
      if (el.type === "checkbox" || el.type === "radio") {
        return el.checked ? "已选中" : "未选中";
      }
      return cleanText(el.value, 100);
    }

    if (el instanceof HTMLTextAreaElement) {
      return cleanText(el.value, 120);
    }

    if (el instanceof HTMLSelectElement) {
      const selected = el.selectedOptions?.[0];
      return cleanText(selected?.textContent || el.value, 100);
    }

    if (el.isContentEditable) {
      return cleanText(el.innerText, 100);
    }

    return "";
  }

  function getHref(el) {
    if (!(el instanceof HTMLAnchorElement) || !el.href) return "";
    try {
      const url = new URL(el.href);
      return cleanText(url.href, 220);
    } catch {
      return "";
    }
  }

  function getSelectOptions(el) {
    if (!(el instanceof HTMLSelectElement)) return undefined;
    return Array.from(el.options)
      .slice(0, 30)
      .map((option) => ({
        label: cleanText(option.textContent, 80),
        value: cleanText(option.value, 80),
        selected: option.selected
      }));
  }

  function describeElement(el, id, { heuristic = false } = {}) {
    const tag = el.tagName.toLowerCase();
    const info = {
      id,
      role: getRole(el),
      name: getElementName(el),
      tag
    };

    const context = getElementContext(el);
    if (context && context !== info.name) info.context = context;
    if (heuristic) {
      info.heuristic = true;
      if (info.role === "element") info.role = "clickable";
    }
    if (
      heuristic ||
      info.editable ||
      el.isContentEditable ||
      info.name === "(未命名)" ||
      ["combobox", "row", "gridcell", "treeitem"].includes(info.role)
    ) {
      const control = describeControl(el);
      info.control_type = control.control_type;
      info.affordances = control.affordances;
      info.suggested_strategies = control.suggested_strategies;
      if (control.nearby_text) info.nearby_text = control.nearby_text;
      info.rect = control.rect;
      info.state = control.state;
    }

    if (el instanceof HTMLInputElement) {
      info.type = el.type;
      info.value = getElementValue(el);
      if (el.type === "checkbox" || el.type === "radio") {
        info.checked = el.checked;
      }
      if (el.placeholder) info.placeholder = cleanText(el.placeholder, 80);
    } else {
      const value = getElementValue(el);
      if (value) info.value = value;
    }

    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      if (el.required || el.getAttribute("aria-required") === "true") {
        info.required = true;
      }
      if (el.readOnly) info.readonly = true;
      const autocomplete = cleanText(el.getAttribute("autocomplete"), 80);
      if (autocomplete && autocomplete !== "off") info.autocomplete = autocomplete;
      if (el.getAttribute("aria-invalid") === "true") info.invalid = true;
    }

    const href = getHref(el);
    if (href) info.href = href;

    if (el.disabled || el.getAttribute("aria-disabled") === "true") {
      info.disabled = true;
    }
    if (el.getAttribute("aria-expanded")) {
      info.expanded = el.getAttribute("aria-expanded");
    }

    const options = getSelectOptions(el);
    if (options) info.options = options;

    if (el.isContentEditable) info.editable = true;

    return info;
  }

  function composedContains(parent, node) {
    let current = node;
    while (current) {
      if (current === parent) return true;
      current = current.parentNode || current.host || null;
    }
    return false;
  }

  function findPointerBlocker(el) {
    const rect = el.getBoundingClientRect();
    const points = [
      [rect.left + rect.width / 2, rect.top + rect.height / 2],
      [rect.left + rect.width * 0.3, rect.top + rect.height * 0.3],
      [rect.left + rect.width * 0.7, rect.top + rect.height * 0.7]
    ];

    for (const [x, y] of points) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit) continue;
      if (composedContains(el, hit) || composedContains(hit, el)) continue;
      return hit;
    }
    return null;
  }

  /**
   * A short-lived, page-visible outline so the user can see exactly which
   * element the agent is about to operate. It uses a closed shadow root and
   * pointer-events:none so it cannot change the page's own event handling.
   */
  function flashTarget(el) {
    if (!(el instanceof Element)) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;

    try {
      const host = document.createElement("div");
      host.setAttribute("data-pagepilot-ui", "indicator");
      host.style.cssText =
        "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
      const shadow = host.attachShadow({ mode: "closed" });
      const box = document.createElement("div");
      box.style.cssText = [
        "position:fixed",
        `left:${Math.max(0, rect.left - 4)}px`,
        `top:${Math.max(0, rect.top - 4)}px`,
        `width:${Math.max(2, rect.width + 8)}px`,
        `height:${Math.max(2, rect.height + 8)}px`,
        "border:2px solid #3157f6",
        "border-radius:7px",
        "box-shadow:0 0 0 3px rgba(49,87,246,.18), 0 8px 24px rgba(20,24,20,.16)",
        "background:rgba(49,87,246,.06)",
        "pointer-events:none",
        "transition:opacity .18s ease"
      ].join(";");
      shadow.append(box);
      document.documentElement.append(host);
      setTimeout(() => {
        box.style.opacity = "0";
      }, 620);
      setTimeout(() => host.remove(), 850);
    } catch {
      // A page that makes DOM insertion fail should not block the action.
    }
  }

  function classifyControl(el) {
    const tag = el.tagName.toLowerCase();
    const role = String(el.getAttribute("role") || "").toLowerCase();

    if (
      el instanceof HTMLSelectElement ||
      role === "combobox" ||
      role === "listbox"
    ) {
      return "combobox";
    }
    if (el instanceof HTMLTextAreaElement) return "text_input";
    if (el instanceof HTMLInputElement) {
      if (["checkbox", "radio", "switch"].includes(el.type)) return el.type;
      if (["button", "submit", "reset"].includes(el.type)) return "button";
      if (el.type !== "hidden") return "text_input";
    }
    if (
      el.isContentEditable ||
      role === "textbox" ||
      role === "searchbox"
    ) {
      return "text_editor";
    }
    if (
      role === "row" ||
      tag === "tr" ||
      (role === "gridcell" && el.closest("[role='grid'], table"))
    ) {
      return "table_row";
    }
    if (role === "gridcell" || role === "columnheader") return "table_cell";
    if (role === "treeitem") return "tree_item";
    if (tag === "canvas") return "canvas";
    if (tag === "a") return "link";
    if (tag === "button" || role === "button") return "button";
    if (role === "checkbox" || role === "radio" || role === "switch") {
      return role;
    }
    if (
      el.hasAttribute("onclick") ||
      getComputedStyle(el).cursor === "pointer"
    ) {
      return "custom_clickable";
    }
    return "unknown";
  }

  function getNearbyText(el) {
    const parts = [getElementContext(el)];
    const parent = el.parentElement;
    if (parent) {
      const siblings = [
        parent.previousElementSibling,
        el.previousElementSibling,
        el.nextElementSibling,
        parent.nextElementSibling
      ];
      for (const sibling of siblings) {
        const text = cleanText(
          sibling?.innerText || sibling?.textContent || "",
          80
        );
        if (text) parts.push(text);
      }
    }
    const label = el.labels?.[0]?.innerText || el.closest("label")?.innerText;
    if (label) parts.push(cleanText(label, 80));
    return Array.from(new Set(parts.filter(Boolean))).join(" · ").slice(0, 240);
  }

  function getControlState(el) {
    return {
      disabled: isDisabled(el),
      expanded: el.getAttribute("aria-expanded"),
      selected: el.getAttribute("aria-selected"),
      checked:
        el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type)
          ? el.checked
          : el.getAttribute("aria-checked"),
      pressed: el.getAttribute("aria-pressed"),
      value: getElementValue(el).slice(0, 120),
      focused: document.activeElement === el
    };
  }

  function describeControl(el) {
    const controlType = classifyControl(el);
    const strategies = {
      combobox: ["click", "open_dropdown", "keyboard", "select"],
      text_input: ["click", "focus", "type"],
      text_editor: ["click", "focus", "type", "keyboard"],
      button: ["click", "keyboard"],
      link: ["click", "keyboard"],
      checkbox: ["click", "keyboard", "check"],
      radio: ["click", "keyboard", "check"],
      switch: ["click", "keyboard", "check"],
      table_row: ["pointer", "click", "keyboard", "inspect"],
      table_cell: ["click", "inspect"],
      tree_item: ["pointer", "click", "keyboard"],
      canvas: ["click_at", "inspect"],
      custom_clickable: ["pointer", "click", "keyboard", "inspect"],
      unknown: ["inspect", "pointer", "click", "keyboard"]
    };
    const affordances =
      controlType === "combobox"
        ? ["click", "open_dropdown", "keyboard", "select"]
        : controlType === "canvas"
          ? ["click_at", "inspect"]
          : strategies[controlType] || ["click", "inspect"];
    const rect = el.getBoundingClientRect();
    return {
      control_type: controlType,
      affordances,
      suggested_strategies: strategies[controlType] || ["inspect"],
      nearby_text: getNearbyText(el),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      },
      state: getControlState(el),
      shadow: Boolean(el.getRootNode()?.host)
    };
  }

  function describeTarget(el, elementId = "") {
    const target = {
      element_id: elementId,
      role: getRole(el),
      name: getElementName(el),
      tag: el.tagName.toLowerCase(),
      disabled: isDisabled(el),
      in_form: Boolean(el.closest?.("form")),
      editable:
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el.isContentEditable
    };

    const context = getElementContext(el);
    if (context && context !== target.name) target.context = context;
    if (!isInteractive(el) && getComputedStyle(el).cursor === "pointer") {
      target.heuristic = true;
      if (target.role === "element") target.role = "clickable";
    }
    Object.assign(target, describeControl(el));

    if (el instanceof HTMLInputElement) {
      target.type = el.type;
      target.placeholder = cleanText(el.placeholder, 120);
      target.autocomplete = cleanText(el.getAttribute("autocomplete"), 80);
    } else if (el instanceof HTMLTextAreaElement) {
      target.type = "textarea";
      target.placeholder = cleanText(el.placeholder, 120);
      target.autocomplete = cleanText(el.getAttribute("autocomplete"), 80);
    } else if (el.isContentEditable) {
      target.type = "contenteditable";
    }

    if (el instanceof HTMLSelectElement) target.type = "select";
    if (el instanceof HTMLAnchorElement) {
      try {
        target.href = new URL(el.href).href.slice(0, 240);
      } catch {
        target.href = cleanText(el.getAttribute("href"), 200);
      }
    }

    const form = el.closest?.("form");
    if (form) {
      target.form_action = cleanText(form.getAttribute("action"), 240);
      target.form_method = cleanText(form.getAttribute("method") || "get", 12);
    }
    const link = el.closest?.("a[href]");
    const destination = link?.href || (el.hasAttribute("formaction") && el.formAction) ||
      el.form?.action || form?.action;
    if (destination) {
      try {
        const url = new URL(destination, document.baseURI);
        target.destination = url.origin === "null" ? url.protocol : url.origin;
      } catch {
        target.destination = "unknown:";
      }
    }

    const monthPart = currentMonthPart(el, elementId);
    if (monthPart) {
      target.month_part = monthPart;
      target.name = monthPart.label;
    }
    return target;
  }

  function normalizeBodyText(raw) {
    return String(raw || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function getPageText(maxChars) {
    const source =
      document.body?.innerText ||
      document.documentElement?.innerText ||
      document.body?.textContent ||
      "";

    const normalized = normalizeBodyText(source);
    const limit = Math.max(500, Math.min(Number(maxChars) || 9000, 20000));
    if (normalized.length <= limit) {
      return { text: normalized, truncated: false, totalChars: normalized.length };
    }

    const cut = normalized.slice(0, limit);
    const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf("。"));
    return {
      text: cut.slice(0, lastBreak > limit * 0.7 ? lastBreak + 1 : limit),
      truncated: true,
      totalChars: normalized.length
    };
  }

  function getHeadings() {
    return Array.from(document.querySelectorAll("h1, h2, h3"))
      .filter(isVisible)
      .slice(0, 24)
      .map((el) => ({
        level: Number(el.tagName.slice(1)),
        text: cleanText(el.innerText || el.textContent, 140)
      }))
      .filter((item) => item.text);
  }

  function getIframes() {
    return Array.from(document.querySelectorAll("iframe, frame"))
      .filter(isVisible)
      .slice(0, 10)
      .map((el) => ({
        title: cleanText(el.getAttribute("title") || "", 80),
        src: cleanText(el.getAttribute("src") || "", 180)
      }))
      .filter((item) => item.src || item.title);
  }

  function getContainerName(el) {
    const label = cleanText(
      el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        el.getAttribute("data-testid") ||
        "",
      80
    );
    if (label) return label;
    if (el.id) return `#${el.id}`;
    const className = String(el.className || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .join(".");
    if (className) return `${el.tagName.toLowerCase()}.${className}`;
    return el.tagName.toLowerCase();
  }

  function findScrollableElements() {
    const containers = [];
    let scanned = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (++scanned > 12000) break;
      if (!isVisible(el)) continue;
      if (el === document.body || el === document.documentElement) continue;
      const style = getComputedStyle(el);
      if (!/(auto|scroll|overlay)/.test(style.overflowY || "")) continue;
      if (el.scrollHeight <= el.clientHeight + 24) continue;
      if (el.clientHeight < 120) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height < 120 || rect.width < 120) continue;
      containers.push(el);
    }

    return containers.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return br.width * br.height - ar.width * ar.height;
    });
  }

  function getScrollContainers() {
    return findScrollableElements()
      .slice(0, 6)
      .map((el) => {
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        const rect = el.getBoundingClientRect();
        return {
          name: getContainerName(el),
          tag: el.tagName.toLowerCase(),
          scroll_y: Math.round(el.scrollTop),
          page_height: Math.round(el.scrollHeight),
          viewport_height: Math.round(el.clientHeight),
          at_bottom: el.scrollTop >= maxScroll - 4,
          visible_height: Math.round(rect.height)
        };
      });
  }

  function visibleElements(selector) {
    return Array.from(document.querySelectorAll(selector)).filter(isVisible);
  }

  function isSearchField(el) {
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.type === "search") return true;
    const haystack = [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute("aria-label"),
      el.getAttribute("role")
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return /(^|[\s_-])(q|query|search|keyword)([\s_-]|$)|搜索|检索/.test(haystack);
  }

  /**
   * Structural evidence for page classification. This is deliberately coarse
   * and local; the model still decides how to interpret the page.
   */
  function getPageSignals() {
    const fields = visibleElements(
      "input:not([type='hidden']), textarea, select, [contenteditable='true'], [contenteditable='']"
    );
    const tables = visibleElements("table");
    let tableRows = 0;
    for (const table of tables) {
      tableRows += table.querySelectorAll("tr").length;
    }

    const required = fields.filter(
      (el) =>
        el.required === true ||
        el.getAttribute("aria-required") === "true"
    ).length;
    const password = fields.filter(
      (el) => el instanceof HTMLInputElement && el.type === "password"
    ).length;
    const file = fields.filter(
      (el) => el instanceof HTMLInputElement && el.type === "file"
    ).length;
    const textareas = fields.filter(
      (el) => el instanceof HTMLTextAreaElement
    ).length;
    const selects = fields.filter(
      (el) => el instanceof HTMLSelectElement
    ).length;
    const contenteditables = fields.filter((el) => el.isContentEditable).length;
    const checkboxes = fields.filter(
      (el) => el instanceof HTMLInputElement && el.type === "checkbox"
    ).length;
    const radios = fields.filter(
      (el) => el instanceof HTMLInputElement && el.type === "radio"
    ).length;
    const searchInputs = fields.filter(isSearchField).length;
    const forms = visibleElements("form");
    const buttons = visibleElements(
      "button, input[type='button'], input[type='submit'], [role='button']"
    );
    const links = visibleElements("a[href]");
    const navs = visibleElements("nav, [role='navigation']");
    const articles = visibleElements("article, [role='article']");

    return {
      forms: forms.length,
      fields: fields.length,
      required_fields: required,
      password_fields: password,
      file_fields: file,
      textareas,
      selects,
      contenteditables,
      checkboxes,
      radios,
      search_inputs: searchInputs,
      buttons: buttons.length,
      links: links.length,
      tables: tables.length,
      table_rows: tableRows,
      navs: navs.length,
      has_article: articles.length > 0
    };
  }

  // A month-range popup can be portaled outside the form. Identify it from
  // two complete month grids, headers and endpoints, never from a site URL.
  const monthText = /^(0?[1-9]|1[0-2])\s*月$/;
  const yearText = /^((?:19|20|21)\d{2})\s*年?$/;
  const pickerLeaves = "button,td,th,span,div,a,li,strong,b,label,h2,h3,h4,[role=gridcell]";
  const pickerText = el => cleanText(el.textContent, 24);
  function readMonthRange(root) {
    if (!root?.isConnected || !isVisible(root)) return null;
    const inputs = Array.from(root.querySelectorAll("input:not([type=hidden])")).filter(isVisible);
    if (inputs.length !== 2 || inputs.some(el => !["text","month","search"].includes(el.type))) return null;
    const leaves = Array.from(root.querySelectorAll(pickerLeaves)).filter(el =>
      !el.childElementCount && (monthText.test(pickerText(el)) || yearText.test(pickerText(el)) ||
        /^(确定|确认|OK|Apply)$/i.test(pickerText(el))) && isVisible(el));
    const headers = leaves.filter(el => yearText.test(pickerText(el)));
    const cells = leaves.filter(el => monthText.test(pickerText(el)));
    if (headers.length !== 2 || cells.length !== 24) return null;
    const center = el => {
      const r = el.getBoundingClientRect();
      return { x:r.left + r.width/2, y:r.top + r.height/2 };
    };
    const a = center(headers[0]), b = center(headers[1]);
    const horizontal = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
    const axis = horizontal ? "x" : "y";
    headers.sort((l,r) => center(l)[axis] - center(r)[axis]);
    cells.sort((l,r) => center(l)[axis] - center(r)[axis]);
    const years = headers.map(el => yearText.exec(pickerText(el))[1]);
    const positions = horizontal ? ["左栏","右栏"] : ["上栏","下栏"];
    const parts = new Map();
    const clickable = el => el.closest("button,[role=button],[role=gridcell],[role=option],td,[onclick]") || el;
    for (let i = 0; i < 2; i++) {
      const grid = cells.slice(i*12, i*12+12);
      const months = grid.map(el => Number(monthText.exec(pickerText(el))[1]));
      if (new Set(months).size !== 12) return null;
      for (const [j, leaf] of grid.entries()) {
        const cell = clickable(leaf);
        if (!root.contains(cell) || parts.has(cell)) return null;
        const iso = years[i] + "-" + String(months[j]).padStart(2, "0");
        const marked = [cell,leaf].some(el => el.matches('[aria-selected=true],[aria-pressed=true],[data-selected=true]') ||
          /(?:^|[\s_-])(?:selected|range-start|range-end|start-date|end-date)(?:$|\s)/i.test(el.className));
        parts.set(cell, { kind:"month", iso, position:positions[i], marked,
          label:positions[i] + " " + iso + "（" + months[j] + "月）" });
      }
    }
    inputs.sort((l,r) => {
      const a = center(l), b = center(r);
      return Math.abs(a.y-b.y) > 12 ? a.y-b.y : a.x-b.x;
    });
    inputs.forEach((el,i) => parts.set(el,{ kind:"endpoint", label:i ? "结束月份" : "起始月份" }));
    const confirm = leaves.find(el => /^(确定|确认|OK|Apply)$/i.test(pickerText(el)));
    if (confirm && root.contains(clickable(confirm))) {
      parts.set(clickable(confirm), { kind:"confirm", label:"月份范围 · " + pickerText(confirm) });
    }
    return { root, parts, inputs, headers, layout:positions.map((p,i) => p + years[i] + "年").join("、") };
  }

  function openMonthRanges() {
    const ranges = [];
    if (!/12\s*月/.test(document.body?.textContent || "")) return ranges;
    const checked = new Set();
    for (const leaf of document.querySelectorAll(pickerLeaves)) {
      if (leaf.childElementCount || !/^12\s*月$/.test(pickerText(leaf)) || !isVisible(leaf) ||
          ranges.some(range => range.root.contains(leaf))) continue;
      for (let root = leaf.parentElement; root && root !== document.body; root = root.parentElement) {
        if (checked.has(root)) break;
        checked.add(root);
        if (!root.querySelector("input") || !isInViewport(root)) continue;
        const range = readMonthRange(root);
        if (range) { ranges.push(range); break; }
      }
    }
    return ranges;
  }

  function currentMonthPart(el, id) {
    const bound = monthBindings.get(id);
    if (!bound) return null;
    const range = readMonthRange(bound.root);
    const part = range?.parts.get(el);
    if (!part || part.label !== bound.label || range.layout !== bound.layout) {
      throw Object.assign(new Error("日期弹层已刷新，请重新 read_page 并按年月匹配控件。"), {code:"STALE_ELEMENT"});
    }
    return { ...part, layout:range.layout };
  }

  function buildSnapshot(args = {}) {
    const maxElements = Math.max(
      10,
      Math.min(Number(args.max_elements) || 240, 320)
    );
    const maxText = Math.max(500, Math.min(Number(args.max_text_chars) || 9000, 20000));
    const query = cleanText(args.query, 120).toLowerCase();
    const includeText = args.include_text !== false;

    const found = new Set();
    collectInteractive(document, found);

    const heuristicSet = new Set();
    collectClickableHeuristics(found, heuristicSet);
    for (const el of heuristicSet) found.add(el);
    const ranges = openMonthRanges();
    const parts = new Map();
    for (const range of ranges) {
      for (const [el, part] of range.parts) {
        for (const child of el.querySelectorAll("*")) found.delete(child);
        found.add(el);
        parts.set(el, { ...part, root:range.root, layout:range.layout });
      }
    }

    let candidates = Array.from(found);
    if (query) {
      candidates = candidates.filter((el) => {
        const haystack = [
          parts.get(el)?.label || "",
          getElementName(el),
          getRole(el),
          el.tagName.toLowerCase(),
          getElementContext(el),
          el.getAttribute("placeholder") || "",
          el.getAttribute("href") || ""
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(query);
      });
    }

    candidates.sort((a, b) => {
      if (parts.has(a) !== parts.has(b)) return parts.has(a) ? -1 : 1;
      const aVisible = isInViewport(a) ? 0 : 1;
      const bVisible = isInViewport(b) ? 0 : 1;
      return aVisible - bVisible;
    });

    const selected = candidates.slice(0, maxElements);
    elementMap.clear();
    monthBindings.clear();
    snapshotSequence += 1;

    const elements = selected.map((el) => {
      let id = elementIdByNode.get(el);
      if (!id) {
        id = `e${nextElementId}`;
        nextElementId += 1;
        elementIdByNode.set(el, id);
      }
      elementMap.set(id, el);
      const info = describeElement(el, id, { heuristic: heuristicSet.has(el) });
      const item = parts.get(el);
      if (item) {
        monthBindings.set(id, item);
        info.name = item.label;
        info.month_part = item.kind;
        if (item.marked) info.month_marked = true;
        delete info.nearby_text;
        delete info.suggested_strategies;
      }
      return info;
    });

    const pageText = includeText ? getPageText(maxText) : null;
    const scrollHeight = Math.max(
      document.documentElement?.scrollHeight || 0,
      document.body?.scrollHeight || 0
    );

    return {
      snapshot_id: snapshotSequence,
      title: cleanText(document.title, 240),
      url: location.href,
      ready_state: document.readyState,
      content_type: document.contentType || "",
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        scroll_x: Math.round(window.scrollX),
        scroll_y: Math.round(window.scrollY),
        page_height: Math.round(scrollHeight)
      },
      headings: getHeadings(),
      text: pageText,
      elements,
      month_ranges: ranges.map(range => ({ layout:range.layout,
        values:range.inputs.map(input => /^\d{4}[-/](?:0[1-9]|1[0-2])$/.test(input.value) ? input.value : ""),
        marked:[...range.parts.values()].filter(part => part.marked).map(part => part.iso)
      })),
      element_count: elements.length,
      total_elements: candidates.length,
      elements_truncated: candidates.length > elements.length,
      heuristic_elements: elements.filter((element) => element.heuristic).length,
      dom_version: mutationVersion,
      iframes: getIframes(),
      scroll_containers: getScrollContainers(),
      signals: getPageSignals()
    };
  }

  function resolveElement(id) {
    const elementId = String(id || "").trim();
    const el = elementMap.get(elementId);

    if (!el || !el.isConnected) {
      const error = new Error(
        "元素引用已失效。请先调用 read_page 重新读取页面，再使用新的 element_id。"
      );
      error.code = "STALE_ELEMENT";
      throw error;
    }

    if (
      !isVisible(el) &&
      !(el instanceof HTMLInputElement && el.type === "file")
    ) {
      const error = new Error("目标元素当前不可见或已被页面移除。");
      error.code = "ELEMENT_NOT_VISIBLE";
      throw error;
    }

    currentMonthPart(el, elementId);
    return { el, elementId };
  }

  function isDisabled(el) {
    if (el.disabled) return true;
    if (el.getAttribute("aria-disabled") === "true") return true;
    if (el.closest("fieldset[disabled]")) return true;
    return false;
  }

  async function bringIntoView(el) {
    if (!isInViewport(el)) {
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      await sleep(120);
    }
  }

  function dispatchInput(el, text) {
    try {
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: false,
          inputType: "insertText",
          data: text
        })
      );
    } catch {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;

    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor?.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function findCustomSelect(el) {
    let menu = el.closest(
      ".b-select-dropdown-menu, [role='combobox'], [aria-haspopup='listbox']"
    );
    let container = null;

    if (menu) {
      container =
        menu.parentElement?.querySelector(".b-select-dropdown-container") ||
        menu.querySelector(".b-select-dropdown-container") ||
        null;
    }

    if (!menu) {
      const dropdown = el.closest(".b-select-dropdown-container");
      if (dropdown) {
        container = dropdown;
        menu = dropdown.parentElement?.querySelector(".b-select-dropdown-menu");
      }
    }

    if (!menu) return null;
    if (!container) {
      container =
        menu.parentElement?.querySelector(".b-select-dropdown-container") ||
        menu.closest(".b-select-dropdown-menu")?.parentElement?.querySelector(
          ".b-select-dropdown-container"
        ) ||
        null;
    }

    return { menu, container };
  }

  function makeFocusable(el) {
    if (!(el instanceof HTMLElement)) return false;
    try {
      if (el.tabIndex < 0) el.tabIndex = -1;
      el.focus({ preventScroll: true });
      return document.activeElement === el || el.contains(document.activeElement);
    } catch {
      return false;
    }
  }

  function clickStateDigest(el) {
    const popups = Array.from(
      document.querySelectorAll(
        "dialog[open], [role='dialog'], [role='listbox'], [role='menu']"
      )
    ).filter(isVisible).length;
    const expanded =
      el.getAttribute("aria-expanded") ||
      el.closest("[aria-expanded]")?.getAttribute("aria-expanded") ||
      "";
    return JSON.stringify({
      url: location.href,
      title: document.title,
      expanded,
      selected: el.getAttribute("aria-selected"),
      checked:
        el instanceof HTMLInputElement &&
        ["checkbox", "radio"].includes(el.type)
          ? el.checked
          : el.getAttribute("aria-checked"),
      value: getElementValue(el).slice(0, 80),
      text: cleanText(el.innerText || el.textContent || "", 80),
      className: String(el.className || "").slice(0, 120),
      popups,
      mutation: mutationVersion
    });
  }

  function pointerActivate(el) {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      view: window,
      button: 0
    };
    try {
      const pointerBase = {
        ...base,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true
      };
      el.dispatchEvent(new PointerEvent("pointerdown", pointerBase));
      el.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
      el.dispatchEvent(new PointerEvent("pointerup", pointerBase));
      el.dispatchEvent(new MouseEvent("mouseup", base));
      el.dispatchEvent(new MouseEvent("click", base));
    } catch {
      // Older environments may not construct PointerEvent.
      el.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
      el.dispatchEvent(new MouseEvent("mouseup", base));
      el.dispatchEvent(new MouseEvent("click", base));
    }
  }

  function runClickStrategy(el, strategy) {
    if (strategy === "dom") {
      el.click();
      return;
    }
    if (strategy === "keyboard") {
      if (!makeFocusable(el)) return;
      const key =
        el instanceof HTMLInputElement &&
        ["checkbox", "radio"].includes(el.type)
          ? " "
          : "Enter";
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: key === " " ? "Space" : "Enter",
          bubbles: true,
          cancelable: true
        })
      );
      el.dispatchEvent(
        new KeyboardEvent("keyup", {
          key,
          code: key === " " ? "Space" : "Enter",
          bubbles: true,
          cancelable: true
        })
      );
      return;
    }
    if (strategy === "pointer") {
      pointerActivate(el);
      return;
    }
    if (strategy === "child") {
      const child = el.querySelector(
        "button, a[href], [role='button'], [role='option'], svg, [onclick]"
      );
      (child || el.firstElementChild || el).click();
      return;
    }
    if (strategy === "label") {
      const label =
        el.closest("label") ||
        (el.id
          ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
          : null);
      (label || el).click();
    }
  }

  function getClickStrategies(el) {
    const control = classifyControl(el);
    if (isInteractive(el) && !["custom_clickable", "table_row", "combobox", "unknown"].includes(control)) {
      return ["dom"];
    }
    if (control === "combobox") {
      return ["dom", "pointer", "keyboard", "child"];
    }
    if (control === "table_row" || control === "tree_item") {
      return ["pointer", "dom", "keyboard", "child"];
    }
    if (control === "table_cell") {
      return ["pointer", "dom", "child"];
    }
    return ["pointer", "dom", "keyboard", "child", "label"];
  }

  function isActivationCandidate(el) {
    if (!(el instanceof Element)) return false;
    if (
      el.matches(
        "button, a[href], summary, [role='button'], [role='link'], [role='option'], [role='radio'], [role='checkbox'], [role='tab'], [role='menuitem'], [role='menuitemradio'], [role='menuitemcheckbox']"
      )
    ) {
      return true;
    }
    if (
      el instanceof HTMLInputElement &&
      ["button", "submit", "reset", "checkbox", "radio"].includes(el.type)
    ) {
      return true;
    }
    return getComputedStyle(el).cursor === "pointer";
  }

  function pressEnter(el) {
    const keydown = new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    });
    const notCancelled = el.dispatchEvent(keydown);
    el.dispatchEvent(
      new KeyboardEvent("keyup", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      })
    );

    if (!notCancelled) return false;

    const form = el.closest?.("form");
    const textEntry =
      el instanceof HTMLTextAreaElement ||
      el.isContentEditable ||
      (el instanceof HTMLInputElement &&
        !["button", "submit", "reset", "checkbox", "radio"].includes(el.type));

    // Enter in a text field submits its form. Enter on a button, link or custom
    // option card activates that control instead of submitting the whole form.
    if (textEntry && form) {
      try {
        form.requestSubmit();
        return true;
      } catch {
        return false;
      }
    }

    if (isActivationCandidate(el)) {
      try {
        el.click();
        return true;
      } catch {
        return false;
      }
    }

    if (form) {
      try {
        form.requestSubmit();
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  function dispatchKey(el, key) {
    const code =
      key === " "
        ? "Space"
        : key === "ArrowUp"
          ? "ArrowUp"
          : key === "ArrowDown"
            ? "ArrowDown"
            : key === "ArrowLeft"
              ? "ArrowLeft"
              : key === "ArrowRight"
                ? "ArrowRight"
                : key;
    const keydown = new KeyboardEvent("keydown", {
      key,
      code,
      bubbles: true,
      cancelable: true
    });
    const notCancelled = el.dispatchEvent(keydown);
    el.dispatchEvent(
      new KeyboardEvent("keyup", {
        key,
        code,
        bubbles: true,
        cancelable: true
      })
    );
    return notCancelled;
  }

  function pressSpace(el) {
    const notCancelled = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true
    });
    const allowed = el.dispatchEvent(notCancelled);
    let activated = false;
    if (allowed && isActivationCandidate(el)) {
      try {
        el.click();
        activated = true;
      } catch {
        activated = false;
      }
    }
    el.dispatchEvent(
      new KeyboardEvent("keyup", {
        key: " ",
        code: "Space",
        bubbles: true,
        cancelable: true
      })
    );
    return activated;
  }

  function getFocusableElements() {
    return Array.from(
      document.querySelectorAll(
        "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex='-1']), [contenteditable='true'], [role='button'], [role='link'], [role='radio'], [role='checkbox'], [role='option'], [role='tab']"
      )
    ).filter(
      (el) =>
        isVisible(el) &&
        !isDisabled(el) &&
        el.getAttribute("aria-hidden") !== "true"
    );
  }

  function focusNextElement() {
    const focusables = getFocusableElements();

    // Custom option cards are not naturally tabbable. Add the heuristic
    // controls from the latest snapshot as a fallback, making them programmatic
    // focus targets so Tab + Space/Enter can still select them.
    for (const el of elementMap.values()) {
      if (focusables.includes(el)) continue;
      if (!isVisible(el) || isDisabled(el)) continue;
      if (!isActivationCandidate(el)) continue;
      try {
        if (el.tabIndex < 0) el.tabIndex = -1;
        focusables.push(el);
      } catch {
        // Some custom elements reject tabindex; skip them.
      }
    }

    if (!focusables.length) return null;
    const active =
      document.activeElement instanceof Element ? document.activeElement : null;
    const index = focusables.indexOf(active);
    const next = focusables[(index + 1) % focusables.length];
    next.focus({ preventScroll: false });
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
    return next;
  }

  function moveSelection(el, delta) {
    if (el instanceof HTMLSelectElement) {
      const options = Array.from(el.options).filter((option) => !option.disabled);
      if (!options.length) return null;
      const current = Math.max(0, options.indexOf(el.selectedOptions[0]));
      const next = options[(current + delta + options.length) % options.length];
      setNativeValue(el, next.value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return getElementName(el);
    }

    if (el instanceof HTMLInputElement && el.type === "radio" && el.name) {
      const group = Array.from(
        document.querySelectorAll(
          `input[type='radio'][name='${CSS.escape(el.name)}']`
        )
      ).filter((radio) => isVisible(radio) && !isDisabled(radio));
      if (group.length < 2) return null;
      const current = Math.max(0, group.indexOf(el));
      const next = group[(current + delta + group.length) % group.length];
      next.click();
      next.focus({ preventScroll: false });
      return getElementName(next);
    }

    const role = el.getAttribute("role");
    if (role === "radio" || role === "option") {
      const parent = el.parentElement;
      if (!parent) return null;
      const siblings = Array.from(parent.querySelectorAll(`[role='${role}']`)).filter(
        (item) => isVisible(item) && !isDisabled(item)
      );
      if (siblings.length < 2) return null;
      const current = Math.max(0, siblings.indexOf(el));
      const next = siblings[(current + delta + siblings.length) % siblings.length];
      next.click();
      next.focus({ preventScroll: false });
      return getElementName(next);
    }

    return null;
  }

  // Each preview belongs to one DOM node in this document. Keep the reference
  // in the isolated world and consume the token before executing the action.
  let preview = null;
  function targetSignature(target, el) {
    // Scrolling and focus are expected side effects of preparing the target.
    const { rect, state, ...metadata } = target;
    const { focused, ...values } = state;
    return JSON.stringify([metadata, values, el.href, el.formAction, el.form?.action]);
  }

  function takePreview(binding, args, command) {
    if (!binding?.approvalId) return () => {};
    const saved = preview;
    preview = null;
    return () => {
      const focused = command === "press_key";
      const el = focused ? document.activeElement || document.body : saved?.el.deref();
      if (binding.url !== location.href || binding.approvalId !== saved?.id ||
          !el?.isConnected || el !== saved.el.deref() ||
          (!focused && (String(args.element_id).trim() !== saved.elementId || elementMap.get(saved.elementId) !== el)) ||
          targetSignature(describeTarget(el, saved.elementId), el) !== saved.signature) {
        throw Object.assign(new Error("页面或目标控件已变化，操作已停止。"), { code: "TARGET_CHANGED" });
      }
    };
  }

  // Only preparation may scroll. Every subsequent check must observe the
  // same document and node without moving the target or changing focus.
  async function visualFrame(args) {
    const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
    const saved = preview;
    const el = saved?.el.deref();
    if (document.visibilityState !== "visible") fail("BACKGROUND", "目标标签页不可见。");
    if (!el?.isConnected || saved.id !== args.approvalId || args.url !== location.href ||
        !isVisible(el) ||
        (saved.elementId ? elementMap.get(saved.elementId) !== el : document.activeElement !== el) ||
        targetSignature(describeTarget(el, saved.elementId), el) !== saved.signature) {
      fail("TARGET_CHANGED", "页面或控件已变化。");
    }
    if (el.matches('input[type="password" i], input[type="file" i], [autocomplete~="one-time-code" i], [autocomplete*="cc-" i]') ||
        el.closest("iframe,frame,object,embed")) fail("PROTECTED", "此控件不适合截图。");
    const view = window.visualViewport;
    const viewport = { width: innerWidth, height: innerHeight, scrollX, scrollY };
    if (view && (Math.abs(view.scale - 1) > 0.01 || view.offsetLeft || view.offsetTop)) {
      fail("ZOOM", "请先恢复正常缩放。");
    }
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const outside = x < 0 || y < 0 || x >= innerWidth || y >= innerHeight;
    const clipped = rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight;
    // A scroller can hide an element even when its box is inside the window.
    const hit = !outside && el.getRootNode().elementFromPoint(x, y);
    const covered = Boolean(!hit || !composedContains(el, hit) || findPointerBlocker(el));
    const bound = monthBindings.get(saved.elementId);
    const range = bound ? readMonthRange(bound.root) : covered && hit ?
      openMonthRanges().find(picker => picker.root.contains(hit)) : null;
    if (args.prepare && ((!range && (clipped || covered)) || (bound && clipped))) {
      el.scrollIntoView({ block:"center", inline:"center", behavior:"instant" });
      await sleep(120);
      return visualFrame({ ...args, prepare:false });
    }
    if (outside) fail("OUT_OF_VIEW", "控件仍在可见区域外。");
    if (covered && range && args.scope === "local") fail("PICKER_COVERED", "控件被月份弹层遮挡。");
    if (covered && args.scope !== "viewport" && !(args.scope === "picker" && range)) {
      fail("COVERED", "控件被遮挡。");
    }
    if (args.scope === "picker" && !range) fail("TARGET_CHANGED", "月份弹层已关闭。");
    let picker;
    if (range) {
      // Restrict the local fallback to the calendar itself, not its wrapper
      // (a portal may cover the entire viewport).
      const boxes = [...range.headers, ...range.parts.keys()].map(node => node.getBoundingClientRect());
      const left = Math.max(0, Math.min(...boxes.map(r => r.left)) - 3);
      const top = Math.max(0, Math.min(...boxes.map(r => r.top)) - 3);
      const right = Math.min(innerWidth, Math.max(...boxes.map(r => r.right)) + 3);
      const bottom = Math.min(innerHeight, Math.max(...boxes.map(r => r.bottom)) + 3);
      picker = { x:left, y:top, width:right-left, height:bottom-top, layout:range.layout,
        clipped:boxes.some(r => r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) };
      if (args.scope === "picker" && (picker.width > 1150 || picker.height > 760 ||
          picker.width < 2 || picker.height < 2)) fail("OUT_OF_VIEW", "月份弹层超出范围。");
    }
    const box = r => ({ x:r.x, y:r.y, width:r.width, height:r.height });
    const masks = [];
    const selector = "input,textarea,select,[contenteditable],[role=textbox],iframe,frame,object,embed,[data-private]";
    const visit = root => {
      for (const field of root.querySelectorAll(selector)) {
        if (field === el && field instanceof HTMLInputElement && !field.value && !field.hasAttribute("data-private")) continue;
        const area = field.getBoundingClientRect();
        if (area.width && area.height && area.right >= 0 && area.bottom >= 0 &&
            area.x < innerWidth && area.y < innerHeight) {
          const sensitive = field.matches('input[type="password" i], input[type="file" i], [autocomplete*="password" i], [autocomplete~="one-time-code" i], [autocomplete*="cc-" i], [data-private]');
          masks.push({ ...box(area), sensitive });
        }
      }
      for (const child of root.querySelectorAll("*")) {
        if (child.shadowRoot) visit(child.shadowRoot);
      }
    };
    visit(document);
    return { viewport, rect:box(rect), masks, documentId, picker, contextOnly:covered };
  }

  const commands = {
    visual_frame: visualFrame,
    ping() {
      return {
        title: document.title,
        url: location.href,
        ready_state: document.readyState
      };
    },

    async snapshot(args) {
      let snap = buildSnapshot(args);

      // Empty/partial snapshots during an SPA transition are usually not a
      // real page state. Give the page one short chance to render before the
      // model starts clicking.
      if (args.no_wait !== true && snap.elements.length < 5) {
        await sleep(400);
        snap = buildSnapshot(args);
      }

      if (args.no_wait === true) {
        snap.ready = document.readyState === "complete";
        snap.stable = false;
        snap.pending = !snap.ready;
        return snap;
      }

      const signature = snap.elements
        .map((element) => `${element.id}:${element.name}:${element.role}`)
        .join("|");
      const version = mutationVersion;
      await sleep(120);
      const refreshed = buildSnapshot(args);
      const refreshedSignature = refreshed.elements
        .map((element) => `${element.id}:${element.name}:${element.role}`)
        .join("|");
      refreshed.ready = document.readyState === "complete";
      refreshed.stable =
        version === mutationVersion && signature === refreshedSignature;
      refreshed.pending = !refreshed.ready || !refreshed.stable;
      refreshed.dom_version = mutationVersion;
      return refreshed;
    },

    async wait_for(args) {
      const text = cleanText(args.text, 200);
      if (!text) throw new Error("请提供要等待的页面文字。");
      const timeout = Math.max(
        500,
        Math.min(Number(args.timeout_ms) || 4000, 15000)
      );
      const started = Date.now();
      while (Date.now() - started < timeout) {
        const body = document.body?.innerText || "";
        if (body.includes(text)) {
          return {
            found: true,
            text,
            elapsed_ms: Date.now() - started,
            url: location.href
          };
        }
        await sleep(200);
      }
      const error = new Error(
        `等待「${text}」超时（${timeout}ms）。请 read_page 检查当前页面状态。`
      );
      error.code = "WAIT_TIMEOUT";
      throw error;
    },

    inspect(args) {
      let el;
      let elementId = "";

      if (args.element_id) {
        const resolved = resolveElement(args.element_id);
        el = resolved.el;
        elementId = resolved.elementId;
      } else {
        el =
          document.activeElement instanceof Element
            ? document.activeElement
            : document.body;
      }

      if (!(el instanceof Element)) {
        throw new Error("找不到可检查的目标元素。");
      }

      const target = describeTarget(el, elementId);
      if (args.forApproval) {
        preview = {
          id: crypto.getRandomValues(new Uint32Array(4)).join("-"),
          el: new WeakRef(el), elementId, signature: targetSignature(target, el)
        };
      }
      return {
        ...(args.forApproval ? {
          approvalId: preview.id, documentId,
          visualId: elementId || elementIdByNode.get(el) || ""
        } : {}),
        target,
        page: {
          title: cleanText(document.title, 240),
          url: location.href
        }
      };
    },

    async click(args) {
      const { el, elementId } = resolveElement(args.element_id);

      if (el instanceof HTMLSelectElement) {
        throw new Error("这是下拉选择框，请改用 select_option。");
      }
      if (isDisabled(el)) {
        throw new Error(`元素「${getElementName(el)}」当前被禁用，无法点击。`);
      }

      const datePart = currentMonthPart(el, elementId);
      const name = datePart?.label || getElementName(el);
      const role =
        getRole(el) === "element" && !isInteractive(el)
          ? "clickable"
          : getRole(el);
      await bringIntoView(el);
      if (datePart) {
        const r = el.getBoundingClientRect();
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) {
          el.scrollIntoView({ block:"center", inline:"center", behavior:"instant" });
          await sleep(120);
          args.recheck();
        }
      }

      const blocker = findPointerBlocker(el);
      if (blocker) {
        const blockerName = getElementName(blocker);
        throw new Error(
          `目标被 ${blocker.tagName.toLowerCase()}「${blockerName}」遮挡，未执行点击。请先关闭弹层或滚动页面后重试。`
        );
      }

      const control = describeControl(el);
      const strategies = datePart ? ["pointer"] : getClickStrategies(el);
      // Prepare focus before measuring state so a focus ring/tabindex change is
      // not mistaken for a successful click. Let MutationObserver callbacks
      // flush before taking the baseline.
      // Focusing a grid cell can blur the editor and destroy its popup.
      if (!datePart) makeFocusable(el);
      await sleep(50);
      args.recheck();
      let clickTarget = el;
      if (datePart) {
        currentMonthPart(el, elementId);
        const r = el.getBoundingClientRect();
        clickTarget = el.getRootNode().elementFromPoint(r.left+r.width/2, r.top+r.height/2);
        if (!clickTarget || !composedContains(el, clickTarget)) {
          throw Object.assign(new Error("月份控件被遮挡或在屏幕外，未点击。请扩大网页可见区域并重读弹层。"), {code:"TARGET_CHANGED"});
        }
      }
      const before = clickStateDigest(el);
      const attempts = [];
      let changed = false;
      let usedStrategy = "";

      for (const strategy of strategies) {
        try {
          runClickStrategy(clickTarget, strategy);
        } catch (error) {
          attempts.push({
            strategy,
            changed: false,
            error: error?.message || String(error)
          });
          continue;
        }

        await sleep(240);
        const after = clickStateDigest(el);
        const didChange = after !== before;
        attempts.push({ strategy, changed: didChange });
        // A confirmed submission may finish asynchronously. Never dispatch
        // multiple activations based on a single user approval.
        if (args.singleActivation && !didChange) break;
        if (didChange) {
          changed = true;
          usedStrategy = strategy;
          break;
        }
      }

      flashTarget(el);

      return {
        ok: true,
        message: changed
          ? `已点击 [${elementId}] ${role}「${name}」，策略 ${usedStrategy} 观察到页面变化。`
          : `已点击 [${elementId}] ${role}「${name}」，但未观察到状态变化（尝试：${attempts
              .map((item) => item.strategy)
              .join(" → ")}）。`,
        element_id: elementId,
        name,
        role,
        control_type: control.control_type,
        state_changed: changed,
        strategy: usedStrategy,
        attempts,
        url: location.href,
        note: changed
          ? "点击已触发，页面可能正在更新；请重新读取页面确认结果。"
          : "没有观察到状态变化。请用 inspect_control 检查控件，或 wait_for 等页面更新；不要连续重复点击。"
      };
    },

    async type_text(args) {
      const { el, elementId } = resolveElement(args.element_id);
      if (currentMonthPart(el, elementId)?.kind === "endpoint") {
        throw Object.assign(new Error("双栏月份选择器共用编辑状态，未输入。请按年月点击月份格并读回两个端点。"), {code:"MONTH_RANGE"});
      }
      const text = String(args.text ?? "");
      const clear = args.clear !== false;

      if (el instanceof HTMLSelectElement) {
        throw new Error("这是下拉选择框，请改用 select_option。");
      }
      if (isDisabled(el) || el.readOnly) {
        throw new Error("目标输入框被禁用或只读。");
      }

      const editable =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el.isContentEditable;

      if (!editable) {
        throw new Error("目标元素不是可编辑的输入框。");
      }

      await bringIntoView(el);

      args.recheck();
      const blocker = findPointerBlocker(el);
      if (blocker) {
        throw new Error(
          `输入框被 ${blocker.tagName.toLowerCase()}「${getElementName(blocker)}」遮挡，未执行输入。请先关闭弹层后重试。`
        );
      }

      flashTarget(el);
      el.focus({ preventScroll: true });
      if (!el.isContentEditable) {
        await sleep(40);
        if (!el.isConnected || el.getRootNode().activeElement !== el) {
          throw Object.assign(new Error("输入焦点已跳转，未写入。请重新读取当前控件。"), {code:"TARGET_CHANGED"});
        }
        args.recheck();
      }

      if (el.isContentEditable) {
        const selection = window.getSelection();
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(el);
          if (!clear) range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }

        // Rich editors (Feishu's bitable editor included) keep their own model
        // and often ignore a synthetic InputEvent. execCommand goes through the
        // browser editing pipeline, producing the input events the editor
        // listens to.
        let inserted = false;
        try {
          inserted = document.execCommand("insertText", false, text);
        } catch {
          inserted = false;
        }

        const current = el.innerText || "";
        const normalize = (value) =>
          value.replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
        if (
          !inserted ||
          (clear && normalize(current) !== normalize(text))
        ) {
          el.textContent = clear ? text : `${current}${text}`;
          dispatchInput(el, text);
        } else {
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }

        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }

        // Rich editors often debounce their form state; give them a beat before
        // the model immediately clicks "继续"/"下一步".
        await sleep(450);
      } else {
        const next = clear ? text : `${el.value || ""}${text}`;
        setNativeValue(el, next);
        dispatchInput(el, text);
        try {
          el.setSelectionRange(next.length, next.length);
        } catch {
          // Some input types do not support selection ranges.
        }
      }

      const normalizeValue = (value) =>
        String(value || "").replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
      const actual = el.isContentEditable ? el.innerText : el.value;
      const verified =
        normalizeValue(actual) === normalizeValue(text) ||
        normalizeValue(actual).includes(normalizeValue(text).slice(0, 80));
      const submitted = Boolean(args.submit) && verified && el.isConnected ? pressEnter(el) : false;

      return {
        ok: true,
        message: `已在 [${elementId}]「${getElementName(el)}」输入 ${text.length} 个字符${submitted ? "并尝试提交" : ""}${verified ? "" : "，但读回值与输入不一致"}。`,
        element_id: elementId,
        name: getElementName(el),
        typed_length: text.length,
        submitted,
        verified,
        sensitive: el instanceof HTMLInputElement && el.type === "password",
        note: verified
          ? submitted
            ? "输入已提交，请重新读取页面确认结果。"
            : "文字已填入，尚未提交。"
          : "编辑器没有同步输入内容。请 inspect_control 后换输入策略，不要重复输入同一段文字。"
      };
    },

    async select_option(args) {
      const { el, elementId } = resolveElement(args.element_id);
      const normalizeOption = (value) =>
        cleanText(value, 160)
          .toLowerCase()
          .replace(/\s+/g, "")
          .replace(/＋/g, "+")
          .replace(/[−–—]/g, "-");
      const wanted = normalizeOption(args.option);
      if (!wanted) throw new Error("请提供要选择的选项文本或 value。");

      if (el instanceof HTMLSelectElement) {
        if (isDisabled(el)) {
          throw new Error("下拉选择框当前被禁用。");
        }

        await bringIntoView(el);
        args.recheck();
        const blocker = findPointerBlocker(el);
        if (blocker) {
          throw new Error(
            `下拉框被 ${blocker.tagName.toLowerCase()}「${getElementName(blocker)}」遮挡，未执行选择。`
          );
        }

        const options = Array.from(el.options);
        const match =
          options.find(
            (option) => normalizeOption(option.value) === wanted
          ) ||
          options.find(
            (option) => normalizeOption(option.textContent) === wanted
          ) ||
          options.find((option) =>
            normalizeOption(option.textContent).includes(wanted)
          );

        if (!match) {
          throw new Error(
            `未找到选项「${args.option}」。可选：${options
              .slice(0, 15)
              .map((option) => cleanText(option.textContent))
              .join(" / ")}`
          );
        }

        flashTarget(el);
        setNativeValue(el, match.value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));

        return {
          ok: true,
          message: `已选择 [${elementId}]「${cleanText(match.textContent)}」。`,
          element_id: elementId,
          value: match.value,
          option: cleanText(match.textContent)
        };
      }

      const custom = findCustomSelect(el);
      if (!custom) {
        throw new Error(
          "目标不是原生下拉，也不是可识别的自定义下拉控件。请指向显示“请选择选项”或当前值的下拉控件。"
        );
      }

      const { menu, container } = custom;
      if (isDisabled(menu) || isDisabled(el)) {
        throw new Error("下拉选择框当前被禁用。");
      }

      await bringIntoView(menu);
      args.recheck();
      const blocker = findPointerBlocker(menu);
      if (blocker) {
        throw new Error(
          `下拉框被 ${blocker.tagName.toLowerCase()}「${getElementName(blocker)}」遮挡，未执行选择。`
        );
      }

      const opened =
        menu.classList.contains("opened") ||
        menu.getAttribute("aria-expanded") === "true";
      if (!opened) {
        flashTarget(menu);
        menu.click();
        await sleep(220);
      }

      const optionRoot =
        container ||
        menu.parentElement?.querySelector(".b-select-dropdown-container");
      if (!optionRoot) {
        throw new Error("没有找到下拉选项容器。");
      }

      const options = Array.from(
        optionRoot.querySelectorAll(
          "li.b-select-option, [role='option'], .b-select-option"
        )
      );
      const textOf = (option) => cleanText(option.innerText || option.textContent);
      const match =
        options.find((option) => normalizeOption(textOf(option)) === wanted) ||
        options.find((option) =>
          normalizeOption(textOf(option)).includes(wanted)
        );

      if (!match) {
        throw new Error(
          `未找到选项「${args.option}」。可选：${options
            .slice(0, 20)
            .map(textOf)
            .filter(Boolean)
            .join(" / ")}`
        );
      }

      const optionText = textOf(match);
      flashTarget(match);
      match.click();
      await sleep(180);

      // Some custom selects attach the handler to the inner tag, not the li.
      if (menu.classList.contains("opened")) {
        match
          .querySelector(".ud__tag__content, .ud__tag, [role='option']")
          ?.click();
        await sleep(180);
      }

      return {
        ok: true,
        message: `已选择 [${elementId}]「${optionText}」。`,
        element_id: elementId,
        option: optionText,
        custom: true,
        value: cleanText(menu.innerText || optionText, 120)
      };
    },

    async press_key(args) {
      const rawKey = String(args.key || "").trim();
      const key =
        rawKey === "Space" || rawKey === "Spacebar" ? " " : rawKey;
      const allowed = new Set([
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
        " "
      ]);

      if (!allowed.has(key)) {
        throw new Error(`不支持的按键：${rawKey}`);
      }

      let active =
        document.activeElement instanceof Element ? document.activeElement : document.body;

      let submitted = false;
      let activated = false;
      let moved = null;

      if (key === "Tab") {
        const next = focusNextElement();
        if (next) {
          active = next;
        }
      } else {
        active.focus?.({ preventScroll: true });
        if (key === "Enter") {
          submitted = pressEnter(active);
        } else if (key === " ") {
          activated = pressSpace(active);
        } else if (key === "ArrowUp" || key === "ArrowLeft") {
          moved = moveSelection(active, -1);
          if (!moved) dispatchKey(active, key);
        } else if (key === "ArrowDown" || key === "ArrowRight") {
          moved = moveSelection(active, 1);
          if (!moved) dispatchKey(active, key);
        } else {
          dispatchKey(active, key);
        }
      }

      return {
        ok: true,
        message:
          key === "Tab"
            ? `已将焦点移到「${getElementName(active)}」。`
            : `已向当前焦点发送按键 ${rawKey}${submitted ? " 并提交表单" : ""}${
                activated ? " 并激活控件" : ""
              }${moved ? `，选中「${moved}」` : ""}。`,
        key,
        submitted,
        activated,
        selected: moved,
        active_element: getElementName(active),
        active_role: getRole(active),
        active_tag: active.tagName.toLowerCase()
      };
    },

    async scroll(args) {
      const direction = String(args.direction || "down");
      const containers = findScrollableElements();
      const container = containers[0] || null;
      const viewportHeight = container?.clientHeight || window.innerHeight || 800;
      const requested = Number(args.amount);
      const amount =
        Number.isFinite(requested) && requested > 0
          ? Math.min(requested, 6000)
          : Math.round(viewportHeight * 0.8);

      if (!["down", "up", "top", "bottom"].includes(direction)) {
        throw new Error("direction 必须是 down、up、top 或 bottom。");
      }

      if (container) {
        let top = container.scrollTop;
        if (direction === "down") top += amount;
        else if (direction === "up") top -= amount;
        else if (direction === "top") top = 0;
        else if (direction === "bottom") top = container.scrollHeight;
        container.scrollTop = Math.max(0, top);
      } else {
        let top = window.scrollY;
        if (direction === "down") top += amount;
        else if (direction === "up") top -= amount;
        else if (direction === "top") top = 0;
        else if (direction === "bottom") {
          top = Math.max(
            document.documentElement.scrollHeight,
            document.body.scrollHeight
          );
        }
        window.scrollTo(0, Math.max(0, top));
      }

      await sleep(180);

      const scrollTop = container ? container.scrollTop : window.scrollY;
      const pageHeight = container
        ? container.scrollHeight
        : document.documentElement.scrollHeight;
      const visibleHeight = container ? container.clientHeight : window.innerHeight;
      const maxScroll = Math.max(0, pageHeight - visibleHeight);
      const label =
        direction === "down"
          ? "下"
          : direction === "up"
            ? "上"
            : direction === "top"
              ? "顶部"
              : "底部";

      return {
        ok: true,
        message: container
          ? `已向${label}滚动内容区「${getContainerName(container)}」。`
          : `已向${label}滚动页面。`,
        direction,
        target: container ? "container" : "window",
        container_name: container ? getContainerName(container) : "",
        scroll_y: Math.round(scrollTop),
        page_height: Math.round(pageHeight),
        viewport_height: Math.round(visibleHeight),
        at_bottom: scrollTop >= maxScroll - 4,
        window_scroll_y: Math.round(window.scrollY),
        page_updated: true
      };
    }
  };

  async function handleCommand(message) {
    const command = message?.command;
    if (!command || typeof commands[command] !== "function") {
      return { ok: false, error: `未知命令：${String(command)}` };
    }

    try {
      const args = message.args || {};
      const recheck = takePreview(message.binding, args, command);
      recheck();
      const result = await commands[command]({ ...args, recheck, singleActivation: message.binding?.confirmed });
      return { ok: true, ...result };
    } catch (error) {
      return {
        ok: false,
        error: error?.message || String(error),
        code: error?.code || "COMMAND_FAILED"
      };
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== "PP_CMD") return false;

    handleCommand(message)
      .then(sendResponse)
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || String(error)
        })
      );

    return true;
  });
})();
