from unittest import TestCase
from unittest.mock import Mock
from pagepilot_browsergym.personal_issues import personal_action


class PersonalIssues(TestCase):
    def setUp(self):
        self.state = {}
        self.page = Mock(url="https://example.org/")
        self.goal = 'Open my latest updated issue that has keyword "cloud" in its title to check if it is closed'

    def act(self):
        return personal_action(self.goal, self.page, self.state)

    def test_chain(self):
        self.page.evaluate.return_value = {"bid": "8"}
        self.assertEqual(self.act(), 'click("8")')
        self.assertIsNone(self.act())
        self.page.evaluate.return_value = {"text": "Menu\n@my.name\nSettings"}
        self.assertIn("author_username=my.name&search=cloud&sort=updated_desc", self.act())
        self.page.url = self.state["listing"]
        self.page.inner_text.return_value = "Updated date"
        self.page.evaluate.return_value = [("not relevant", "/a/b/-/issues/3"),
                                           ("Cloud app", "/a/b/-/issues/7")]
        self.assertEqual(self.act(), 'goto("https://example.org/a/b/-/issues/7")')
        self.page.url = self.state["target"]
        self.page.inner_text.return_value = "Closed\nCloud app"
        self.assertEqual(self.act(), 'answer("The issue is closed.")')
        self.page.inner_text.return_value = "Open\nCloud app"
        self.assertEqual(self.act(), 'answer("The issue is open.")')

    def test_ambiguous(self):
        self.page.evaluate.return_value = {"text": "@one\n@two"}
        self.assertIsNone(self.act())

    def test_creation(self):
        self.goal = self.goal.replace("updated", "created").replace('keyword "cloud"', "new & old")
        self.page.evaluate.return_value = {"text": "@me"}
        self.assertIn("search=new+%26+old&sort=created_desc", self.act())
        self.page.url = self.state["listing"]
        self.page.inner_text.return_value = "Updated date"
        self.assertIsNone(self.act())
