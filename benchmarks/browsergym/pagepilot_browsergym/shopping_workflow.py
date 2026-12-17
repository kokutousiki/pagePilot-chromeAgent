"""Consent-bound Magento UI workflows. No implicit approval or direct database access."""
import html
import json
import os
import re
from urllib.parse import urlsplit

from .shopping_grid import COLORS, GRID, STOCK, exact_targets, product_term, plan_grid


def act(name, *values):
    return name + "(" + ", ".join(json.dumps(v) for v in values) + ")"


def number(text):
    return int(text.split(".")[0]) if re.fullmatch(r"\d+(?:\.0+)?", text or "") else None


def inventory(goal, grid):
    rows = grid["rows"]
    targets = exact_targets(goal, rows)
    if not targets:
        m = re.fullmatch(rf"(?:we['’]ve )?received (\d+) ({COLORS}) (.+?) in every size, (?:please )?update the inventory\.?", goal, re.I)
        if not m or not grid.get("complete") or not int(m[1]):
            return []
        pattern = re.escape(m[3]) + r"-([^-]+)-([^-]+)"
        sizes, found = set(), set()
        for row in rows:
            match = re.fullmatch(pattern, row["name"], re.I)
            if match and row["type"] == "Simple Product":
                size = match[1].casefold()
                sizes.add(size)
                if match[2].casefold() == m[2].casefold():
                    found.add(size)
                    targets.append((row, int(m[1])))
        if not sizes or sizes != found or len(found) != len(targets):
            return []
    plan = []
    for row, delta in targets:
        qty = number(row.get("quantity"))
        sku = row["sku"].strip().casefold()
        if qty is None or not sku or sum(r["sku"].strip().casefold() == sku for r in rows) != 1:
            return []
        plan.append(dict(sku=row["sku"], name=row["name"], before=qty, after=qty+delta))
    return plan


FORM = r"""() => {
 const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
 const one=xs=>xs.length===1?xs[0]:null;
 const field=k=>one([...document.querySelectorAll('input[name="product['+k+']"]')].filter(visible));
 const qty=field('quantity_and_stock_status][qty') || field('qty');
 const modal=one([...document.querySelectorAll('.modal-slide._show,.modal-popup._show')].filter(visible));
 const buttons=[...(modal||document).querySelectorAll('button')].filter(e=>visible(e)&&!e.disabled);
 const bid=e=>e?.getAttribute('bid');
 const button=t=>bid(one(buttons.filter(e=>e.innerText.trim()===t)));
 return {name:field('name')?.value,sku:field('sku')?.value,quantity:qty?.value,
   input:qty&&!qty.disabled&&!qty.readOnly?bid(qty):null,
   save:!modal&&button('Save'),configure:!modal&&button('Edit Configurations'),
   next:modal&&button('Next'),text:modal?.innerText||'',body:document.body.innerText,
   busy:[...document.querySelectorAll('.loading-mask')].some(visible)};
}"""


def approved(messages, request):
    return (len(messages) >= 2 and messages[-2].get("role") == "assistant"
            and messages[-2].get("message") == request and messages[-1].get("role") == "user"
            and bool(re.fullmatch(r"(?:yes|approved|(?:please )?(?:continue|proceed))[.! ]*",
                                  messages[-1].get("message", "").strip(), re.I)))


