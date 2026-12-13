"""Read-only Magento grid planning. No stock mutation or implicit confirmation."""
from __future__ import annotations

import json
import re
from urllib.parse import urlsplit

COLORS = r"black|blue|brown|gray|green|grey|orange|pink|purple|red|white|yellow"
STOCK = re.compile(r"\b(stock|inventory|received|arrived|quantity)\b", re.I)


def product_term(goal):
    """Return the product name, excluding dimensions and receipt quantities."""
    if STOCK.search(goal):
        match = re.search(rf"\b\d+\s+(?:{COLORS})\s+(.+?)(?=\s+(?:with|of|in)\s+|,|$)", goal, re.I)
    else:
        match = re.search(r"\bof\s+(?:the\s+)?(.+)$", goal, re.I)
        if not match:
            match = re.search(rf"\bto\s+(?:{COLORS})(?:\s+and\s+(?:{COLORS}))*\s+(.+)$", goal, re.I)
    return match[1].strip(" .,") if match else ""


def receipt_lines(goal):
    """Return requested deltas per explicit size and color, or defer the whole batch."""
    if not re.search(r"\b(received|arrived)\b", goal, re.I):
        return []
    if re.search(r"\b(all|every|each|or|except)\b", goal, re.I):
        return []
    term = product_term(goal)
    if not term:
        return []
    parts = re.split(r"\s+and\s+", goal, flags=re.I)
    lines = []
    for i, clause in enumerate(parts):
        pattern = rf"(\d+)\s+({COLORS})\s+(?:(.+?)\s+)?(?:with|of)\s+size\s+([\w.-]+)"
        if i == 0:
            pattern = r"(?:we['’]ve received\s+|received\s+)?" + pattern
        match = re.fullmatch(pattern + r"(?:\s+arrived)?(?:,\s*(?:please\s+)?update (?:the )?(?:stock|inventory))?[.]?",
                             clause.strip(), re.I)
        if not match or (match[3] and match[3].casefold() != term.casefold()):
            return []
        size = match[4].rstrip(".")
        if not size or int(match[1]) == 0:
            return []
        lines.append((term, size, match[2], int(match[1])))
    return lines


def product_key(name, kind):
    # Magento can retain trailing spaces in a parent label before appending variant axes.
    parts = name.rsplit("-", 2) if kind == "Simple Product" else [name]
    return tuple(" ".join(re.sub("[™®]", "", part).casefold().split()) for part in parts)


def exact_targets(goal, rows):
    """Require one distinct visible SKU per requested product, with no partial plan."""
    if STOCK.search(goal):
        targets = [(f"{term}-{size}-{color}", "Simple Product", qty)
                   for term, size, color, qty in receipt_lines(goal)]
    else:
        targets = [(product_term(goal), "Configurable Product", None)]
    selected = []
    used = set()
    for name, kind, delta in targets:
        matches = [row for row in rows if name and product_key(row["name"], kind) == product_key(name, kind)
                   and row["type"].casefold() == kind.casefold()]
        if len(matches) != 1:
            return []
        row = matches[0]
        sku = row["sku"].strip().casefold()
        if not sku or sku in used or sum(r["sku"].strip().casefold() == sku for r in rows) != 1:
            return []
        used.add(sku)
        selected.append((row, delta))
    return selected


GRID = r"""() => {
  const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const search = [...document.querySelectorAll('#fulltext, input[name="fulltext"]')].find(visible);
  const rows = [];
  for (const table of document.querySelectorAll('table')) {
    if (!visible(table)) continue;
    const head = [...table.querySelectorAll('thead tr')].find(r =>
      [...r.cells].some(c => c.innerText.trim().toLowerCase() === 'sku'));
    if (!head) continue;
    const keys = [...head.cells].map(c => c.innerText.trim().toLowerCase());
    if (!['name','type','sku'].every(k => keys.includes(k))) continue;
    for (const tr of table.querySelectorAll('tbody tr')) {
      if (!visible(tr) || tr.cells.length !== keys.length) continue;
      const value = k => tr.cells[keys.indexOf(k)].innerText.trim();
      const edit = [...tr.querySelectorAll('a')].filter(a => visible(a) && a.innerText.trim() === 'Edit');
      rows.push({name:value('name'),type:value('type'),sku:value('sku'),
                 quantity:keys.includes('quantity') ? value('quantity') : '',
                 bid:edit.length === 1 ? edit[0].getAttribute('bid') : null});
    }
  }
  const count = document.body.innerText.match(/([0-9,]+) records? found/i);
  return {rows, complete:!!count && Number(count[1].replace(/,/g,''))===rows.length, search:search?.getAttribute('bid'), value:search?.value,
          busy:[...document.querySelectorAll('.loading-mask,[aria-busy=true]')].some(visible)};
}"""


def plan_grid(goal, state, phase):
    term = product_term(goal)
    if not term or phase >= 5:
        return None
    if state.get("busy"):
        return ("noop()", phase + 1) if phase < 2 else None
    targets = exact_targets(goal, state["rows"])
    if targets:
        row = targets[0][0]
        if row.get("bid"):
            return f'click({json.dumps(row["bid"])})', 5
        return None
    bid = state.get("search")
    if not bid or phase >= 4:
        return None
    if phase < 3 and state.get("value", "").casefold() != term.casefold():
        return f"fill({json.dumps(bid)}, {json.dumps(term)})", 3
    if state.get("value", "").casefold() == term.casefold():
        return f'press({json.dumps(bid)}, "Enter")', 4
    return None


def shopping_action(obs, task, phase, page=None):
    if task.get("site") != "shopping_admin" or page is None or phase >= 5:
        return None
    url = urlsplit(str(obs.get("url") or ""))
    if url.scheme not in ("http", "https") or not url.netloc:
        return None
    if not re.search(r"/catalog/product(?:/index)?/?$", url.path):
        if phase or not re.fullmatch(r"/admin(?:/admin/dashboard(?:/index)?)?/?", url.path):
            return None
        return f'goto({json.dumps(url.scheme + "://" + url.netloc + "/admin/catalog/product/index")})', 1
    return plan_grid(task["intent"], page.evaluate(GRID), phase)


def navigation_only_success(record):
    """Flag a mutation credited before any product edit. Keep raw metrics intact."""
    actions = record.get("actions") or []
    return bool(record.get("site") == "shopping_admin" and record.get("success")
                and re.search(r"\b(add|update|change|set|remove|delete|create|received|arrived)\b",
                              record.get("intent", ""), re.I)
                and len(actions) == 1
                and str(actions[0].get("action", "")).strip().startswith("goto("))
