"""Resolve foreground fields using visible positioned panels and browser paint order."""
import re

PANELS = r"""() => {
  const panels = [...document.querySelectorAll('body *')].filter(el => {
    const s = getComputedStyle(el);
    if (!['absolute','fixed'].includes(s.position) || s.visibility !== 'visible' ||
        +s.opacity === 0 || !el.getClientRects().length) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
        r.x < innerWidth && r.y < innerHeight && el.innerText && el.innerText.length < 500;
  });
  return panels.map((el,i) => {
    const a = el.getBoundingClientRect(), above = [];
    panels.forEach((other,j) => {
      if (el === other || el.contains(other) || other.contains(el)) return;
      const b = other.getBoundingClientRect(), left = Math.max(0,a.left,b.left),
        right = Math.min(innerWidth,a.right,b.right), top = Math.max(0,a.top,b.top),
        bottom = Math.min(innerHeight,a.bottom,b.bottom);
      if (right <= left || bottom <= top) return;
      const stack = document.elementsFromPoint((left+right)/2,(top+bottom)/2);
      if (stack.includes(el) && stack.indexOf(other) > stack.indexOf(el)) above.push(j);
    });
    return [el.innerText, above];
  });
}"""


def foreground(goal, page):
    if not re.search(r"\b(front|topmost|highest z-index)\b", goal, re.I):
        return None
    if "phone" in goal.lower():
        pattern = r"\bphone(?: number)?\s*:\s*(\+?\d[\d ().-]{5,}\d)"
    elif "code" in goal.lower():
        pattern = r"\bcode\s*:\s*([\w-]+)"
    else:
        return None
    candidates = {}
    for i, (text, above) in enumerate(page.evaluate(PANELS)):
        values = re.findall(pattern, text, re.I)
        if len(values) > 1:
            return None
        if values:
            candidates[i] = (values[0], set(above))
    if len(candidates) < 2:
        return None
    winners = [v for i, (v, above) in candidates.items() if candidates.keys() - {i} <= above]
    return winners[0] if len(winners) == 1 else None
