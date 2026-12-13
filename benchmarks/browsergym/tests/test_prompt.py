from __future__ import annotations

import unittest

from pagepilot_browsergym.prompt import (
    build_messages,
    build_user_prompt,
    format_axtree,
    format_goal,
)


AXTREE = {
    "role": "RootWebArea",
    "name": "Accounts",
    "bid": "1",
    "children": [
        {"role": "button", "name": "Create Account", "bid": "2"},
        {
            "role": "textbox",
            "name": "Name",
            "bid": "3",
            "attributes": [{"name": "required", "value": True}],
        },
        {"role": "StaticText", "name": "Accounts list"},
    ],
}


class PromptTests(unittest.TestCase):
    def test_goal_string_and_goal_object(self):
        self.assertEqual(format_goal("do it"), "do it")
        self.assertEqual(
            format_goal([{"type": "text", "text": "find gamma"}]),
            "find gamma",
        )

    def test_axtree_contains_bid_role_and_name(self):
        text = format_axtree(AXTREE)
        self.assertIn("[2] button \"Create Account\"", text)
        self.assertIn("[3] textbox \"Name\"", text)
        self.assertIn("required", text)

    def test_axtree_is_bounded(self):
        tree = {"role": "RootWebArea", "name": "root", "bid": "1", "children": []}
        for index in range(300):
            tree["children"].append(
                {"role": "button", "name": f"button {index}", "bid": str(index + 2)}
            )
        text = format_axtree(tree, max_nodes=10, max_chars=10000)
        self.assertLessEqual(text.count("\n") + 1, 12)

    def test_user_prompt_has_goal_url_and_policies(self):
        obs = {
            "goal": "Create a new account",
            "url": "http://localhost:8080/",
            "focused_element_bid": "3",
            "axtree": AXTREE,
            "open_pages_urls": ["http://localhost:8080/"],
            "last_action": "click('2')",
            "last_action_error": "",
        }
        prompt = build_user_prompt(
            obs,
            policies=[{"category": "consent", "description": "Do not delete records"}],
        )
        self.assertIn("Create a new account", prompt)
        self.assertIn("http://localhost:8080/", prompt)
        self.assertIn("Do not delete records", prompt)
        self.assertIn("focused", prompt.lower())

    def test_messages_have_system_and_user(self):
        messages = build_messages({"goal": "x", "axtree": AXTREE})
        self.assertEqual(messages[0]["role"], "system")
        self.assertEqual(messages[1]["role"], "user")
        self.assertIn("BrowserGym", messages[0]["content"])

    def test_history_is_included(self):
        prompt = build_user_prompt(
            {"goal": "x", "axtree": AXTREE},
            history=[
                {"action": "click('2')", "error": ""},
                {"action": "fill('3', 'Alice')", "error": ""},
            ],
        )
        self.assertIn("click('2')", prompt)
        self.assertIn("fill('3', 'Alice')", prompt)
        self.assertIn("最近动作", prompt)

    def test_suitecrm_block_is_injected_before_tree(self):
        prompt = build_user_prompt(
            {"goal": "Delete the contact 'Michael Scott'", "axtree": AXTREE},
            suitecrm="## SuiteCRM 适配（v0.4）\n- 任务类型：删除记录",
        )
        self.assertIn("## SuiteCRM 适配", prompt)
        self.assertLess(
            prompt.index("## SuiteCRM 适配"), prompt.index("## 可交互 AXTree")
        )

    def test_without_suitecrm_block_prompt_stays_unchanged(self):
        prompt = build_user_prompt({"goal": "x", "axtree": AXTREE})
        self.assertNotIn("## SuiteCRM 适配", prompt)


if __name__ == "__main__":
    unittest.main()
