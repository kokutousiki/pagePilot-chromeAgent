"""Read visible table cells, preserving column identity and rendered row order."""
import re

LIST_ROWS = r"""() => {
 const visible = e => e.getClientRects().length && getComputedStyle(e).visibility === 'visible'
     && getComputedStyle(e).opacity !== '0';
 const clean = s => s.trim().replace(/\s+/g,' ');
 const tables = [];
 for (const t of document.querySelectorAll('table')) {
   if (!visible(t)) continue;
   const header = [...t.rows].find(r => visible(r) && r.querySelector('th'));
   if (!header) continue;
   const headings = [...header.cells].map(c => clean(c.innerText).toLowerCase());
   if (!headings.includes('name') && !headings.includes('subject')) continue;
   const data = [];
   for (const row of t.rows) {
     if (!visible(row) || row === header || row.cells.length !== headings.length) continue;
     const cells = [...row.cells];
     const read = key => {
       const c = cells[headings.indexOf(key)];
       return c && visible(c) ? clean(c.innerText) : '';
     };
     const painted = [row, ...cells.filter(visible)].map(e=>getComputedStyle(e));
     const bg = painted.map(s => s.backgroundColor).filter(c => c.startsWith('rgb('));
     const bars = painted.filter(s => parseFloat(s.borderLeftWidth) >= 3).map(s=>s.borderLeftColor);
     for (const node of [row, ...cells.filter(visible)]) {
       const mark = getComputedStyle(node, '::before');
       if (mark.content !== 'none' && mark.display !== 'none' && mark.visibility === 'visible'
           && Number(mark.opacity) > 0 && parseFloat(mark.width) > 0 && parseFloat(mark.width) <= 12
           && parseFloat(mark.height) > parseFloat(mark.width))
         bars.push(mark.backgroundColor);
     }
     const dots = [...row.querySelectorAll('span,i,div')].filter(e=>{
       const r=e.getBoundingClientRect();
       return visible(e) && !e.children.length && r.width>=4 && r.width<=24 &&
              Math.abs(r.width-r.height)<2 && parseFloat(getComputedStyle(e).borderRadius)>0;
     }).map(e=>getComputedStyle(e).backgroundColor);
     const item = {name:read('name'), subject:read('subject'), first:cells.filter(visible)
       .map(c=>clean(c.innerText)).find(Boolean)||'', top:row.getBoundingClientRect().top,
       bg,bars,dots};
     if (item.name || item.subject) data.push(item);
   }
   if (data.length) tables.push(data);
 }
 return tables.length===1 ? tables[0] : [];
}"""


def color(value):
    rgb = re.fullmatch(r"rgb\((\d+),\s*(\d+),\s*(\d+)\)", value)
    if not rgb:
        return None
    r, g, b = map(int, rgb.groups())
    if min(r, g, b) >= 247:
        return "white"
    if r > 150 and g > 110 and r >= g and g > b + 22:
        return "amber"
    if r > max(g, b) + 12:
        return "red"
    if g > max(r, b) + 12:
        return "green"
    if b > max(r, g) + 12:
        return "blue"
    return None


def unique(values):
    return values[0] if len(values) == 1 else None


def paint(row, field):
    colors = {color(v) for v in row[field]} - {None}
    if len(colors) > 1:
        colors.discard("white")
    return unique(list(colors))


def resolve_list(goal, rows):
    if not rows:
        return None
    lower = goal.casefold()
    if "visually" in lower and "first" in lower and "contact name" in lower:
        top = min(r["top"] for r in rows)
        return unique([r["name"] for r in rows if r["top"] == top and r["name"]])
    if "prefix" in lower and "first" in lower:
        prefix = re.match(r"^([^:]{1,28}:)\s+", rows[0]["name"])
        return prefix[1] if prefix else None
    warning = re.search(r"after (?:the )?(?:account |contact )?name ['\"](.+?)['\"]", goal, re.I)
    if warning and "warning" in lower:
        label = warning[1]
        return unique([r["name"][len(label):].strip() for r in rows
                       if r["name"].startswith(label + " ")])
    tag = re.search(r"tagged ['\"]([^'\"]+)['\"]", goal, re.I)
    if tag and "how many" in lower:
        tags = [{v.casefold() for v in re.findall(r"\[([^]]+)\]", r["name"])} for r in rows]
        return str(sum(tag[1].casefold() in labels for labels in tags)) if any(tags) else None
    marker = re.search(r"marked ['\"]([^'\"]+)['\"]", goal, re.I)
    if marker and "subject" in lower:
        return unique([r["subject"] for r in rows if r["first"].casefold().startswith(
            marker[1].casefold() + ":") and r["subject"]])
    bar = re.search(r"\b(red|green|blue|amber)(?: \([^)]+\))? bar\b", lower)
    if bar and "subject" in lower:
        return unique([r["subject"] for r in rows if r["subject"] and paint(r, "bars") == bar[1]])
    if "status dot" in lower and "first" in lower:
        return paint(rows[0], "dots")
    if "background" in lower:
        # Rules in the preamble can mention different ordinals from the question.
        question = re.split(r"\b(?:what|which)\b", lower)[-1].split("?")[0]
        positions = re.findall(r"\b(\d+)(?:st|nd|rd|th) row\b", question)
        if len(positions) == 1 and 1 <= int(positions[0]) <= len(rows):
            return paint(rows[int(positions[0]) - 1], "bg")
    count = re.search(r"classify the first (\d+) ", lower)
    if count and "color" in lower and 0 < int(count[1]) <= len(rows):
        colors = [paint(r, "bg") for r in rows[:int(count[1])]]
        if all(colors):
            return ", ".join(f"Row {i}: {c}" for i, c in enumerate(colors, 1))
    return None


def list_answer(goal, page):
    lower = goal.casefold()
    if not any(key in lower for key in ("prefix", "warning text", "role tags", "indicator",
                                         "color-coded", "status dot", "visually reversed")):
        return None
    if re.search(r"\b(update|edit|delete|click|navigate|change|create)\b", lower):
        return None
    return resolve_list(goal, page.evaluate(LIST_ROWS))
