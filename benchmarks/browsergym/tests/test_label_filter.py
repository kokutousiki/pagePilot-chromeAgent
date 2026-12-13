from unittest import TestCase
from unittest.mock import Mock
from pagepilot_browsergym.gitlab_read import label_filter_action


class LabelFilter(TestCase):
    def test_label_evidence(self):
        goal = "Show issues in lab/sub/kit project with label client tools"
        base = "http://example.test/lab/sub/kit/-/issues"
        page = Mock(url="http://example.test/")
        self.assertEqual(label_filter_action(goal, page), f'goto("{base}")')
        page.url = base
        page.inner_text.return_value = "loading"
        link = base + "?label_name%5B%5D=client%20tools"
        valid = ["client tools", link]
        distractor = ["client tools", link + "&author_id=1"]
        for rows in ([valid], [distractor, valid], [valid, distractor]):
            page.evaluate.return_value = rows
            self.assertEqual(label_filter_action(goal, page), f'goto("{link}")')
        for rows in ([], [distractor], [["client tools", base + "?q=client+tools"]],
                     [["client", link]], [["client tools", link + "&label_name[]=spam"]]):
            page.evaluate.return_value = rows
            self.assertIsNone(label_filter_action(goal, page))
        page.evaluate.return_value = []
        page.inner_text.return_value = "Open\n20\nClosed\n5\nAll\n25"
        self.assertIn("label_name%5B%5D=client+tools", label_filter_action(goal, page))
        page.url = link
        page.inner_text.return_value = "loading"
        self.assertIsNone(label_filter_action(goal, page))
        page.inner_text.return_value = "Issues\nLabel\n=\n~client tools\nResults"
        self.assertTrue(label_filter_action(goal, page).startswith("answer("))
        self.assertIsNone(label_filter_action(goal.replace("kit", "other"), page))


    def test_filter_evidence(self):
        page = Mock(url="https://example.test/dev/site/-/issues?label_name%5B%5D=cloud")
        goal = "Show issues in dev/site project with label cloud"
        for body, answered in [
            ("Label\n=\n~cloud", True),
            ("Menu\nLabel\n=\n~cloud\nItem\ncloud", True),
            ("Menu\nItem\ncloud", False),
            ("Label\n=\n~cache\nItem\ncloud", False),
            ("Label\n!=\n~cloud", False),
            ("Label\n=\n~cloudy", False),
        ]:
            with self.subTest(body=body):
                page.inner_text.return_value = body
                self.assertEqual(bool(label_filter_action(goal, page)), answered)
