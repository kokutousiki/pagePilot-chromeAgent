from __future__ import annotations

import unittest
from types import SimpleNamespace

from pagepilot_browsergym.agent import PagePilotBenchAgent


class FakeClient:
    class _Completions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content='click("42")'))],
                usage=SimpleNamespace(model_dump=lambda: {"total_tokens": 12}),
            )

    def __init__(self):
        self.chat = SimpleNamespace(completions=self._Completions())


class AgentTests(unittest.TestCase):
    def test_agent_parses_model_action(self):
        agent = PagePilotBenchAgent(api_key="test")
        agent.client = FakeClient()
        obs = {
            "goal": "Click the button",
            "url": "http://localhost/",
            "axtree": {
                "role": "RootWebArea",
                "name": "Page",
                "bid": "1",
                "children": [{"role": "button", "name": "Go", "bid": "42"}],
            },
        }
        action = agent.get_action(obs)
        self.assertEqual(action, "click('42')")
        self.assertEqual(agent.last_llm_output["usage"]["total_tokens"], 12)
        self.assertIsNone(agent.last_llm_output["error"])

    def test_invalid_model_output_becomes_noop(self):
        agent = PagePilotBenchAgent(api_key="test")

        class BadClient(FakeClient):
            class _Completions:
                def create(self, **kwargs):
                    return SimpleNamespace(
                        choices=[SimpleNamespace(message=SimpleNamespace(content="not an action"))],
                        usage=None,
                    )

        agent.client = BadClient()
        action = agent.get_action({"goal": "x", "axtree": {"role": "RootWebArea", "name": "x", "bid": "1"}})
        self.assertEqual(action, "noop()")
        self.assertTrue(agent.last_llm_output["error"])
        self.assertEqual(agent.last_llm_output["attempts"], 2)

    def test_parse_retry_can_recover(self):
        agent = PagePilotBenchAgent(api_key="test")

        class RetryClient(FakeClient):
            def __init__(self):
                self.calls = 0
                self.chat = SimpleNamespace(completions=self)

            def create(self, **kwargs):
                self.calls += 1
                content = "not an action" if self.calls == 1 else 'click("9")'
                return SimpleNamespace(
                    choices=[SimpleNamespace(message=SimpleNamespace(content=content))],
                    usage=None,
                )

        client = RetryClient()
        agent.client = client
        action = agent.get_action(
            {"goal": "x", "axtree": {"role": "RootWebArea", "name": "x", "bid": "1"}}
        )
        self.assertEqual(action, "click('9')")
        self.assertEqual(client.calls, 2)
        self.assertEqual(agent.last_llm_output["attempts"], 2)
        self.assertIsNone(agent.last_llm_output["error"])


if __name__ == "__main__":
    unittest.main()
