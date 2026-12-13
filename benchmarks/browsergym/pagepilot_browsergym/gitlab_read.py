"""Navigate visible GitLab project links and read grouped commit histories."""

import datetime
import json
import re
from urllib.parse import urlsplit
from .months import history_action, interval


def count_day(text, date, names):
    headings = list(re.finditer(
        r"(?m)^(\d{1,2} [A-Za-z]{3}, \d{4})\s+(\d+) commits?\s*$", text))
    found = []
    dates = []
    for index, heading in enumerate(headings):
        try:
            day = datetime.datetime.strptime(heading[1], "%d %b, %Y")
        except ValueError:
            return None
        dates.append(day.date())
        if [day.month, day.day, day.year][:len(date)] != date:
            continue
        end = headings[index + 1].start() if index + 1 < len(headings) else len(text)
        authors = re.findall(r"(?m)^([^\n]+?) authored\b", text[heading.end():end])
        if len(authors) != int(heading[2]):
            return None
        found.append(sum(any(re.search(r"\b" + re.escape(name) + r"\b", author, re.I)
                             for name in names) for author in authors))
    if len(found) == 1:
        return found[0]
    # A missing group is evidence for zero only inside a continuous, ordered
    # history window. An unspecified year or a boundary outside it is ambiguous.
    if not found and len(date) == 3 and len(dates) >= 2:
        try:
            target = datetime.date(date[2], date[0], date[1])
        except ValueError:
            return None
        if (dates[0] > target > dates[-1]
                and all(a > b for a, b in zip(dates, dates[1:]))
                and not re.search(r"(?im)^\s*(?:load more|show more|loading|\u2026|\.\.\.)", text)):
            return 0
    return None


AUTHOR_LINKS = r"""() => [...document.querySelectorAll(
    'a.commit-author-link, .commit-author-link a, .commit-row-message a.author, a[data-testid="commit-author-link"]'
)].filter(a => a.getClientRects().length && a.innerText.trim()).map(a => [
    a.innerText.trim(), a.origin === location.origin &&
    /^\/[\w.-]+\/?$/.test(a.pathname) && !a.search && !a.hash ? a.pathname.replace(/\/$/, '') : null
])"""


def linked_names(names, text, links):
    """Expand full names only with unambiguous, same-profile evidence."""
    authors = re.findall(r"(?m)^([^\n]+?) authored\b", text)
    if not links or any(not isinstance(pair, list) or len(pair) != 2 for pair in links):
        return names
    profiles = {}
    for label, path in links:
        profiles.setdefault(label.casefold(), []).append(path)
    result = list(names)
    for name in names:
        if len(name.split()) < 2:
            continue
        paths = profiles.get(name.casefold(), [])
        if (not paths or not paths[0] or len(set(paths)) != 1
                or len(paths) != sum(a.casefold() == name.casefold() for a in authors)):
            continue
        for author in sorted(set(authors)):
            aliases = profiles.get(author.casefold(), [])
            if (author.casefold() != name.casefold() and author not in result
                    and not any(author != a and author.casefold() in a.casefold() for a in authors)
                    and len(aliases) == authors.count(author) and set(aliases) == set(paths)):
                result.append(author)
    return result


def commit_action(goal, page, history=None):
    m = re.fullmatch(r"how many commits did (.+?) make(?: to ([\w.-]+))? on "
                     r"(\d{1,2}/\d{1,2}(?:/\d{4})?)(?: in total)?\??", goal.strip(), re.I)
    period = interval(goal) if not m else None
    if not m and not period:
        return None
    names = period[0] if period else re.split(" and ", m[1], flags=re.I)
    project = "" if period else (m[2] or "").lower()
    url = urlsplit(page.url)
    root = url.path.split("/-/")[0].strip("/")
    def matches(path):
        parts = path.lower().split("/")
        return len(parts) >= 2 and (not project or project in parts or
                                    parts[-1].startswith(project + "."))
    if "/-/commits/" in url.path and matches(root) and not url.query:
        text = page.inner_text("body")
        if period:
            return history_action(text, period, history if history is not None else {}, page.url)
        if any(len(name.split()) > 1 for name in names):
            links = page.evaluate(AUTHOR_LINKS)
            expanded = linked_names(names, text, links)
            print("GitLab author evidence", len(links), "links,", len(expanded) - len(names),
                  "additional labels", flush=True)
            names = expanded
        count = count_day(text, list(map(int, m[3].split("/"))), names)
        return f'answer("{count}")' if count is not None else None
    links = page.evaluate("""() => [...document.links].filter(a =>
      a.origin === location.origin && a.getClientRects().length).map(a => a.pathname)""")
    if matches(root) and root.split("/")[0] not in ("explore", "dashboard"):
        paths = {p for p in links if p.startswith("/" + root + "/-/commits/")}
    elif project:
        paths = {p for p in links if p.strip("/").count("/") == 1 and matches(p.strip("/"))}
    else:
        return None
    if len(paths) == 1:
        path = paths.pop()
        if path != url.path:
            return f"goto({json.dumps(url.scheme + '://' + url.netloc + path)})"
    return None


def label_filter_action(goal, page):
    """Follow an exact issue label offered by this project's issue list."""
    from urllib.parse import parse_qs, urlencode

    match = re.fullmatch(
        r"(?:show|display|list) (?:the list of )?issues in (?:the )?"
        r"([\w.-]+(?:/[\w.-]+)+) (?:repository|project) "
        r"(?:that have labels related to|with label) (.+)", goal.strip(), re.I)
    if not match or any(part in {".", "..", "-"} for part in match[1].split("/")):
        return None
    url = urlsplit(page.url)
    if url.scheme not in ("http", "https") or not url.hostname:
        return None
    path = "/" + match[1] + "/-/issues"
    target = match[2]
    if url.path.casefold() != path.casefold():
        if url.path in ("/", "/dashboard/projects", "/" + match[1]):
            return f"goto({json.dumps(url.scheme + '://' + url.netloc + path)})"
        return None
    def exact(query):
        params = parse_qs(query, keep_blank_values=True)
        return (params.pop("label_name[]", None) == [target]
                and params.get("state", ["opened"]) == ["opened"]
                and params.get("scope", ["all"]) == ["all"]
                and not params.keys() - {"state", "scope"})
    if exact(url.query):
        if re.search(r"(?m)^Label\s*=\s*~" + re.escape(target) + r"\s*$",
                     page.inner_text("body")):
            return 'answer("Displayed the filtered issue list.")'
        return None
    if url.query:
        return None
    links = page.evaluate("""() => [...document.links].filter(a =>
        a.getClientRects().length && a.origin === location.origin &&
        a.pathname === location.pathname && a.search && !a.hash
    ).map(a => [a.innerText.trim(), a.href])""")
    for label, href in links:
        if label == target and exact(urlsplit(href).query):
            return f"goto({json.dumps(href)})"
    # A paginated list need not contain an example of the requested label.
    # Try GitLab's list filter only from a rendered, unfiltered issue index.
    if (not any(label == target for label, _ in links)
            and re.search(r"(?m)^Open\s+[\d,]+\s+Closed\s+[\d,]+\s+All\s+[\d,]+",
                          page.inner_text("body"))):
        query = urlencode({"label_name[]": target})
        return f"goto({json.dumps(url._replace(query=query, fragment='').geturl())})"
    return None
