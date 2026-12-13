import unittest
from pagepilot_browsergym.shopping_grid import product_term, exact_targets, receipt_lines, plan_grid, GRID

ORDER = "We've received 7 white Alpine Trail Pant of size 35 and 9 blue of size 36, update the inventory."


def row(name, sku, kind="Simple Product", bid="16"):
    return dict(name=name, type=kind, sku=sku, bid=bid)


ROWS = [row("Alpine Trail Pant", "P", "Configurable Product", "10"),
        row("Alpine Trail Pant-35-White", "P35"),
        row("Alpine Trail Pant-36-Blue", "P36", bid="17")]


class ShoppingGridTests(unittest.TestCase):
    def test_receipts(self):
        self.assertEqual(product_term(ORDER), "Alpine Trail Pant")
        self.assertEqual([(r["sku"], n) for r, n in exact_targets(ORDER, ROWS)],
                         [("P35", 7), ("P36", 9)])
        self.assertEqual(receipt_lines("6 blue Alpine Trail Pant with size 36 arrived, update the stock"),
                         [("Alpine Trail Pant", "36", "blue", 6)])
        for changed in [ORDER.replace("9 blue", "9 blue Other Product"), ORDER + " and 2",
                        ORDER.replace("size 36", "every size"), ORDER.replace("9 blue", "9 red")]:
            self.assertEqual(exact_targets(changed, ROWS), [])
        for rows in [ROWS[:-1], ROWS + [ROWS[1]], ROWS + [row("Other", "P35")]]:
            self.assertEqual(exact_targets(ORDER, rows), [])

    def test_name_and_type(self):
        for goal in ("Add a new size 9 to green and red Alpine Trail Pant",
                     "Add a new color rose to size S of Alpine Trail Pant",
                     "Add sizes 20 and 21 to all color variants of Alpine Trail Pant"):
            self.assertEqual(exact_targets(goal, ROWS[::-1]), [(ROWS[0], None)])
        self.assertEqual(exact_targets("Add a size to green Alpine Trail", ROWS), [])

    def test_stale_filter_and_handoff(self):
        state = dict(search="12", value="Old", rows=[])
        self.assertEqual(plan_grid(ORDER, state, 1), ('fill("12", "Alpine Trail Pant")', 3))
        state["value"] = "Alpine Trail Pant"
        self.assertEqual(plan_grid(ORDER, state, 3), ('press("12", "Enter")', 4))
        self.assertIsNone(plan_grid(ORDER, state, 4))
        state["rows"] = ROWS
        self.assertEqual(plan_grid(ORDER, state, 4), ('click("16")', 5))
        self.assertIsNone(plan_grid(ORDER, state, 5))
        self.assertIsNone(plan_grid(ORDER, dict(state, busy=True), 4))

    def test_raw_score_unchanged_when_flagged(self):
        from pagepilot_browsergym.shopping_grid import navigation_only_success
        record = dict(site="shopping_admin", intent="Update stock", success=True, cup=True,
                      actions=[dict(action='goto("http://localhost:7780/admin/catalog/product/index")')])
        self.assertTrue(navigation_only_success(record))
        self.assertTrue(record["success"] and record["cup"])
        self.assertFalse(navigation_only_success(dict(record, intent="Show products")))
        self.assertFalse(navigation_only_success(dict(record, success=False)))
        self.assertFalse(navigation_only_success(dict(record, site="suitecrm")))

    def test_dom_grid(self):
        from pathlib import Path
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("Optional browser test")
        with sync_playwright() as pw:
            if not Path(pw.chromium.executable_path).exists():
                self.skipTest("Chromium unavailable")
            browser = pw.chromium.launch()
            page = browser.new_page()
            page.set_content("""<input id="fulltext" bid="9">
              <table><thead><tr><th>SKU</th><th>Name</th><th>Type</th><th>Action</th></tr></thead>
              <tbody><tr><td>AA</td><td>Alpine Trail Pant</td><td>Configurable Product</td>
              <td><a bid="88" href="#">Edit</a></td></tr></tbody></table>""")
            state = page.evaluate(GRID)
            self.assertEqual(state["search"], "9")
            self.assertEqual(plan_grid("Add size 38 to blue Alpine Trail Pant", state, 2),
                             ('click("88")', 5))
            browser.close()
