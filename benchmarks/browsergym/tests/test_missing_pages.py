import unittest
from pagepilot_browsergym.missing_pages import branch_lookup, missing_cycle


class MissingTest(unittest.TestCase):
    def test_branch_evidence(self):
        from branch_probes import report
        for row in report():
            with self.subTest(row["name"]):
                self.assertEqual(row["reader"], row["expected"])

    def test_reset(self):
        history = []
        tree = "RootWebArea 'Not Found'\nimage '404'\nheading 'Page Not Found'"
        for c in "abaXabcdabab":
            result = missing_cycle(dict(url=c, axtree=tree if c != "X" else "ok"), history)
            self.assertEqual(result, history == list("abab"))

    def test_branch_lookup(self):
        goal = "count commits on branch release"
        url = "https://example.test/p/repo/-/graphs/release"
        self.assertEqual(branch_lookup(goal, url), 'goto("https://example.test/p/repo/-/branches/all?search=release")')
        self.assertIsNone(branch_lookup(goal, url + "2"))
        self.assertIsNone(branch_lookup(goal, url + "?query=x"))

    def test_scope(self):
        from pagepilot_browsergym.missing_pages import branch_clarification
        action = branch_lookup("on branch blue", "https://example.test/lab/tools/-/graphs/blue")
        tree = "[3] main ''\n[4] searchbox 'Filter by branch name' value='blue'\nStaticText 'No branches to show'"
        url = "https://example.test/lab/tools/-/branches/all?search=blue"
        for text, path, valid in [(tree, url, True), (tree, url.replace("tools", "app"), False),
                                  (tree.replace("blue", "red"), url, False),
                                  (tree + " Loading", url, False), ("", url, False)]:
            self.assertEqual(bool(branch_clarification(dict(url=path, axtree=text), action)), valid)