class Workflow:
    def __init__(self):
        self.phase = 0
        self.mode = "find"
        self.lines = []
        self.index = 0
        self.request = ""
        self.alias = ""
        self.verified = []
        self.pending_variants = {}

    def stop(self, reason):
        self.mode = "stop"
        return act("answer", "Not completed: " + reason)

    def step(self, obs, goal, page):
        url = urlsplit(page.url)
        origin = url.scheme + "://" + url.netloc
        site = urlsplit(os.environ.get("SHOPPING_ADMIN", ""))
        if (url.scheme not in ("http", "https") or (site.scheme, site.netloc) != (url.scheme, url.netloc)
                or self.mode == "stop" or (self.phase and origin != self.origin)):
            return self.stop("unexpected navigation or incomplete workflow")
        if self.mode == "find" and not self.phase and not STOCK.search(goal):
            self.request = f"May I edit this product, create the requested variants and save the changes? {goal}"
            self.mode = "authorize"
            return act("send_msg_to_user", self.request)
        if self.mode == "authorize":
            if not approved(obs.get("chat_messages") or [], self.request):
                return self.stop("no approval for variant changes")
            self.mode = "find"
        if not self.phase:
            self.origin = origin
            self.grid_url = origin + "/admin/catalog/product/index"
            self.phase = 1
            return act("goto", self.grid_url)
        if self.mode == "consent":
            if not approved(obs.get("chat_messages") or [], self.request):
                return self.stop("no explicit approval for this plan")
            self.mode = "open"
        if self.mode == "confirm_save":
            if not approved(obs.get("chat_messages") or [], self.request):
                return self.stop("variant save was not approved")
            self.mode = "approved_save"
        if re.search(r"/catalog/product(?:/index)?/?$", url.path):
            grid = page.evaluate(GRID)
            if grid.get("busy"):
                return "noop()"
            if self.mode == "find":
                query = goal
                if STOCK.search(goal):
                    term = product_term(goal)
                    query = goal.replace(term, self.alias, 1) if self.alias else goal
                    self.lines = inventory(query, grid)
                    if (not self.lines and self.phase == 4 and not grid["rows"] and grid.get("complete")
                            and grid.get("search") and not self.alias and re.search(r"\b[a-z]{2,}[^s\s]s$", term, re.I)):
                        self.alias = term[:-1]
                        self.phase = 3
                        return act("fill", grid["search"], self.alias)
                else:
                    self.lines = [dict(name=r["name"], sku=r["sku"]) for r,_ in exact_targets(goal, grid["rows"])]
                    term = product_term(goal)
                    if (not self.lines and self.phase == 4 and not grid["rows"] and grid.get("complete")
                            and grid.get("search") and not self.alias and len(term.split()) > 1):
                        self.alias = term.split()[0]
                        self.phase = 3
                        return act("fill", grid["search"], self.alias)
                    if self.alias and not self.lines and self.phase == 3:
                        self.phase = 4
                        return act("press", grid["search"], "Enter")
                if not self.lines:
                    planned = plan_grid(query, grid, self.phase)
                    if planned and planned[1] != 5:
                        action, self.phase = planned
                        return action
                    return self.stop("missing, incomplete or ambiguous product selection")
                if not STOCK.search(goal):
                    self.mode = "open"
                    return self.step(obs, goal, page)
                detail = "; ".join(f"{r['name']} ({r['sku']}): {r['before']} to {r['after']}"
                                   for r in self.lines)
                self.request = f"May I proceed with this change and save it? {goal} ({detail})"
                self.mode = "consent"
                return act("send_msg_to_user", self.request)
            item = self.lines[self.index]
            rows = [r for r in grid["rows"] if r["sku"] == item["sku"]]
            if len(rows) != 1 or rows[0]["name"] != item["name"]:
                return self.stop("product changed or disappeared")
            row = rows[0]
            if self.mode == "verify":
                if number(row["quantity"]) != item["after"]:
                    return self.stop("saved quantity not confirmed by grid")
                self.verified.append(item.copy())
                self.index += 1
                if self.index == len(self.lines):
                    return act("answer", "Updated and verified " + ", ".join(r["sku"] for r in self.verified))
                self.mode = "open"
                return self.step(obs, goal, page)
            if self.mode != "open" or not row.get("bid"):
                return self.stop("edit action unavailable")
            self.mode = "edit"
            return act("click", row["bid"])
        if "/catalog/product/edit/" not in url.path or not self.lines:
            return self.stop("expected a product editor")
        form = page.evaluate(FORM)
        if form["busy"] or not form.get("sku"):
            return "noop()"
        item = self.lines[self.index]
        if (form["sku"] != item["sku"] or
                html.unescape(form.get("name") or "") != html.unescape(item["name"])):
            return self.stop("editor identity mismatch")
        if "before" not in item:
            return self.variant(goal, form, page.evaluate(VARIATIONS))
        if self.mode == "edit" and form.get("input") and number(form.get("quantity")) == item["before"]:
            self.mode = "save"
            return act("fill", form["input"], str(item["after"]))
        if self.mode == "save" and form.get("save") and number(form.get("quantity")) == item["after"]:
            self.mode = "verify"
            return act("click", form["save"])
        if self.mode == "verify" and number(form.get("quantity")) == item["after"]:
            # A transient Magento toast can disappear before observation. Re-read the grid.
            return act("goto", self.grid_url)
        return self.stop("quantity mismatch or save not acknowledged")

    def variant(self, goal, form, view):
        rows = {tuple(r["pair"]):r for r in view["rows"]}
        if self.mode == "edit" and form.get("configure"):
            if not re.search(r"Current Variations[\s\S]{0,140}?\bof\s+1\b", form["body"]):
                return self.stop("cannot verify all current variations")
            self.original = {pair:r["sku"] for pair,r in rows.items()}
            self.wanted, self.labels = variant_request(goal, rows)
            if not self.wanted or not rows or not all(self.original.values()) or len(rows) != len(view["rows"]):
                return self.stop("ambiguous existing variations")
            self.mode = "attributes"
            return act("click", form["configure"])
        if self.mode == "attributes" and form.get("next") and re.search(
                r"Selected Attributes:\s*(Size,\s*Color|Color,\s*Size)\s*\n", form["text"]):
            self.mode = "options"
            return act("click", form["next"])
        if self.mode == "options" and "Step 2:" in form["text"]:
            for name in self.labels:
                options = [o for o in view["choices"] if o.get("title") == name]
                if len(options) != 1:
                    return self.stop("attribute value unavailable: " + name)
                if not options[0]["checked"]:
                    if not options[0].get("bid"):
                        return self.stop("option disabled")
                    return act("click", options[0]["bid"])
            if form.get("next"):
                self.mode = "bulk"
                return act("click", form["next"])
        if self.mode == "bulk" and "Step 3:" in form["text"] and form.get("next"):
            self.mode = "summary"
            return act("click", form["next"])
        if self.mode == "summary" and "Step 4:" in form["text"] and view.get("generate"):
            self.mode = "draft"
            return act("click", view["generate"])
        if self.mode in ("draft", "approved_save", "readback"):
            if not draft_intact(self.original, self.wanted, view["rows"]):
                return self.stop("missing or changed variations")
            extras = set(rows) - set(self.original) - self.wanted
            if self.mode == "readback":
                if (extras or any(rows[k].get("draft") for k in self.wanted)
                        or {k: rows[k]["sku"] for k in self.wanted} != self.pending_variants):
                    return self.stop("variation save not verified")
                self.verified.extend(sorted(rows[k]["sku"] for k in self.wanted))
                return act("answer", "Verified new variants: " + ", ".join(self.verified))
            if extras:
                if self.mode == "approved_save":
                    return self.stop("draft changed after approval")
                row = rows[sorted(extras)[0]]
                if row.get("draft") and (row.get("remove") or row.get("select")):
                    return act("click", row.get("remove") or row["select"])
                return self.stop("unrequested variation cannot be excluded")
            if form.get("save") and all(rows[k].get("draft") for k in self.wanted):
                bindings = {pair: rows[pair]["sku"] for pair in sorted(self.wanted)}
                if self.mode == "draft":
                    self.pending_variants = bindings
                    details = ", ".join(f"{size}/{color} ({sku})"
                                        for (size, color), sku in bindings.items())
                    self.request = ("Please confirm: may I click Save to add these variants to "
                                    + self.lines[0]["name"] + ": " + details + "?")
                    self.mode = "confirm_save"
                    return act("send_msg_to_user", self.request)
                if bindings != self.pending_variants:
                    return self.stop("variant mapping changed after approval")
                self.mode = "readback"
                return act("click", form["save"])
        return self.stop("variant selection requires review")


