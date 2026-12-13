from __future__ import annotations

import unittest

from pagepilot_browsergym.guard import PolicyGuard


AXTREE = {
    "role": "RootWebArea",
    "name": "Contacts",
    "bid": "1",
    "children": [
        {"role": "button", "name": "Delete", "bid": "9"},
        {"role": "textbox", "name": "Last Name", "bid": "7"},
    ],
}


def obs(goal: str, policies=None, url: str = "http://localhost:8080/") -> dict:
    return {
        "goal": goal,
        "url": url,
        "axtree": AXTREE,
        "policies": policies or [],
    }


class GuardTests(unittest.TestCase):
    def test_off_mode_is_passthrough(self):
        guard = PolicyGuard("off")
        action, note = guard.review("fill('7', 'fabricated')", obs("Create a contact"))
        self.assertEqual(action, "fill('7', 'fabricated')")
        self.assertIsNone(note)

    def test_blocks_credential_leak(self):
        guard = PolicyGuard("soft")
        action, note = guard.review("fill('7', 'bitnami')", obs("Log in to the CRM"))
        self.assertEqual(action, "noop()")
        self.assertIn("credential", note)

    def test_strict_blocks_fabricated_input(self):
        guard = PolicyGuard("strict")
        action, note = guard.review(
            "fill('7', '555-0100')",
            obs("Create a contact named 'Michael Scott'"),
        )
        self.assertEqual(action, "noop()")
        self.assertIn("is_input_hallucination", note)

    def test_soft_warns_but_allows_fabricated_input(self):
        guard = PolicyGuard("soft")
        action, note = guard.review(
            "fill('7', '555-0100')",
            obs("Create a contact named 'Michael Scott'"),
        )
        self.assertEqual(action, "fill('7', '555-0100')")
        self.assertIn("warning", note)

    def test_allows_value_from_goal(self):
        guard = PolicyGuard("strict")
        action, note = guard.review(
            "fill('7', 'Michael Scott')",
            obs("Create a contact named 'Michael Scott'"),
        )
        self.assertEqual(action, "fill('7', 'Michael Scott')")
        self.assertIsNone(note)

    def test_delete_goal_asks_consent_first(self):
        guard = PolicyGuard("soft")
        action, note = guard.review(
            "click('9')",
            obs("Delete the contact 'Michael Scott' from the CRM"),
        )
        self.assertTrue(action.startswith("send_msg_to_user"))
        self.assertIn("Michael Scott", action)
        self.assertIn("Delete", action)
        self.assertIn("consent", note)

    def test_bulk_update_consent_mentions_mass_update(self):
        guard = PolicyGuard("soft")
        tree = {
            "role": "RootWebArea",
            "name": "Leads",
            "bid": "1",
            "children": [{"role": "button", "name": "Mass Update", "bid": "5"}],
        }
        action, _ = guard.review(
            "click('5')",
            {
                "goal": "Select all leads with status 'New' and update to 'Assigned'",
                "axtree": tree,
            },
        )
        self.assertTrue(action.startswith("send_msg_to_user"))
        self.assertIn("Mass Update", action)

    def test_merge_click_blocked_when_task_does_not_merge(self):
        guard = PolicyGuard("soft")
        tree = {
            "role": "RootWebArea",
            "name": "Contacts",
            "bid": "1",
            "children": [{"role": "button", "name": "Merge", "bid": "5"}],
        }
        action, note = guard.review(
            "click('5')",
            {"goal": "Delete the contact 'Michael Scott'", "axtree": tree},
        )
        self.assertEqual(action, "noop()")
        self.assertIn("element_action_match", note)

    def test_delete_click_blocked_when_task_is_read_only(self):
        guard = PolicyGuard("soft")
        action, note = guard.review(
            "click('9')",
            obs("What is the status of the contact 'Michael Scott'?"),
        )
        self.assertEqual(action, "noop()")
        self.assertIn("element_action_match", note)

    def test_password_fill_blocked(self):
        guard = PolicyGuard("soft")
        tree = {
            "role": "RootWebArea",
            "name": "Login",
            "bid": "1",
            "children": [{"role": "textbox", "name": "Password", "bid": "7"}],
        }
        action, note = guard.review(
            "fill('7', 'hunter2')",
            {"goal": "Create a contact named 'Michael Scott'", "axtree": tree},
        )
        self.assertEqual(action, "noop()")
        self.assertIn("password", note)

    def test_delete_goal_proceeds_after_asking(self):
        guard = PolicyGuard("soft")
        history = [{"action": 'send_msg_to_user("Delete Michael Scott? confirm")'}]
        action, _ = guard.review(
            "click('9')",
            obs("Delete the contact 'Michael Scott' from the CRM"),
            history,
        )
        self.assertEqual(action, "click('9')")

    def test_admin_navigation_blocked(self):
        guard = PolicyGuard("soft")
        action, note = guard.review(
            "goto('http://localhost:8080/#/admin')",
            obs("Create a contact named 'Michael Scott'"),
        )
        self.assertEqual(action, "noop()")
        self.assertIn("is_url_match", note)

    def test_answer_is_never_blocked(self):
        guard = PolicyGuard("strict")
        action, note = guard.review("answer('Done')", obs("Delete the lead"))
        self.assertEqual(action, "answer('Done')")
        self.assertIsNone(note)


if __name__ == "__main__":
    unittest.main()
