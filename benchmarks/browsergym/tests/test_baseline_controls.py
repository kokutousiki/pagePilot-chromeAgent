import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from baseline_controls import exact_prompt
from pagepilot_browsergym import runner
from test_runner_loop import FakeAgent, FakeEnv, make_args


class ControlTests(unittest.TestCase):
    def test_prompt_is_local_and_fail_closed(self):
        source = "policy\n# Response Format\nexamples"
        new = exact_prompt(source)
        self.assertTrue(new.startswith("policy\n# Response Format\n"))
        self.assertTrue(new.endswith("\nexamples"))
        with self.assertRaises(ValueError):
            exact_prompt(new + source)

    def test_readers_off_does_not_consult_page_reader(self):
        task = dict(task_id=9, site="suitecrm", intent="Check status", policies=[])
        with tempfile.TemporaryDirectory() as tmp, patch.object(
            runner, "make_env", return_value=FakeEnv()
        ), patch.object(runner, "PagePilotBenchAgent", FakeAgent), patch.object(
            runner, "current_page_answer"
        ) as read, patch.object(FakeAgent, "history", [], create=True):
            args = make_args(tmp)
            args.readers = "off"
            record = runner.run_one(task, 1, args, Path(tmp))
            read.assert_not_called()
            self.assertEqual(record["readers"], "off")
            self.assertTrue(record["success"])


    def test_page_text_control(self):
        from baseline_controls import with_page_text
        source = """def prep(obs):
    return {
            "policies": obs['policies'],
    }

def prompt(obs):
    return f'''# Chat History'''
"""
        namespace = {}
        exec(with_page_text(source), namespace)
        processed = namespace["prep"]({"policies": [], "read_page": "Displayed 47"})
        self.assertIn("Displayed 47", namespace["prompt"](processed))
        self.assertIn("# Chat History", namespace["prompt"](processed))
        with self.assertRaises(ValueError):
            with_page_text("incompatible")
