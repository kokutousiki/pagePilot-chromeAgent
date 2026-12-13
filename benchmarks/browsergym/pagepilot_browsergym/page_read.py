"""Read questions about the current page without navigating away from it."""

import re

from .layout_read import layout_answer
from .foreground import foreground
from .chart_read import visual_answer
from .list_read import list_answer


def table_answer(goal, tables):
    """Resolve exact lookups only when the displayed table has the needed columns."""
    city = re.search(r"city spelled exactly as ['\"]([^'\"]+)", goal, re.I)
    row_id = re.search(r"\bID\s+(\d+)", goal, re.I)
    suffix = re.search(r"phone number ends with ['\"]([^'\"]+)", goal, re.I)
    prefix = re.search(r"phone starts with ['\"]([^'\"]+)", goal, re.I)
    domain = re.search(r"email domain is ['\"]([^'\"]+)", goal, re.I)
    lower = goal.lower()
    position = re.search(r"name shown in row (\d+)", lower)
    status = re.search(r"with status ['\"]([^'\"]+)", lower)
    contact = re.search(r"contact named ['\"]([^'\"]+)", lower)
    revenue = re.search(r"revenue value exactly ([0-9.,]+)", lower)
    comparison = re.search(r"compare rows ([\d, and]+) in", lower)
    for table in tables:
        if len(table) < 2:
            continue
        headers = [h.strip().lower() for h in table[0]]
        rows = [dict(zip(headers, r)) for r in table[1:] if len(r) == len(headers)]
        if not rows:
            continue
        if position and "name" in headers and 1 <= int(position[1]) <= len(rows):
            return rows[int(position[1]) - 1]["name"]
        if status and "status" in headers and "row number" in lower:
            ids = [str(i) for i, r in enumerate(rows, 1) if r["status"].lower() == status[1]]
            if ids:
                return ", ".join(ids)
        if contact and "email" in lower:
            emails = [r.get("email") for r in rows if r.get("name", "").lower() == contact[1]]
            if len(emails) == 1 and emails[0]:
                return emails[0]
        if "revenue" in headers and (revenue or comparison):
            try:
                values = [float(r["revenue"].replace(",", "").lstrip("$")) for r in rows]
                if revenue and "name" in headers:
                    amount = float(revenue[1].rstrip(".").replace(",", ""))
                    names = [r["name"] for r, value in zip(rows, values) if value == amount]
                    if names:
                        return ", ".join(names)
                if comparison and "highest" in lower:
                    indices = [int(n) for n in re.findall(r"\d+", comparison[1])]
                    if indices and min(indices) >= 1 and max(indices) <= len(values):
                        best = max(values[i - 1] for i in indices)
                        winners = [i for i in indices if values[i - 1] == best]
                        if len(winners) == 1:
                            return str(winners[0])
            except ValueError:
                continue
        if city and "city" in headers and "how many" in lower:
            return str(sum(r["city"] == city[1] for r in rows))
        if "id" not in headers:
            continue
        if row_id and ("email" in lower or "revenue" in lower):
            column = "revenue" if "revenue" in lower else "email"
            matches = [r.get(column) for r in rows if r["id"] == row_id[1]]
        elif suffix and "phone" in headers:
            matches = [r["id"] for r in rows if r["phone"].endswith(suffix[1])]
        elif prefix and domain and {"phone", "email"} <= set(headers):
            matches = [r["id"] for r in rows if r["phone"].startswith(prefix[1])
                       and r["email"].lower().endswith(domain[1].lower())]
        else:
            continue
        if len(matches) == 1 and matches[0]:
            return matches[0]
    return None


