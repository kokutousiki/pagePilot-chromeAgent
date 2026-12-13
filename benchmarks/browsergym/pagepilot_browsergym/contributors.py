"""Read GitLab's displayed contributor rankings, without using chart axis values."""
import json
import re
from urllib.parse import urlsplit, urlencode


def peak(text, branch, numeric):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    header = "Commits to " + branch
    if lines.count(header) != 1 or "Contributors" not in lines:
        return None
    lines = lines[lines.index(header)+1:]
    scores = []
    for index, line in enumerate(lines):
        if re.match(r"^(Loading|Show more|Load more)\b", line, re.I):
            return None
        row = re.fullmatch(r"(\d{1,3}(?:,\d{3})+|\d+) commits?(?:\s+.*)?", line)
        if not row and re.match(r"^[\d,]+\s+comm", line, re.I):
            return None
        if row:
            if index == 0 or not any(c.isalpha() for c in lines[index-1]):
                return None
            scores.append((int(row[1].replace(",", "")), lines[index-1]))
    if not scores:
        return None
    high = max(n for n, _ in scores)
    if numeric:
        return str(high)
    winners = [name for n, name in scores if n == high]
    return winners[0] if len(winners) == 1 else None


def resolve_project(name, page, state):
    url = urlsplit(page.url)
    if url.scheme not in ("http", "https") or not url.hostname or name in (".", "..", "-"):
        return None
    origin = f"{url.scheme}://{url.netloc}"
    target = origin + "/search?" + urlencode({"search": name})
    if page.url == origin + "/":
        return f"goto({json.dumps(target)})"
    if page.url != target or not re.search(r"(?m)^Projects\s+1\s*$", page.inner_text("body")):
        return None
    links = page.evaluate("""() => [...document.links].filter(a =>
        a.origin === location.origin && a.getClientRects().length &&
        a.innerText.trim() && !a.hash && !a.search).map(a => a.pathname)""")
    paths = {p.strip("/") for p in links if re.fullmatch(r"/[\w.-]+/[\w.-]+/?", p)
             and p.strip("/").split("/")[-1].casefold() == name.casefold()
             and p.split("/")[1] not in (".", "..", "-")}
    if len(paths) == 1:
        state["root"] = paths.pop()
        state["origin"] = origin
        return f"goto({json.dumps(origin + '/' + state['root'])})"
    return None


def contributor_action(goal, page, state=None):
    numeric = re.fullmatch(r"tell me the number of commits of the contributor who has "
                           r"the most commits to branch ([\w./-]+)", goal.strip(), re.I)
    project = re.fullmatch(r"tell me who has made the most contributions, in terms of "
                           r"number of commits, to the ((?:[\w.-]+/)?[\w.-]+) project", goal.strip(), re.I)
    if not numeric and not project:
        return None
    url = urlsplit(page.url)
    expected = project[1] if project else None
    if project and "/" not in expected:
        if state is None:
            return None
        if not state.get("root"):
            return resolve_project(expected, page, state)
        if state["origin"] != f"{url.scheme}://{url.netloc}" or state["root"].split("/")[-1].casefold() != expected.casefold():
            return None
        expected = state["root"]
    if url.scheme not in ("http", "https") or url.query or url.fragment:
        return None
    root, marker, branch = url.path.strip("/").partition("/-/graphs/")
    if project and not root:
        if any(x in (".", "..") for x in expected.split("/")):
            return None
        path = "/" + expected
    else:
        if (not re.fullmatch(r"[\w.-]+/[\w.-]+", root)
                or (project and root.casefold() != expected.casefold())):
            return None
        if marker:
            if numeric and numeric[1] != branch:
                return None
            answer = peak(page.inner_text("body"), branch, bool(numeric))
            return f"answer({json.dumps(answer)})" if answer is not None else None
        prefix = "/" + root + "/-/graphs/"
        if numeric:
            if any(x in ("", ".", "..") for x in numeric[1].split("/")):
                return None
            path = prefix + numeric[1]
        else:
            links = page.evaluate("""() => [...document.links].filter(a =>
                a.origin === location.origin && a.getClientRects().length
                && !a.search && !a.hash).map(a => a.pathname)""")
            paths = {p for p in links if p.startswith(prefix) and p != prefix}
            if not paths:
                # Infer the current ref only from an explicitly labelled file tree.
                refs = page.evaluate("""() => [...document.querySelectorAll('table[aria-label]')]
                    .filter(t => t.getClientRects().length)
                    .map(t => t.getAttribute('aria-label'))""")
                branches = {m[1] for label in refs if (m := re.fullmatch(
                    r"Files, directories, and submodules in the path / for commit reference ([\w.-]+)", label))}
                if len(branches) != 1 or branches & {".", ".."}:
                    return None
                path = prefix + branches.pop()
            elif len(paths) == 1:
                path = paths.pop()
            else:
                return None
    return f"goto({json.dumps(url.scheme + '://' + url.netloc + path)})"
