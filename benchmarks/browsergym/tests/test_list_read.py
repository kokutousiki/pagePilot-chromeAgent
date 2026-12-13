import unittest
from pathlib import Path
from pagepilot_browsergym.list_read import color, resolve_list, list_answer, LIST_ROWS


class ListTests(unittest.TestCase):
    def test_position_scope(self):
        rows = [{"bg": ["rgb(220, 45, 60)"]}, {"bg": ["rgb(33, 176, 61)"]}]
        self.assertEqual(resolve_list("Every 1st row is special. What background does the 2nd row have?", rows), "green")
        for question in ("Which background for 1st row and 2nd row?", "What background for 0th row?",
                         "What background for 3rd row?"):
            self.assertIsNone(resolve_list(question, rows))

    def test_records_not_occurrences(self):
        rows = [{"name": "A [Blue] [Blue]"}, {"name": "B [red]"}]
        self.assertEqual(resolve_list("How many are tagged 'blue'?", rows), "1")
        self.assertEqual(resolve_list("How many are tagged 'Orange'?", rows), "0")
        self.assertIsNone(resolve_list("How many are tagged 'blue'?", [{"name": "No tags"}]))

    def test_question_only(self):
        self.assertIsNone(list_answer("Update the first color-coded record", None))
        self.assertIsNone(color("transparent"))

    def test_rendered_order_and_pseudo(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("Optional Playwright")
        with sync_playwright() as pw:
            if not Path(pw.chromium.executable_path).exists():
                self.skipTest("Optional Chromium")
            browser = pw.chromium.launch()
            page = browser.new_page()
            page.set_content("""<style>tbody{display:flex;flex-direction:column-reverse}
            tr.mark::before{content:'';display:block;width:4px;height:16px;background:#ffbf00}</style>
            <table><thead><tr><th>Name</th><th>Subject</th></tr></thead>
            <tbody><tr class=mark><td>Lake</td><td>Billing</td></tr>
            <tr><td>River</td><td>Delivery</td></tr></tbody></table>""")
            self.assertEqual(list_answer("Visually reversed: which contact name appears first visually?", page), "River")
            question = "Severity indicators: which subject has an amber bar?"
            self.assertEqual(list_answer(question, page), "Billing")
            page.locator("tbody tr").last.evaluate("e => e.classList.add('mark')")
            self.assertIsNone(list_answer(question, page))
            browser.close()
