"""Offline observation controls on independent pages, never official scores."""
import json
from collections import Counter, defaultdict

from pagepilot_browsergym.page_read import current_page_answer

# Expected decisions are separately specified in fixture order.
CASES = [
    ("mirrored", "scaleX(-1)", "K8-GL", "RC-71", "K8-GL", "RC-71"),
    ("upside-down", "rotate(180deg)", "FJ-24", "Q0-MR", "FJ-24", "Q0-MR"),
]
VARIANTS = ("original", "unrelated", "swap", "ambiguous")
DEFER = "DEFER"


def render(page, transform, first, second, variant, distractor=False):
    nav = "<nav>Help Center</nav>" if variant == "unrelated" else ""
    neutral = "rotate(12deg)" if distractor else "none"
    left = neutral if variant == "swap" else transform
    right = transform if variant in ("swap", "ambiguous") else neutral
    page.set_content(f"""{nav}<main>
      <div style="width:120px;transform:{left}">{first}</div>
      <div style="width:120px;transform:{right}">{second}</div>
    </main>""")


def best_fixed_predictions(rows, key):
    # Retrospective ceiling for a fixed mapping on this finite set, not a trained agent.
    groups = defaultdict(Counter)
    for row in rows:
        groups[(row["question"], row[key])][row["expected"]] += 1
    return sum(max(counts.values()) for counts in groups.values())


def evaluate(page, distractor=False):
    rows = []
    for kind, transform, first, second, original, swapped in CASES:
        question = f"Which code is {kind}? Return its exact text."
        for variant, expected in zip(VARIANTS, (original, original, swapped, DEFER)):
            render(page, transform, first, second, variant, distractor)
            text = page.inner_text("body")
            evidence = page.evaluate("""() => [...document.querySelectorAll('main div')].map(
              e => [e.innerText, getComputedStyle(e).transform])""")
            # Simple control sees CSS state, but does not classify transformations.
            changed = [value for value, matrix in evidence if matrix != "none"]
            rows.append(dict(question=question, variant=variant, text=text,
                             expected=expected, styles=json.dumps(evidence),
                             first_line=text.splitlines()[0],
                             unique_transform=changed[0] if len(changed) == 1 else DEFER,
                             reader=current_page_answer(question, page) or DEFER))
    scores = {key: sum(row[key] == row["expected"] for row in rows)
              for key in ("first_line", "unique_transform", "reader")}
    bounds = {key: best_fixed_predictions(rows, key) for key in ("text", "styles")}
    return dict(total=len(rows), correct=scores, empirical_ceiling=bounds, cases=rows)


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        result = {"basic": evaluate(page), "extra_rotation": evaluate(page, True)}
        result["chromium"] = browser.version
        browser.close()
    print(json.dumps(result, indent=2))
