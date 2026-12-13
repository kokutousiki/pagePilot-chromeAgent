"""Compare flat-color columns when the user supplies the ordered categories."""
import io
import re


def bar_heights(image):
    from collections import Counter
    groups = {}
    for rgb, count in Counter(image.convert("RGB").getdata()).most_common(24):
        if count >= 100 and max(rgb)-min(rgb) >= 45:
            groups[rgb] = []
    # Detect separate rectangular bars even when their colors are identical.
    runs = []
    for x in range(image.width):
        active = None
        start = 0
        for y in range(image.height+1):
            color = image.getpixel((x,y))[:3] if y < image.height else None
            if color != active:
                if active in groups and y-start >= 10:
                    runs.append((x, start, y, active))
                active, start = color, y
    boxes = []
    for x, top, bottom, color in sorted(runs, key=lambda r:(r[2], r[1], r[3], r[0])):
        if boxes and boxes[-1][1] == x and boxes[-1][2:] == [top,bottom,color]:
            boxes[-1][1] += 1
        else:
            boxes.append([x,x+1,top,bottom,color])
    bars = sorted(b for b in boxes if 8 <= b[1]-b[0] <= image.width/2)
    if not bars or len({b[3] for b in bars}) != 1 or any(
            a[1] >= b[0] for a,b in zip(bars, bars[1:])):
        return []
    return [b[3]-b[2] for b in bars]


def ordered_peak(goal, image):
    m = re.search(r"bar chart[^:]*:\s*([^.?!]+)\.\s*Which [^?]*\b(highest|lowest|largest|smallest)\b", goal, re.I)
    if not m:
        return None
    labels = re.split(r"\s*,\s*(?:and\s+)?|\s+and\s+", m[1].strip())
    heights = bar_heights(image.convert("RGB"))
    if len(labels) < 2 or len(labels) != len(heights) or len(set(labels)) != len(labels):
        return None
    value = (max if m[2].lower() in ("highest","largest") else min)(heights)
    return labels[heights.index(value)] if heights.count(value) == 1 else None


def visual_answer(goal, page):
    if re.search(r"\bnotice\b", goal, re.I) and "reference code" in goal.lower():
        text = page.inner_text("body")
        codes = re.findall(r"(?im)^\s*Reference Code:\s*([\w-]+)\s*$", text)
        if len(codes) == 1 and re.search(r"(?im)^.*\bnotice\s*$", text):
            return codes[0]
    if "bar chart" in goal.lower() and "which" in goal.lower():
        from PIL import Image
        chart = page.locator("canvas:visible")
        if chart.count() == 1:
            with Image.open(io.BytesIO(chart.screenshot(timeout=3000))) as image:
                return ordered_peak(goal, image)
    return None
