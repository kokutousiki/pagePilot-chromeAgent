"""Resolve spatial questions using rendered geometry, never DOM order alone."""
import re

LAYOUT = r"""({kind, count, symbols, target}) => {
  const style = e => getComputedStyle(e);
  const rect = e => e.getBoundingClientRect();
  const text = e => (e.innerText || '').trim().replace(/\s+/g, ' ');
  const visible = e => {
    const r = rect(e);
    if (r.width < 1 || r.height < 1 || style(e).visibility !== 'visible') return false;
    for (let n=e; n; n=n.parentElement)
      if (style(n).opacity === '0' || n.hidden) return false;
    return true;
  };
  const all = selector => [...document.querySelectorAll(selector)].filter(visible);
  const groups = nodes => {
    const result = new Map();
    for (const e of nodes) {
      if (!result.has(e.parentElement)) result.set(e.parentElement, []);
      result.get(e.parentElement).push(e);
    }
    return [...result.values()];
  };
  const one = xs => xs.length === 1 ? xs[0] : null;
  if (kind === 'icons') {
    const glyph = e => text(e).replace(/\uFE0F/g,'');
    const row = one(groups(all('body *').filter(e => !e.children.length && text(e)))
      .filter(g => g.length === symbols.length && symbols.every(s =>
        g.filter(e => glyph(e) === s).length === 1)));
    if (!row || Math.max(...row.map(e => rect(e).top)) -
        Math.min(...row.map(e => rect(e).top)) > 5) return null;
    row.sort((a,b) => rect(a).left - rect(b).left);
    if (row.some((e,i) => i && rect(e).left < rect(row[i-1]).right)) return null;
    return String(row.findIndex(e => glyph(e) === target)+1);
  }
  if (kind === 'stars') {
    const rows = all('tbody tr,[role=row]').filter(e => !e.querySelector('th,[role=columnheader]'));
    const tagged = rows.filter(e => /[\u2605\u2b50]/u.test(text(e)));
    return rows.length && tagged.length ? String(tagged.length) : null;
  }
  if (kind === 'buttons') {
    const sets = groups(all('button,[role=button]').filter(e => text(e) && !e.closest('nav,thead')))
      .filter(g => g.length === count && Math.max(...g.map(e => rect(e).top)) -
        Math.min(...g.map(e => rect(e).top)) < 6);
    const group = one(sets);
    if (!group) return null;
    group.sort((a,b) => rect(a).left - rect(b).left);
    return rect(group[1]).left - rect(group[0]).left > 1 ? text(group[0]) : null;
  }
  if (kind === 'corner') {
    return one(all('body *').filter(e => {
      const r = rect(e);
      return !e.children.length && text(e) && text(e).length < 80 &&
        ['fixed','absolute'].includes(style(e).position) &&
        r.top >= 0 && r.top < 110 && Math.abs(innerWidth-r.right) < 110;
    }).map(text));
  }
  if (kind === 'letters') {
    const nodes = all('body *').filter(e => !e.children.length &&
      /^\p{L}$/u.test(text(e)) && rect(e).top >= 0 && rect(e).top < 160);
    const group = one(groups(nodes).filter(g => g.length >= 2));
    if (!group) return null;
    group.sort((a,b) => rect(a).left - rect(b).left);
    if (group.some((e,i) => i && rect(e).left - rect(group[i-1]).left < 1)) return null;
    return group.map(text).join('');
  }
  if (kind === 'squares') {
    const cells = all('body *').filter(e => {
      const r = rect(e);
      return !e.children.length && !text(e) && r.width >= 5 && Math.abs(r.width-r.height) < 2 &&
        style(e).backgroundColor.startsWith('rgb(');
    });
    const group = one(groups(cells).filter(g => g.length >= 4));
    if (!group) return null;
    const y = Math.min(...group.map(e => rect(e).top));
    const row = group.filter(e => Math.abs(rect(e).top-y) < 2);
    if (row.length < 2) return null;
    const blue = row.filter(e => {
      const [r,g,b] = style(e).backgroundColor.match(/\d+/g).map(Number);
      return b > r+30 && b > g+20;
    });
    return String(blue.length);
  }
  return null;
}"""


def layout_answer(goal, page):
    lower = goal.casefold()
    if "icon" in lower and "position number" in lower and "left to right" in lower:
        legend = list(re.finditer(r"([^\w\s,.:=]+)\s*=\s*([a-z]+)\b", lower))
        symbols = [m[1].replace("\ufe0f", "") for m in legend]
        if len(symbols) < 2 or len(set(symbols)) != len(symbols):
            return None
        words = re.findall(r"[a-z]+", lower[legend[-1].end():])
        matches = [s for s, m in zip(symbols, legend)
                   if any(w == m[2] or w + "s" == m[2] for w in words)]
        if len(matches) != 1:
            return None
        return page.evaluate(LAYOUT, dict(kind="icons", symbols=symbols, target=matches[0]))
    count = 0
    if "star" in lower and "badge" in lower and "how many" in lower:
        kind = "stars"
    elif "button" in lower and "leftmost" in lower:
        m = re.search(r"\b(two|three|four|five|\d+) (?:action )?buttons\b", lower)
        if not m:
            return None
        count = int(m[1]) if m[1].isdigit() else ("two", "three", "four", "five").index(m[1]) + 2
        if count < 2:
            return None
        kind = "buttons"
    elif "badge" in lower and "top-right" in lower:
        kind = "corner"
    elif "letter" in lower and "left-to-right" in lower:
        kind = "letters"
    elif "blue squares" in lower and "first row" in lower:
        kind = "squares"
    else:
        return None
    return page.evaluate(LAYOUT, {"kind": kind, "count": count})
