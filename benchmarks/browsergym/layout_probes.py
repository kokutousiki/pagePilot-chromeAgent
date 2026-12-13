"""Fixed offline spatial counterexamples. No benchmark data or model calls."""
import json

from pagepilot_browsergym.layout_read import layout_answer


def render(first_x, second_x, nav=False):
    prefix = "<nav><button>Help</button></nav>" if nav else ""
    return prefix + f"""<main style="position:relative">
    <button style="position:absolute;left:{first_x}px">Map</button>
    <button style="position:absolute;left:{second_x}px">List</button>
    <button style="position:absolute;left:340px">Export</button></main>"""


def evaluate(page):
    question = "Three action buttons are visible. Which is leftmost?"
    cases = [
        ("original", render(180, 20), "List"),
        ("unrelated", render(180, 20, True), "List"),
        ("swap", render(20, 180), "Map"),
        ("tie", render(20, 20), None),
    ]
    records = []
    for label, html, expected in cases:
        page.set_content(html)
        candidates = page.evaluate("""() => [...document.querySelectorAll('main button')]
          .map(e => [e.innerText,e.getBoundingClientRect().left])""")
        ordered = sorted(candidates, key=lambda row: row[1])
        records.append(dict(case=label, expected=expected, dom=candidates[0][0],
                            minimum=ordered[0][0],
                            unique_min=ordered[0][0] if ordered[0][1] < ordered[1][1] else None,
                            reader=layout_answer(question, page)))
    scores = {name: sum(row[name] == row['expected'] for row in records)
              for name in ('dom', 'minimum', 'unique_min', 'reader')}
    return dict(cases=records, correct=scores)


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        result = evaluate(browser.new_page())
        browser.close()
    print(json.dumps(result, indent=2))
