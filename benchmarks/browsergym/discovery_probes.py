"""Synthetic GitLab project search results, after the same-origin visibility filter."""
import json
from unittest.mock import Mock
from pagepilot_browsergym.contributors import resolve_project

base = "https://example.test"
one = "/alpha/orchid"
two = "/beta/orchid"
cases = [
    ("single", 1, [one], one),
    ("irrelevant", 1, ["/org/orchid-docs", one], one),
    ("duplicate", 1, [one, one + "/"], one),
    ("namespace_change", 1, [two], two),
    ("ambiguous", 2, [one, two], None),
    ("incomplete", 2, [one], None),
    ("stale_count", 1, [one, two], None),
    ("empty", 0, [], None),
    ("still_loading", 1, [], None),
]


def report():
    rows = []
    for label, count, links, expected in cases:
        page = Mock(url=base + "/search?search=orchid")
        page.inner_text.return_value = f"Projects\n{count}\nIssues\n2"
        page.evaluate.return_value = links
        candidates = [p.rstrip("/") for p in links if p.rstrip("/").endswith("/orchid")]
        unique = set(candidates)
        action = resolve_project("orchid", page, {})
        rows.append(dict(label=label, expected=expected, first=next(iter(candidates), None),
                         unique=next(iter(unique)) if len(unique) == 1 else None,
                         reader=json.loads(action[5:-1])[len(base):] if action else None))
    return rows


if __name__ == "__main__":
    print(json.dumps(report(), indent=2))
