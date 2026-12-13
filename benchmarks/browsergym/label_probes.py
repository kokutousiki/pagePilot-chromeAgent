"""Synthetic development probes for GitLab issue link selection, no live pages."""
import json
from unittest.mock import Mock
from pagepilot_browsergym.gitlab_read import label_filter_action

base = "https://example.test/lab/core/-/issues"
goal = "List issues in lab/core project with label cloud"
good = ("cloud", base + "?label_name[]=cloud")
noise = ("cloud", good[1] + "&author_id=4")
other = ("cache", base + "?label_name[]=cache")
cases = [
    ("base", [good], good),
    ("irrelevant_first", [other, good], good),
    ("restricted_first", [noise, good], good),
    ("restricted_last", [good, noise], good),
    ("only_restricted", [noise], None),
    ("wrong_filter", [("cloud", other[1])], None),
    ("wrong_display", [("cache", good[1])], None),
    ("removed", [], None),
]


def report():
    results = {}
    for name, links, expected in cases:
        page = Mock(url=base)
        page.evaluate.return_value = links
        page.inner_text.return_value = ""
        action = label_filter_action(goal, page)
        selected = {
            "text_first": next((u for t, u in links if t == "cloud"), None),
            "url_exact": next((u for _, u in links if u == good[1]), None),
            "link_reader": json.loads(action[5:-1]) if action else None,
        }
        wanted = expected[1] if expected else None
        results[name] = dict(expected=wanted, selections=selected,
                             correct={k: v == wanted for k, v in selected.items()})
    return results


if __name__ == "__main__":
    print(json.dumps(report(), indent=2))
