import unittest
from types import SimpleNamespace

from pagepilot_browsergym.page_read import current_page_answer, table_answer
from pagepilot_browsergym.gitlab_read import count_day, commit_action


class ReadTests(unittest.TestCase):
    def test_tables(self):
        data = [[["Email", "City", "ID", "Phone"], ["b@example.org", "York", "77", "010-42"],
                 ["a@example.net", "Yorks", "78", "020-43"]]]
        self.assertEqual(table_answer("Find email for ID 78", data), "a@example.net")
        self.assertEqual(table_answer("How many rows have city spelled exactly as 'York'?", data), "1")
        self.assertEqual(table_answer("phone number ends with '42'", data), "77")
        self.assertEqual(table_answer("email domain is '@example.net' and phone starts with '020'", data), "78")
        self.assertIsNone(table_answer("phone number ends with '99'", data))

    def test_row_queries(self):
        data = [[["Name", "Email", "Status", "Revenue"],
                 ["Lo", "lo@example.org", "Ready", "$4,300"],
                 ["Mo", "mo@example.org", "Late", "$4,900"],
                 ["No", "no@example.org", "Ready", "$5,200"]]]
        for goal, expected in [
            ("What is the name shown in row 3?", "No"),
            ("Find record with status 'Late'. What row number is it?", "2"),
            ("Find contact named 'Lo' and report email", "lo@example.org"),
            ("Revenue value exactly 4900. What name?", "Mo"),
            ("Compare rows 1 and 2 in table. Which has highest Revenue?", "2"),
            ("Compare rows 0 and 2 in table. Which has highest Revenue?", None),
            ("Find record with status 'Ready'. What row number is it?", "1, 3"),
        ]:
            self.assertEqual(table_answer(goal, data), expected, goal)

    def test_commits(self):
        body = "07 Feb, 2025 2 commits\nFix\nMary Jones authored today\nDoc\nSam authored today\n"
        self.assertEqual(count_day(body, [2, 7, 2025], ["mary", "sam"]), 2)
        self.assertEqual(count_day(body, [2, 7], ["mary"]), 1)
        self.assertIsNone(count_day(body.replace("2 commits", "3 commits"), [2, 7], ["mary"]))
        self.assertIsNone(count_day(body, [2, 8], ["mary"]))
        page = SimpleNamespace(url="https://git.test/", evaluate=lambda _: ["/org/example"])
        goal = "How many commits did Mary make to example on 2/7/2025?"
        self.assertEqual(commit_action(goal, page), 'goto("https://git.test/org/example")')
        page.url += "org/example/-/commits/main"
        page.inner_text = lambda _: body
        self.assertEqual(commit_action(goal, page), 'answer("1")')

    def test_form_scope(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("Optional Playwright dependency")
        from pathlib import Path
        with sync_playwright() as pw:
            if not Path(pw.chromium.executable_path).exists():
                self.skipTest("Playwright Chromium unavailable")
            browser = pw.chromium.launch()
            page = browser.new_page()
            page.set_content("""
            <nav><label>Search<input required></label></nav>
            <form><label>Username<input required></label><input required type=password></form>
            <form><label>State<input required></label><label>City<input disabled></label>
            <label>Old<input aria-hidden=true></label><label>Blue<input type=checkbox checked></label>
            <label for=job>Position</label><input id=job aria-describedby=err>
            <span id=err>Invalid position</span></form>""")
            for question, expected in [
                ("List required field labels", "State"),
                ("List labels of disabled fields", "City"),
                ("Which checkboxes are currently checked?", "Blue"),
                ("How many fields are not aria-hidden?", "4"),
                ("The label 'Position' has a 'for' attribute", "job"),
                ("What is the aria-describedby error?", "Invalid position"),
            ]:
                self.assertEqual(current_page_answer(question, page), expected)
            page.set_content("""
            <div style="position:absolute;left:200px;transform:scaleX(-1)">West</div>
            <div style="position:absolute;left:20px;transform:rotate(180deg)">East</div>""")
            self.assertEqual(current_page_answer("Which is mirrored?", page), "West")
            self.assertEqual(current_page_answer("CSS transforms in reading order", page), "East, West")
            browser.close()
