import unittest
from unittest.mock import Mock
from pagepilot_browsergym.foreground import foreground
from parallel_rsi import validate, choose


class ParallelTest(unittest.TestCase):
    def test_slots(self):
        queue = [(0, {"site":"suitecrm"}), (1, {"site":"gitlab"})]
        stats = dict(cpu=15, mem_gib=12, disk_gib=9)
        used = {("suitecrm",port) for port in (8081,8082,8083)}
        self.assertEqual(choose(queue, used, stats, 5)[0], 1)
        self.assertIsNone(choose(queue, used, stats, 3))
        for key, value in (("cpu",99),("mem_gib",2),("disk_gib",3)):
            self.assertIsNone(choose(queue, used, {**stats,key:value}, 5))

    def test_duplicate_and_unreviewed(self):
        job = dict(site="suitecrm", version="v23", tasks=[317], readers="on")
        validate([job])
        with self.assertRaises(ValueError):
            validate([job, job])
        with self.assertRaises(ValueError):
            validate([{**job,"tasks":[235]}])

    def test_foreground(self):
        page = Mock()
        page.evaluate.return_value = [["Phone: 888-111-2222",[]],["Phone: 888-333-4444",[0]]]
        self.assertEqual(foreground("Front phone", page),"888-333-4444")
        page.evaluate.return_value = [["Code: RED-9",[1]],["Code: BLUE-8",[]]]
        self.assertEqual(foreground("topmost code", page),"RED-9")
        page.evaluate.return_value[0][1].clear()
        self.assertIsNone(foreground("topmost code", page))
