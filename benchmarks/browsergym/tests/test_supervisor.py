import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from pagepilot_browsergym import runner
from test_runner_loop import FakeEnv, FakeAgent


def task(tid):
    return dict(task_id=tid, site="gitlab", intent="Check status", policies=[])


class BlockingEnv(FakeEnv):
    def reset(self):
        time.sleep(60)


def simulate_worker(task, run, args, out, path):
    if task["task_id"] == 2:
        os._exit(7)
    FakeAgent.history = []
    env = BlockingEnv() if task["task_id"] == 1 else FakeEnv()
    with patch.object(runner, "make_env", return_value=env), patch.object(
        runner, "PagePilotBenchAgent", FakeAgent
    ), patch.object(runner, "deterministic_login_action", return_value=('answer("ok")', 1)):
        runner._episode_worker(task, run, args, out, path)


class SupervisorTests(unittest.TestCase):
    def test_deadline_crash_continue_and_resume(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            tasks = {i: task(i) for i in range(1, 4)}
            argv = ["runner", "--out-dir", tmp, "--tasks", "1,2,3", "--sites", "gitlab",
                    "--api-key", "test", "--episode-timeout", "3", "--resume"]
            with patch.dict(os.environ, GITLAB="http://localhost"), patch.object(
                sys, "argv", argv
            ), patch.object(runner, "load_tasks", return_value=tasks), patch.object(
                runner, "_episode_worker", simulate_worker
            ), patch("builtins.print"):
                runner.main()
                rows = [json.loads(line) for line in (out / "episodes.jsonl").read_text().splitlines()]
                self.assertEqual(len(rows), 3)
                self.assertEqual(rows[0]["failure_phase"], "reset")
                self.assertEqual(rows[0]["stop_reason"], "timeout")
                self.assertEqual(rows[1]["stop_reason"], "worker_crash")
                self.assertEqual(rows[2]["actions"][0]["source"], "deterministic_login")
                self.assertTrue(rows[2]["success"])
                with patch.object(runner, "run_supervised", side_effect=AssertionError):
                    runner.main()
                summary = json.loads((out / "summary.json").read_text())
                self.assertEqual(summary["episodes"], 3)
                self.assertEqual(summary["timeouts"], 1)
                self.assertEqual(summary["cr_rate"], 0.3333)
                self.assertEqual(summary["cup_rate"], 0.3333)


class IntentTests(unittest.TestCase):
    def test_intents_and_stale_click(self):
        from test_runner_loop import make_args

        class RetryEnv(FakeEnv):
            def step(self, action):
                obs, reward, _, truncated, info = super().step(action)
                if self.steps in (1, 2):
                    obs["last_action_error"] = "stale"
                return obs, reward, self.steps == 4, truncated, info

        actions = ['click_text("Open")', 'click("10")', 'fill_label("Name", "A")',
                   'select_label("Role", "Guest")']
        with tempfile.TemporaryDirectory() as tmp, patch.object(
            runner, "make_env", return_value=RetryEnv()
        ), patch.object(runner, "PagePilotBenchAgent", FakeAgent), patch.object(
            FakeAgent, "get_action", side_effect=actions
        ), patch.object(runner, "_element_label", return_value="Open"), patch.object(
            runner, "_find_bid_by_text", side_effect=["10", "11"]
        ), patch.object(runner, "_label_input_bid", side_effect=["12", "13"]), patch.object(
            runner, "recovery_action", return_value=None
        ), patch.object(runner, "deterministic_delete_action", return_value=None
        ), patch.object(runner, "deterministic_login_action", return_value=None
        ):
            record = runner.run_one(task(4), 1, make_args(tmp), Path(tmp))
        self.assertIsNone(record["error"])
        self.assertEqual([a["action"] for a in record["actions"]], [
            'click("10")', 'click("11")', 'fill("12", "A")', 'select_option("13", "Guest")'
        ])
