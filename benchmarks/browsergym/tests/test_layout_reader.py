import unittest
from pathlib import Path

from geometry_control import add_geometry_observation, add_geometry_prompt, BOXES
from layout_probes import evaluate
from pagepilot_browsergym.page_read import current_page_answer


class LayoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            raise unittest.SkipTest("Optional browser dependency")
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        if not Path(pw.chromium.executable_path).exists():
            raise unittest.SkipTest("Chromium unavailable")
        browser = pw.chromium.launch()
        cls.addClassCleanup(browser.close)
        cls.page = browser.new_page()

    def test_button_groups(self):
        self.assertEqual(evaluate(self.page)["correct"],
                         dict(dom=1, minimum=3, unique_min=4, reader=4))

    def test_badges(self):
        self.page.set_content("""<div style='position:fixed;top:2px;right:3px'>Preview</div>
        <header><span style='position:absolute;left:200px'>A</span>
        <span style='position:absolute;left:20px'>B</span></header>
        <table><tr><td>Alpha &#9733; &#9733;</td></tr><tr><td>Bravo</td></tr></table>""")
        self.assertEqual(current_page_answer("What is on the top-right badge?", self.page), "Preview")
        self.assertEqual(current_page_answer("Read letter badges left-to-right", self.page), "BA")
        self.assertEqual(current_page_answer("How many records have a star badge?", self.page), "1")

    def test_squares(self):
        self.page.set_content("""<style>main{display:grid;grid-template-columns:20px 20px}
            div{height:20px;background:blue}</style>
            <main><div style='background:red'></div><div></div><div></div><div></div></main>""")
        self.assertEqual(current_page_answer("Count blue squares in the first row", self.page), "1")
        self.assertEqual(len(self.page.evaluate(BOXES)), 4)

    def test_geometry_compatibility(self):
        for method in (add_geometry_observation, add_geometry_prompt):
            with self.assertRaises(ValueError):
                method("incompatible schema")

    def test_icon_evidence(self):
        goal = ("Icons: \u2600=Days, \u2602=Rain, \u2603=Snow. Which icon for rain? "
                "Report position number left to right.")
        def read(order, extra="", prompt=goal):
            self.page.set_content(extra + "<div style='display:flex'>" + "".join(
                f"<span style='order:{i}'>{s}</span>" for i,s in zip(order,"\u2600\u2602\u2603")) + "</div>")
            return current_page_answer(prompt, self.page)
        self.assertEqual(read("312"), "1")
        self.assertEqual(read("312", "<nav>Rain</nav>"), "1")
        self.assertEqual(read("132"), "3")
        self.assertIsNone(read("13"))
        self.assertIsNone(read("132", prompt=goal.replace("for rain", "for rain or snow")))
