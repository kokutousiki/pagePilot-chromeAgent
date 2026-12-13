import unittest
from pagepilot_browsergym.extra_runner import adapt


class PaintTests(unittest.TestCase):
    def test_paint(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Optional browser dependency')
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            obs = {"axtree_object": {"nodes": []}, "read_page": "original"}
            def render(a, b, extra=""):
                page.set_content(f"<style>div{{width:40px;height:40px}}</style>"
                                 f"<div bid=1 style='background:{a}'></div>"
                                 f"<div bid=2 style='background:{b}'></div>" + extra)
                return adapt(obs, page)["read_page"]
            baseline = render("teal", "maroon")
            self.assertEqual(baseline, render("teal", "maroon",
                "<div bid=3 style='opacity:0;background:teal'></div>"))
            self.assertIn("[1] 40x40 background rgb(0, 128, 128)", baseline)
            swapped = render("maroon", "teal")
            self.assertIn("[2] 40x40 background rgb(0, 128, 128)", swapped)
            self.assertNotIn("[1] 40x40 background rgb(0, 128, 128)", swapped)
            self.assertEqual(adapt(obs)["read_page"], "original")
            browser.close()
