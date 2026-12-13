"""Synthetic evidence checks, never model or judge scores."""
import json
from pagepilot_browsergym.missing_pages import branch_clarification, branch_lookup

url = "https://host.example/lab/widget/-/branches/all?search=stable"
action = branch_lookup("on branch stable", "https://host.example/lab/widget/-/graphs/stable")
main = "[7] main ''\n"
search = "[8] searchbox 'Filter by branch name' value='stable'\n"
empty = "StaticText 'No branches to show'"
cases = [
    ("base", url, main+search+empty, True),
    ("navigation", url, "link 'Branches'\n"+main+search+empty, True),
    ("result", url, main+search+"link 'stable'", False),
    ("other_project", url.replace("widget", "editor"), main+search+empty, False),
    ("other_filter", url, main+search.replace("stable", "old")+empty, False),
    ("unsettled", url, main+search+empty+"\nLoading", False),
    ("conflict", url, main+search+empty+"\nbutton 'Copy branch name'", False),
    ("outside", url, empty+"\n"+main+search, False),
    ("stale_footer", url, main+search+"[9] contentinfo ''\n"+empty, False),
]


def report():
    result = []
    for name, address, tree, expected in cases:
        reply = branch_clarification(dict(url=address, axtree=tree), action)
        result.append(dict(name=name, expected=expected, text_only=empty in tree,
                           same_url=address == url and empty in tree, reply=reply,
                           reader=bool(reply)))
    return result


if __name__ == "__main__":
    print(json.dumps(report(), indent=2))