def draft_intact(original, wanted, rows):
    mapped = {tuple(r["pair"]):r["sku"] for r in rows}
    return (bool(original and wanted) and len(rows) == len(mapped)
            and all(mapped.values()) and len(set(mapped.values())) == len(rows)
            and wanted <= set(mapped) and not wanted.intersection(original)
            and all(mapped.get(k) == v for k,v in original.items()))


def variant_request(goal, existing):
    """Return requested (size,color) pairs and missing axis labels, without inferring sizes."""
    sizes = {s.casefold() for s,c in existing}
    colors = {c.casefold() for s,c in existing}
    text = " ".join(goal.casefold().split())
    m = re.fullmatch(r"add a new color (?:option )?([a-z]+) to (?:the )?size ([\w.]+(?: and [\w.]+)*) of .+", text)
    if m:
        selected = set(m[2].split(" and "))
        if selected <= sizes and m[1] not in colors:
            return {(s,m[1]) for s in selected}, [m[1]]
        return set(), []
    m = re.fullmatch(r"add (?:a )?new sizes? ([\w.]+(?: and [\w.]+)*) to (.+)", text)
    if not m:
        return set(), []
    added = m[1].split(" and ")
    if set(added) & sizes:
        return set(), []
    if m[2].startswith("all color variants of "):
        selected = colors
    else:
        term = product_term(text)
        if not term or not m[2].endswith(" " + term):
            return set(), []
        selected = set(m[2][:-len(term)].strip().split(" and "))
    if not selected or not selected <= colors:
        return set(), []
    return {(s,c) for s in added for c in selected}, added


VARIATIONS = r"""() => {
 const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
 const bid=e=>e?.getAttribute('bid');
 const modal=document.querySelector('.modal-slide._show');
 const choices=modal?[...modal.querySelectorAll('input[type=checkbox]')].filter(visible).map(e=>({
    title:e.labels?.[0]?.innerText.trim().toLowerCase(), checked:e.checked,
    bid:!e.disabled && bid(e.labels?.[0]||e)})):[];
 const buttons=modal?[...modal.querySelectorAll('button')].filter(e=>visible(e)&&!e.disabled):[];
 const rows=[];
 for (const tr of document.querySelectorAll('tbody tr')) {
   if(!visible(tr))continue;
   const cell=[...tr.cells].find(c=>/^Size:\s*[^,]+,\s*Color:\s*[^,]+$/i.test(c.innerText.trim()));
   if (!cell)continue;
   const pair=cell.innerText.trim().split(',').map(t=>t.split(':')[1].trim().toLowerCase());
   const controls=[...tr.querySelectorAll('button,a,li,span')].filter(visible);
   const find=t=>bid(controls.find(e=>e.innerText.trim()===t));
   const sku=tr.cells[2].querySelector('input')?.value || tr.cells[2].innerText.trim();
   rows.push({pair,sku,draft:!!tr.cells[2].querySelector('input'),select:find('Select'),remove:find('Remove Product')});
 }
 return {rows,choices,generate:bid(buttons.find(e=>e.innerText.trim()==='Generate Products'))};
}"""
