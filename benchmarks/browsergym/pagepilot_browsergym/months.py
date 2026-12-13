"""Count matching authors in an inclusive month interval on a GitLab history."""
import datetime
import re


def month(value):
    for fmt in ("%b %Y", "%B %Y", "%m/%Y", "%Y/%m", "%Y-%m"):
        try:
            return datetime.datetime.strptime(value.strip(), fmt).date()
        except ValueError:
            continue
    return None


def calendar_span(value):
    if re.fullmatch(r"[0-9]{4}", value) and int(value):
        return datetime.date(int(value), 1, 1), datetime.date(int(value), 12, 1)
    day = month(value)
    return (day, day) if day else None


def interval(goal):
    match = re.fullmatch(r"how many commits did (.+?) make (\w+) (.+?)\??",
                         goal.strip(), re.I)
    if not match:
        return None
    names = re.split(r" and ", match[1], flags=re.I)
    prep, value = match[2].lower(), match[3].strip()
    # Allow one extra letter in 'during' only before a complete calendar value.
    if prep in {"in", "during"} or (len(prep) == 7 and any(
            prep[:i] + prep[i+1:] == "during" for i in range(len(prep)))):
        span = calendar_span(value)
        return (names, *span) if span else None
    if prep != "between":
        return None
    spans = []
    for sep in re.finditer(r" and |-|–", value, re.I):
        left = calendar_span(value[:sep.start()].strip())
        right = calendar_span(value[sep.end():].strip())
        if left and right and left[0] <= right[1]:
            spans.append((names, left[0], right[1]))
    if len(spans) == 1:
        return spans[0]
    return None


def count_months(text, names, start, end):
    # Only called on the first unfiltered history page. An older day must
    # witness the lower bound, since the last visible group can be partial.
    headings = list(re.finditer(r"(?m)^(\d{1,2} [A-Za-z]{3}, \d{4})\s+(\d+) commits?\s*$", text))
    if not headings or re.search(r"(?im)^\s*(?:loading|show more|load more|\.\.\.)", text):
        return None
    previous = None
    total = 0
    authors_seen = {name: set() for name in names}
    for i, heading in enumerate(headings):
        try:
            day = datetime.datetime.strptime(heading[1], "%d %b, %Y").date()
        except ValueError:
            return None
        if previous and day >= previous:
            return None
        previous = day
        if not start <= day.replace(day=1) <= end:
            continue
        stop = headings[i+1].start() if i+1 < len(headings) else len(text)
        authors = re.findall(r"(?m)^([^\n]+?) authored\b", text[heading.end():stop])
        if len(authors) != int(heading[2]):
            return None
        for author in authors:
            matches = [name for name in names if re.search(r"\b" + re.escape(name) + r"\b", author, re.I)]
            total += bool(matches)
            for name in matches:
                authors_seen[name].add(author.casefold().strip())
    if previous < start and all(len(values) <= 1 for values in authors_seen.values()):
        return total
    return None


def history_action(text, period, state, url):
    """Scroll only when append-only history growth can be checked by short SHA."""
    ids = re.findall(r"(?m)^([0-9a-f]{8,40})[ \t]*$", text)
    previous = state.get("ids", [])
    if len(set(ids)) != len(ids):
        return None
    if previous and (url != state["url"] or ids[:len(previous)] != previous
                     or len(ids) <= len(previous)):
        return None
    count = count_months(text, *period)
    if count is not None:
        if previous and len(ids) != len(re.findall(r"(?m)^[^\n]+? authored\b", text)):
            return None
        return f'answer("{count}")'
    headings = re.findall(r"(?m)^(\d{1,2} [A-Za-z]{3}, \d{4})\s+\d+ commits?\s*$", text)
    if not headings or not ids or state.get("moves", 0) >= 3:
        return None
    try:
        last = datetime.datetime.strptime(headings[-1], "%d %b, %Y").date()
    except ValueError:
        return None
    if last < period[1]:
        return None
    state.update(url=url, ids=ids, moves=state.get("moves", 0) + 1)
    return f"scroll(0, {max(5000, len(ids)*200)})"
