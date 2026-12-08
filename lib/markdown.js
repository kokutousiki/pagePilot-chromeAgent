/**
 * Small, dependency-free Markdown renderer for assistant messages.
 * Everything is created as DOM nodes and inserted with textContent, so model
 * output (which may quote untrusted page content) cannot inject HTML.
 */

const INLINE_PATTERN =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((?:https?:\/\/)[^\s)]+\)|https?:\/\/[^\s<]+)/g;

function safeUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:") return url.href;
  } catch {
    // Not a valid URL: render as plain text.
  }
  return "";
}

function appendLink(container, label, url) {
  const href = safeUrl(url);
  if (!href) {
    container.append(document.createTextNode(label));
    return;
  }
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  container.append(link);
}

function appendInline(container, text) {
  let lastIndex = 0;
  const pattern = new RegExp(INLINE_PATTERN.source, "g");
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      container.append(document.createTextNode(text.slice(lastIndex, match.index)));
    }

    const token = match[0];

    if (token.startsWith("`") && token.endsWith("`")) {
      const code = document.createElement("code");
      code.textContent = token.slice(1, -1);
      container.append(code);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      container.append(strong);
    } else {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        appendLink(container, linkMatch[1], linkMatch[2]);
      } else {
        const trailing = token.match(/[.,;:!?，。；：！？]+$/)?.[0] || "";
        const url = trailing ? token.slice(0, -trailing.length) : token;
        appendLink(container, url, url);
        if (trailing) container.append(document.createTextNode(trailing));
      }
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    container.append(document.createTextNode(text.slice(lastIndex)));
  }
}

function flushParagraph(container, lines) {
  if (!lines.length) return;
  const paragraph = document.createElement("p");
  lines.forEach((line, index) => {
    if (index > 0) paragraph.append(document.createElement("br"));
    appendInline(paragraph, line);
  });
  container.append(paragraph);
}

function createList(ordered) {
  return document.createElement(ordered ? "ol" : "ul");
}

function appendListItem(list, text) {
  const item = document.createElement("li");
  appendInline(item, text);
  list.append(item);
}

export function renderMarkdown(text) {
  const root = document.createElement("div");
  root.className = "md";

  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let paragraph = [];
  let list = null;
  let listOrdered = null;
  let inCode = false;
  let codeLines = [];
  let codeLanguage = "";

  const flushList = () => {
    if (list) {
      root.append(list);
      list = null;
      listOrdered = null;
    }
  };

  const flushAll = () => {
    flushParagraph(root, paragraph);
    paragraph = [];
    flushList();
  };

  for (const line of lines) {
    if (inCode) {
      if (/^```/.test(line.trim())) {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        if (codeLanguage) code.dataset.language = codeLanguage;
        code.textContent = codeLines.join("\n");
        pre.append(code);
        root.append(pre);
        inCode = false;
        codeLines = [];
        codeLanguage = "";
      } else {
        codeLines.push(line);
      }
      continue;
    }

    const fence = line.match(/^\s*```([\w.+-]*)\s*$/);
    if (fence) {
      flushAll();
      inCode = true;
      codeLanguage = fence[1] || "";
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushAll();
      const level = Math.min(heading[1].length + 2, 6);
      const element = document.createElement(`h${level}`);
      appendInline(element, heading[2].trim());
      root.append(element);
      continue;
    }

    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushAll();
      const blockquote = document.createElement("blockquote");
      appendInline(blockquote, quote[1]);
      root.append(blockquote);
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph(root, paragraph);
      paragraph = [];
      const isOrdered = Boolean(ordered);
      if (!list || listOrdered !== isOrdered) {
        flushList();
        list = createList(isOrdered);
        listOrdered = isOrdered;
      }
      appendListItem(list, (unordered || ordered)[1]);
      continue;
    }

    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      flushAll();
      root.append(document.createElement("hr"));
      continue;
    }

    if (list) flushList();
    paragraph.push(line);
  }

  if (inCode) {
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = codeLines.join("\n");
    pre.append(code);
    root.append(pre);
  }
  flushAll();

  return root;
}
