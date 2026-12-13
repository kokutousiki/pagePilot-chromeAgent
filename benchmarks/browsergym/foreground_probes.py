"""Real browser fixtures, independent of the benchmark environment."""
import json
from playwright.sync_api import sync_playwright
from pagepilot_browsergym.foreground import foreground


def run(page):
    results = []
    for name, left, right, offset, expected in [
        ("base", 2, 1, 50, "ALPHA"),
        ("larger_gap", 8, 1, 50, "ALPHA"),
        ("reverse", 1, 2, 50, "BETA"),
        ("separate", 2, 1, 320, None),
        ("same_z_later_painted", 2, 2, 50, "BETA"),
    ]:
        page.set_content(f"""<style>div{{position:fixed;width:160px;height:100px;background:white}}</style>
          <div style="z-index:{left}">Code: ALPHA</div>
          <div style="z-index:{right};left:{offset}px">Code: BETA</div>""")
        result = foreground("What is the topmost code?", page)
        results.append(dict(name=name, expected=expected, reader=result, first="ALPHA"))
    return results


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        rows = run(browser.new_page())
        print(json.dumps(dict(version=browser.version, cases=rows), indent=2))
        browser.close()
