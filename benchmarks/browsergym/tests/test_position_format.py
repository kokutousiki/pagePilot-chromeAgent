import unittest
from pagepilot_browsergym.runner import normalize_answer_action


class PositionTests(unittest.TestCase):
    def test_format(self):
        task = dict(site="suitecrm", intent="Report the position number (1-7, left to right)")
        for text in ["position 5", "5th (position 5)", "\u7b2c 5 \u4e2a"]:
            self.assertEqual(normalize_answer_action(f"answer('{text}')", task)[0], 'answer("5")')
        for text in ["position 5 or 6", "position 9", "5 options", "position 1.5"]:
            action = f"answer('{text}')"
            self.assertEqual(normalize_answer_action(action, task), (action, None))
