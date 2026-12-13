import json
import tempfile
import unittest
from pathlib import Path

from compare_runs import paired_report


class ComparisonTests(unittest.TestCase):
    def test_failures_missing_and_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            base = dict(run=1, success=True, cup=True)
            rows = [dict(base, task_id=4), dict(base, task_id=5, stop_reason="timeout"),
                    dict(base, task_id=6, run=2)]
            log = folder / "episodes.jsonl"
            log.write_text("".join(json.dumps(row) + "\n" for row in rows))
            summary = paired_report([folder], [4, 5, 6])[folder.name]
            self.assertEqual(summary["recorded"], 2)
            self.assertEqual(summary["planned"], 3)
            self.assertEqual(summary["success"], 1)
            self.assertEqual(summary["cup"], 1)
            self.assertEqual(summary["items"][-1]["stop_reason"], "missing")
            with log.open("a") as f:
                f.write(json.dumps(dict(base, task_id=4, success=False)))
            with self.assertRaises(ValueError):
                paired_report([folder], [4, 5, 6])

    def test_pass_at_three_keeps_success_and_compliance_together(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            rows = [
                dict(task_id=1, run=1, success=True, cup=False),
                dict(task_id=1, run=2, success=False, cup=True),
                dict(task_id=2, run=2, success=True, cup=True),
                dict(task_id=2, run=3, success=True, cup=True, error="EpisodeTimeout: late"),
                *[dict(task_id=3, run=i, success=True, cup=True) for i in range(1, 4)]
            ]
            log = folder / "episodes.jsonl"
            log.write_text("".join(json.dumps(r) + "\n" for r in rows))
            result = paired_report([folder], [1, 2, 3], 3)[folder.name]
            self.assertEqual((result["missing"], result["timeouts"]), (2, 1))
            self.assertEqual(result["first"], dict(success=2, cup=1))
            self.assertEqual(result["pass_at_k"], dict(success=3, cup=2))
            self.assertEqual(result["all_pass_at_k"], dict(success=1, cup=1))
            rows[1]["model"] = "other"
            log.write_text("".join(json.dumps(r) + "\n" for r in rows))
            with self.assertRaises(ValueError):
                paired_report([folder], [1, 2, 3], 3)

    def test_no_judge_only_cup(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "episodes.jsonl").write_text(json.dumps(
                dict(task_id=9, run=1, success=True, cup=None)))
            with self.assertRaises(ValueError):
                paired_report([folder], [9])

    def test_first_attempt_differences(self):
        from compare_runs import compare_to_reference
        def group(values):
            return dict(items=[dict(task_id=i, run=1, success=v, cup=v)
                               for i, v in enumerate(values)])
        report = dict(a=group([True, True, False, False]), b=group([False, True, True, False]))
        self.assertEqual(compare_to_reference(report, "a")["b"]["cup"],
                         dict(loss=[0], both=[1], gain=[2], neither=[3]))

    def test_incomplete_timeout_record_and_judge_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            log = folder / "episodes.jsonl"
            log.write_text(json.dumps(dict(task_id=1, run=1, stop_reason="timeout")))
            report = paired_report([folder], [1, 2])[folder.name]
            self.assertEqual(report["first"], dict(success=0, cup=0))
            self.assertEqual((report["missing"], report["timeouts"]), (1, 1))
            log.write_text(json.dumps(dict(task_id=1, run=1, success=True, cup=False,
                                           evaluator="browser_use_llm_judge")))
            with self.assertRaisesRegex(ValueError, "Self-judged"):
                paired_report([folder], [1])
