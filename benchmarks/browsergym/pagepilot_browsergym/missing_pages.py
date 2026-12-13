"""Bound retries when GitLab repeatedly returns the same missing pages."""
import re
from urllib.parse import parse_qs, urlencode, urlsplit
import json


def missing_cycle(snapshot, recent):
    tree = snapshot.get("axtree") or ""
    url = snapshot.get("url")
    if not (url and tree.startswith("RootWebArea 'Not Found'") and
            "image '404'" in tree and "heading 'Page Not Found'" in tree):
        recent.clear()
        return False
    recent.append(url)
    del recent[:-4]
    return len(recent) == 4 and len(set(recent)) <= 2


def branch_lookup(goal, url):
    """Check branch availability on a graph miss, never substitute the default."""
    parsed = urlsplit(url)
    root, sep, ref = parsed.path.partition("/-/graphs/")
    if (not sep or not re.fullmatch(r"/[\w.-]+/[\w.-]+", root)
            or not re.fullmatch(r"[\w.-]+", ref) or parsed.query or parsed.fragment
            or not re.search(r"\bbranch\s+" + re.escape(ref) + r"$", goal.strip())):
        return None
    target = parsed._replace(path=root + "/-/branches/all", query=urlencode({"search": ref}))
    return f"goto({json.dumps(target.geturl())})"


def branch_clarification(snapshot, expected_action):
    """Only ask about a missing ref after the exact branch lookup returned empty."""
    url = snapshot.get("url")
    if not url or expected_action != f"goto({json.dumps(url)})":
        return None
    parsed = urlsplit(url)
    params = parse_qs(parsed.query, keep_blank_values=True)
    refs = params.get("search", [])
    if (not parsed.path.endswith("/-/branches/all") or len(params) != 1
            or len(refs) != 1 or not re.fullmatch(r"[\w.-]+", refs[0])):
        return None
    ref = refs[0]
    tree = snapshot.get("axtree") or ""
    main = tree.partition("] main ''")[2]
    main = re.split(r"(?m)^[ \t]*\[\d+\] (?:contentinfo|banner|navigation|complementary)\b",
                    main, maxsplit=1)[0]
    if not (f"searchbox 'Filter by branch name' value='{ref}'" in main
            and "StaticText 'No branches to show'" in main
            and not any(s in main for s in ("Copy branch name", "Loading", "busy=True", "[truncated"))):
        return None
    message = (f"The branch search returned no results for {ref}. "
               "Which branch should I use?")
    return f"answer({json.dumps(message)})"
