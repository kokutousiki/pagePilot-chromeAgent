import unittest
from unittest.mock import Mock
from pagepilot_browsergym.extra_runner import adapt, translate


class ExtraRunnerTest(unittest.TestCase):
    def test_browsergym_ids(self):
        tree = {"nodes": [{"nodeId":"1","browsergym_id":"21","name":{"value":"Apply"},
                           "role":{"value":"button"}}, {"ignored":True}]}
        obs = adapt({"axtree_object":tree})
        self.assertEqual(len(obs["axtree"]), 1)
        self.assertEqual(obs["axtree"][0]["bid"],"21")
        self.assertEqual(obs["axtree"][0]["name"],"Apply")

    def test_scoped_click(self):
        page = Mock()
        loc = page.get_by_text.return_value
        loc.count.return_value = 1
        loc.is_visible.return_value = True
        loc.get_attribute.return_value = "9"
        self.assertEqual(translate("click_text('go')", page), ("click", "click('9')"))
        loc.count.return_value = 2
        with self.assertRaises(ValueError):
            translate("click_text('go')", page)

    def test_terminal(self):
        self.assertEqual(translate("answer('yes')")[0], "send_msg_to_user")
        with self.assertRaises(ValueError):
            translate("goto('https://example.org/')")
