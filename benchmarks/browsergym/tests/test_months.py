from unittest import TestCase
from month_probes import report, interval, count_months, base


class MonthTest(TestCase):
    def test_windows(self):
        for key, row in report().items():
            if key != "missing_day_unmarked":
                with self.subTest(key=key):
                    self.assertEqual(row["reader"], row["expected"])

    def test_formats(self):
        for spec in ("in January 2024", "between 01/2024-01/2024"):
            window = interval("How many commits did Lia and Sam make " + spec + "?")
            self.assertEqual(count_months(base, *window), 1)

    def test_invalid(self):
        for spec in ("in January", "between Mar 2024 and Jan 2024", "in 13/2024"):
            self.assertIsNone(interval("How many commits did Lia make " + spec + "?"))

    def test_project_history_route(self):
        from unittest.mock import Mock
        from pagepilot_browsergym.gitlab_read import commit_action
        from month_probes import question
        page = Mock(url="https://example.test/dev/tools")
        path = "/dev/tools/-/commits/stable"
        page.evaluate.return_value = [path, "/dev/other/-/commits/main"]
        self.assertEqual(commit_action(question, page), f'goto("https://example.test{path}")')
        page.url = "https://example.test" + path
        page.inner_text.return_value = base
        self.assertEqual(commit_action(question, page), 'answer("2")')
        page.url += "?page=2"
        self.assertIsNone(commit_action(question, page))

    def test_history_growth(self):
        from depth_probes import report
        for name, row in report().items():
            with self.subTest(case=name):
                self.assertTrue(row["first"].startswith("scroll("))
                self.assertEqual(row["reader"], row["expected"])
                if row["expected"] is None:
                    self.assertIsNone(row["second"])

    def test_calendar_variants(self):
        prefix = "How many commits did Lia make "
        for spec in ("in 2024-01", "during 2024/1", "between 2024-01 and 2024-01"):
            self.assertEqual(interval(prefix + spec + "?"), interval(prefix + "in January 2024"))
        self.assertEqual(interval(prefix + "durinng 2023"), interval(prefix + "between Jan 2023 and Dec 2023"))
        for spec in ("after 2024", "in 0000", "in 2023-13", "between 2024-02 and 2024-01"):
            self.assertIsNone(interval(prefix + spec))
