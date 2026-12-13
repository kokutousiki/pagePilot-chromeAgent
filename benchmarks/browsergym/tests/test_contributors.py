from unittest import TestCase
from unittest.mock import Mock
from contributor_probes import report
from pagepilot_browsergym.contributors import contributor_action


class ContributorTest(TestCase):
    def test_chart(self):
        for row in report():
            with self.subTest(row["case"]):
                self.assertEqual(row["expected"], row["reader"])

    def test_select_default_branch(self):
        goal = "Tell me who has made the most contributions, in terms of number of commits, to the lab/site project"
        page = Mock(url="https://example.test/lab/site")
        page.evaluate.side_effect = [[], ["Files, directories, and submodules in the path / for commit reference release"]]
        self.assertEqual(contributor_action(goal, page), 'goto("https://example.test/lab/site/-/graphs/release")')
        page.url = "https://example.test/lab/other"
        self.assertIsNone(contributor_action(goal, page))

    def test_no_branch_substitution(self):
        page = Mock(url="https://example.test/lab/site/-/graphs/stable")
        goal = "Tell me the number of commits of the contributor who has the most commits to branch release"
        self.assertIsNone(contributor_action(goal, page))

    def test_project_disambiguation(self):
        from discovery_probes import report
        for row in report():
            with self.subTest(row["label"]):
                self.assertEqual(row["reader"], row["expected"])

    def test_pinned_project(self):
        goal = "Tell me who has made the most contributions, in terms of number of commits, to the orchid project"
        page = Mock(url="https://example.test/")
        state = {}
        self.assertEqual(contributor_action(goal, page, state), 'goto("https://example.test/search?search=orchid")')
        page.url += "search?search=orchid"
        page.inner_text.return_value = "Projects\n1\nIssues"
        page.evaluate.return_value = ["/lab/orchid"]
        pinned = 'goto("https://example.test/lab/orchid")'
        self.assertEqual(contributor_action(goal, page, state), pinned)
        page.url = "https://example.test/"
        self.assertEqual(contributor_action(goal, page, state), pinned)
        page.url += "other/orchid/-/graphs/main"
        self.assertIsNone(contributor_action(goal, page, state))
