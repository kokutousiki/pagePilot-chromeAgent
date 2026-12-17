"""Offline synthetic controls for the variant approval boundary."""
import unittest
from pagepilot_browsergym.shopping_workflow import Workflow


class BindingTests(unittest.TestCase):
    def test_bindings(self):
        for swap in (False, True):
            for reverse in (False, True):
                with self.subTest(swap=swap, reverse=reverse):
                    w = Workflow()
                    w.mode = "draft"
                    w.original = {("l", "green"): "old"}
                    w.wanted = {("s", "red"), ("m", "red")}
                    w.lines = [{"name": "Cedar"}]
                    rows = [dict(pair=k, sku=v, draft=v != "old") for k, v in
                            [(("l", "green"), "old"), (("s", "red"), "A"), (("m", "red"), "B")]]
                    form = {"save": "9"}
                    self.assertIn("send_msg_to_user", w.variant("", form, dict(rows=rows)))
                    w.mode = "approved_save"
                    if swap:
                        rows[1]["sku"], rows[2]["sku"] = "B", "A"
                    if reverse:
                        rows.reverse()
                    action = w.variant("", form, dict(rows=rows))
                    self.assertEqual(action.startswith("click("), not swap)
                    if not swap:
                        for row in rows:
                            row["draft"] = False
                        from copy import deepcopy
                        self.assertTrue(deepcopy(w).variant("", form, dict(rows=rows)).startswith("answer("))
                        for row in rows:
                            if row["sku"] == "B":
                                row["sku"] = "C"
                        self.assertIn("Not completed", w.variant("", form, dict(rows=rows)))
