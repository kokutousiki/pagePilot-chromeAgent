"""Navigate a signed-in user's issue list using visible GitLab controls."""
import json
import re
from urllib.parse import urlencode, urlsplit


PROFILE = """() => {
 const header = document.querySelector('header, [role=banner]');
 if (!header) return {};
 const avatar = [...header.querySelectorAll('a,button')].find(a =>
   a.getClientRects().length && a.querySelector('img.avatar, img.header-user-avatar'));
 return {text:header.innerText, bid:avatar?.getAttribute('bid')};
}"""

ROWS = r"""() => [...document.links].filter(a => a.origin === location.origin &&
 a.getClientRects().length && /\/-\/issues\/\d+$/.test(a.pathname)
 && a.innerText.trim()).map(a => [a.innerText.trim(), a.pathname])"""


def personal_action(goal, page, state):
    m = re.fullmatch(r'open my latest (updated|created) issue that has (?:keyword )?'
                     r'([^\n]+?) in its title to check if it is closed[.?!]?', goal.strip(), re.I)
    if not m:
        return None
    keyword = m[2].strip('"').strip()
    url = urlsplit(page.url)
    if not keyword or url.scheme not in ('http', 'https') or not url.hostname:
        return None
    origin = f"{url.scheme}://{url.netloc}"
    if state.get("origin", origin) != origin:
        return None
    if url.path == "/" and not url.query and not url.fragment:
        profile = page.evaluate(PROFILE)
        names = re.findall(r"(?m)^@([\w.-]+)\s*$", profile.get("text", ""))
        if len(names) != 1:
            bid = profile.get("bid")
            if bid and bid.isdigit() and not state:
                state.update(origin=origin)
                return f"click({json.dumps(bid)})"
            return None
        order = m[1].lower()
        query = urlencode(dict(scope="all", state="all", author_username=names[0],
                               search=keyword, sort=order + "_desc"))
        target = origin + "/dashboard/issues?" + query
        state.update(origin=origin, listing=target, order=order)
        return f"goto({json.dumps(target)})"
    if page.url == state.get("listing"):
        text = page.inner_text("body")
        if not re.search(r"(?im)^" + state["order"] + r" date\s*$", text):
            return None
        for title, path in page.evaluate(ROWS):
            if keyword.casefold() in title.casefold():
                state.update(target=origin + path, title=title)
                return f"goto({json.dumps(origin + path)})"
    if page.url == state.get("target"):
        text = page.inner_text("body")
        if state["title"] in text.splitlines():
            status = set(re.findall(r"(?im)^(open|closed)\s*$", text))
            if len(status) == 1:
                return f'answer("The issue is {status.pop().lower()}.")'
    return None
