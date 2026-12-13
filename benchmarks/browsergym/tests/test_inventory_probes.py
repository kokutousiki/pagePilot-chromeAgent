import unittest
from inventory_probes import score


class InventoryEvidenceTests(unittest.TestCase):
    def test_state_does_not_identify_writer(self):
        a = score("receive", 5, [("agent", "A", 8)])
        b = score("receive", 5, [("other", "A", 8)])
        self.assertEqual(a["state_only"], b["state_only"])
        self.assertNotEqual(a["state_and_origin"], b["state_and_origin"])

    def test_valid_noop_and_stale_receipt(self):
        self.assertTrue(score("set", 8, [])["state_and_origin"])
        self.assertFalse(score("receive", 8, [])["state_and_origin"])
        self.assertFalse(score("receive", 5, [("agent", "A", 8), ("agent", "B", 7)])["state_only"])
