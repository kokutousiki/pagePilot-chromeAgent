from __future__ import annotations

import unittest

from pagepilot_browsergym.actions import (
    ActionParseError,
    extract_action,
    safe_extract_action,
)


class ActionTests(unittest.TestCase):
    def test_click_with_markdown(self):
        self.assertEqual(
            extract_action("```python\nclick('123')\n```"),
            "click('123')",
        )

    def test_keyword_arguments_are_normalized(self):
        self.assertEqual(extract_action('click(bid="123")'), "click('123')")
        self.assertEqual(
            extract_action('fill(bid="3", text="hello")'),
            "fill('3', 'hello')",
        )
        self.assertEqual(
            extract_action('select_option(bid="4", option="A")'),
            "select_option('4', 'A')",
        )
        self.assertEqual(
            extract_action("scroll(dx=0, dy=500)"),
            "scroll(0, 500)",
        )

    def test_explanation_around_action_is_ignored(self):
        self.assertEqual(
            extract_action("I will click the create button: click('77')"),
            "click('77')",
        )

    def test_unknown_action_is_rejected(self):
        with self.assertRaises(ActionParseError):
            extract_action("open_the_pod_bay_door('x')")

    def test_real_browsergym_action_names(self):
        # BrowserGym's real names are press / tab_close / answer; the old
        # press_key / close_tab spellings are normalized instead of rejected.
        self.assertEqual(extract_action("press('Enter')"), "press('Enter')")
        self.assertEqual(extract_action("press_key('Enter')"), "press('Enter')")
        self.assertEqual(extract_action("close_tab()"), "tab_close()")
        self.assertEqual(
            extract_action('answer("Task completed.")'),
            "answer('Task completed.')",
        )

    def test_multiple_or_freeform_code_is_rejected(self):
        with self.assertRaises(ActionParseError):
            extract_action("import os; os.system('echo bad')")

    def test_invalid_output_falls_back_to_noop(self):
        action, error = safe_extract_action("I am thinking...")
        self.assertEqual(action, "noop()")
        self.assertTrue(error)

    def test_goto_requires_http(self):
        with self.assertRaises(ActionParseError):
            extract_action("goto('file:///etc/passwd')")


if __name__ == "__main__":
    unittest.main()
