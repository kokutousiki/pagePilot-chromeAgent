"""Independent chart layouts. Only canvas pixels reach the reader."""
import json
from pagepilot_browsergym.chart_read import visual_answer

goal = "A bar chart shows teams: Amber, Lime, Blue. Which team has the highest score?"
cases = [
    ("base", [40, 90, 30], ["Amber","Lime","Blue"], "Lime"),
    ("palette", [40, 90, 30], ["Amber","Lime","Blue"], "Lime"),
    ("height", [110, 90, 30], ["Amber","Lime","Blue"], "Amber"),
    ("tie", [90, 90, 30], ["Amber","Lime","Blue"], None),
    ("missing", [90, 30], ["Amber","Lime"], None),
    ("label_swap", [40, 90, 30], ["Lime","Amber","Blue"], "Amber"),
]


def evaluate(page):
    rows = []
    for name, heights, labels, expected in cases:
        page.set_content('<canvas width="300" height="180"></canvas>')
        page.evaluate("""([heights,labels,palette])=>{
          const ctx=document.querySelector('canvas').getContext('2d');
          heights.forEach((h,i)=>{
            ctx.fillStyle=palette?'#137bca':'#b13540';
            ctx.fillRect(20+90*i,140-h,50,h);
            ctx.fillStyle='black'; ctx.fillText(labels[i],20+90*i,155);
          })
        }""", [heights, labels, name=="palette"])
        rows.append(dict(case=name, expected=expected, first="Amber", reader=visual_answer(goal,page)))
    return rows


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        print(json.dumps(evaluate(browser.new_page()),indent=2))
        browser.close()