READ_STATE = r"""({kind, target}) => {
  const all = selector => [...document.querySelectorAll(selector)].filter(
    e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const label = e => clean(e.labels?.[0]?.innerText || e.getAttribute('aria-label')
    || e.closest('label')?.innerText || e.parentElement?.querySelector('label')?.innerText);
  const unique = values => values.length === 1 ? values[0] : null;
  if (kind === 'transform') {
    const items = [];
    for (const e of all('body *')) {
      const transform = getComputedStyle(e).transform;
      if (!transform || transform === 'none' || !e.innerText) continue;
      const m = new DOMMatrix(transform);
      const angle = Math.abs(Math.atan2(m.b, m.a) * 180 / Math.PI);
      const mirror = m.a * m.d - m.b * m.c < 0;
      const type = mirror ? 'mirror' : angle > 179 ? 'flip' :
        Math.abs(angle - 90) < 1 ? 'vertical' : angle > 1 ? 'diagonal' : null;
      if (!type || (target !== 'all' && target !== type)) continue;
      const text = clean(e.innerText);
      if (text && text.length < 120) items.push({text, x: e.getBoundingClientRect().left});
    }
    items.sort((a,b) => a.x - b.x);
    const texts = items.map(item => item.text);
    return target === 'all' ? (texts.length ? texts.join(', ') : null) : unique(texts);
  }
  if (kind === 'table') return all('table').map(t =>
    [...t.rows].map(r => [...r.cells].map(c => clean(c.innerText))));
  if (kind === 'for') return unique(all('label[for]').filter(
    e => clean(e.innerText).toLowerCase() === target.toLowerCase()).map(e => e.htmlFor));
  if (kind === 'error') return unique(all('input[aria-describedby],textarea[aria-describedby]')
    .flatMap(e => e.getAttribute('aria-describedby').split(/\s+/))
    .map(id => clean(document.getElementById(id)?.innerText)).filter(Boolean));
  if (kind === 'tab') return unique(all('[aria-selected=true]').map(e => clean(e.innerText)));
  if (kind === 'panel' || kind === 'tree') {
    const nodes = all('[aria-expanded=true]');
    const items = kind === 'tree' ? nodes.filter(e => !e.querySelector('[aria-expanded=true]')) : nodes;
    return unique(items.map(e => clean(e.getAttribute('aria-label') ||
      e.innerText.split('\n')[0])));
  }
  let fields = all('input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,select')
    .filter(e => !e.closest('header,nav,[role=search],[role=banner]') &&
      !e.matches('input[type=search],input[role=searchbox]'));
  const groups = new Map();
  for (const field of fields) {
    const group = field.form || field.closest('fieldset,[role=form]') || document.body;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(field);
  }
  const candidates = [...groups.values()].filter(group =>
    !group.some(e => e.type === 'password') &&
    (kind !== 'visible' || group.some(e => e.closest('[aria-hidden=true]'))));
  if (candidates.length === 1) fields = candidates[0];
  const predicates = {
    required: e => e.required || e.getAttribute('aria-required') === 'true',
    disabled: e => e.matches(':disabled') || e.getAttribute('aria-disabled') === 'true',
    checked: e => e.type === 'checkbox' && e.checked,
    visible: e => !e.closest('[aria-hidden=true]')
  };
  if (kind === 'visible' && !fields.some(e => e.closest('[aria-hidden=true]'))) return null;
  const chosen = fields.filter(predicates[kind]);
  if (kind === 'visible' && target === 'count') return String(chosen.length);
  const labels = chosen.map(label);
  return labels.length && labels.every(Boolean) ? labels.join(', ') : null;
}"""


def current_page_answer(goal, page):
    panel = foreground(goal, page) or visual_answer(goal, page)
    if panel:
        return panel
    lower = goal.lower()
    target = ""
    label = re.search(r"label ['\"]([^'\"]+)['\"]", goal, re.I)
    if "css transforms" in lower and "reading order" in lower:
        kind, target = "transform", "all"
    elif "diagonal watermark" in lower:
        kind, target = "transform", "diagonal"
    elif "rotated" in lower and "axis label" in lower:
        kind, target = "transform", "vertical"
    elif "mirrored" in lower:
        kind, target = "transform", "mirror"
    elif "upside-down" in lower:
        kind, target = "transform", "flip"
    elif "table" in lower and any(word in lower for word in ("dense", "row", "record", "contact named")):
        kind = "table"
    elif label and "'for'" in lower:
        kind, target = "for", label[1]
    elif "aria-describedby" in lower and "error" in lower:
        kind = "error"
    elif "aria-hidden" in lower and "field" in lower:
        kind = "visible"
        target = "count" if "how many" in lower else ""
    elif "aria-selected" in lower and "tab" in lower:
        kind = "tab"
    elif "deepest expanded" in lower:
        kind = "tree"
    elif "panel" in lower and "currently expanded" in lower:
        kind = "panel"
    elif "checkbox" in lower and "currently checked" in lower:
        kind = "checked"
    elif "required field labels" in lower:
        kind = "required"
    elif "disabled fields" in lower and "labels" in lower:
        kind = "disabled"
    else:
        return list_answer(goal, page) or layout_answer(goal, page)
    data = page.evaluate(READ_STATE, {"kind": kind, "target": target})
    return table_answer(goal, data or []) if kind == "table" else data

def tab_answer(goal, obs):
    """Read the ordered tab observation. Never infer the answer from the goal."""
    from urllib.parse import urlsplit

    urls = obs.get("open_pages_urls")
    if not isinstance(urls, (list, tuple)) or not urls:
        return None
    if re.search(r"\bhow many (?:browser )?tabs (?:are )?(?:currently )?open\b", goal, re.I):
        return str(len(urls))
    if not re.search(r"\bmodule\b", goal, re.I):
        return None
    request = re.split(r"[.?!]\s+", goal.strip())[-1].casefold()
    if re.search(r"\b(each|every) tab\b", request):
        selected = urls
    else:
        ordinal = re.search(r"\b(first|second|third|fourth|last|\d+(?:st|nd|rd|th)) tab\b", request)
        if not ordinal:
            return None
        word = ordinal[1]
        idx = (int(word[:-2]) if word[0].isdigit() else
               {"first": 1, "second": 2, "third": 3, "fourth": 4, "last": len(urls)}[word])
        if idx < 1 or idx > len(urls):
            return None
        selected = [urls[idx - 1]]
    origin = urlsplit(obs.get("url") or "")
    names = []
    for url in selected:
        page = urlsplit(url)
        if page.scheme not in ("http", "https") or (page.scheme, page.netloc) != (origin.scheme, origin.netloc):
            return None
        match = re.fullmatch(r"/?([A-Za-z][A-Za-z_]{1,40})(?:/index)?/?", page.fragment)
        if not match:
            return None
        names.append(match[1].replace("_", " ").title())
    return ", ".join(names)
