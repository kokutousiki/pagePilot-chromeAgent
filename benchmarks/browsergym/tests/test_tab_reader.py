import unittest

from pagepilot_browsergym.page_read import tab_answer
from baseline_controls import with_tab_routes


class TabTests(unittest.TestCase):
    def setUp(self):
        self.obs = {"url": "https://test/#/tickets",
                    "open_pages_urls": ["https://test/#/accounts", "https://test/#/tickets"]}

    def test_read_observed_routes(self):
        self.assertEqual(tab_answer("Seven tabs. How many tabs are currently open?", self.obs), "2")
        self.assertEqual(tab_answer("First tab shows Leads. Which module is shown in the SECOND tab?", self.obs), "Tickets")
        self.assertEqual(tab_answer("Report the module name shown in each tab, separated by commas.", self.obs), "Accounts, Tickets")
        self.obs["open_pages_urls"].reverse()
        self.assertEqual(tab_answer("Which module is shown in the 2nd tab?", self.obs), "Accounts")

    def test_unavailable_routes(self):
        for goal in ("Which module is shown in the fourth tab?", "What is the code in the second tab?"):
            self.assertIsNone(tab_answer(goal, self.obs))
        for value in ("https://other/#/tickets", "about:blank", "https://test/#/tickets/edit/9"):
            self.obs["open_pages_urls"][0] = value
            self.assertIsNone(tab_answer("Report module in each tab.", self.obs))

    def test_prompt(self):
        source = """def prep(obs):
    return {
            "policies": obs['policies'],
    }
def prompt(obs):
    return f'''# Chat History'''
"""
        namespace = {}
        exec(with_tab_routes(source), namespace)
        result = namespace["prompt"](namespace["prep"](dict(self.obs, policies=[])))
        self.assertIn("['/accounts', '/tickets']", result)
