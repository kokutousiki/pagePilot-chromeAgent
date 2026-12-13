import unittest
from pagepilot_browsergym.shopping_workflow import Workflow, inventory, approved, FORM
from pagepilot_browsergym.shopping_grid import exact_targets


def row(size, color, qty="10.0000"):
    return dict(name=f"River Tee-{size}-{color}", type="Simple Product", quantity=qty,
                sku=f"RT-{size}-{color}",bid="12")


class ShoppingWorkflowTests(unittest.TestCase):
    def test_scope(self):
        rows=[row("S","Blue"), row("M","White")]
        goal="Received 7 blue River Tee of size S and 9 white of size M, update the inventory."
        amounts=lambda rs: [r["after"] for r in inventory(goal,dict(rows=rs))]
        self.assertEqual(amounts(rows[::-1]),[17,19])
        self.assertEqual(amounts(rows+[row("S","Red")]),[17,19])
        self.assertEqual(amounts([row("S","Blue","31"),rows[1]]),[38,19])
        self.assertEqual(amounts(rows+rows),[])
        self.assertEqual(amounts(rows[:1]),[])
        self.assertEqual(amounts([row("S","Blue",""),rows[1]]),[])

    def test_all_sizes(self):
        goal="Received 8 blue River Tee in every size, please update the inventory."
        grid=dict(complete=True,rows=[row("S","Blue"),row("M","Blue")])
        self.assertEqual(len(inventory(goal,grid)),2)
        self.assertFalse(inventory(goal,dict(grid,complete=False)))
        grid["rows"].append(row("XL","Red"))
        self.assertFalse(inventory(goal,grid))

    def test_consent(self):
        msgs=[dict(role="assistant",message="Save SKU?"),dict(role="user",message="please continue...")]
        self.assertTrue(approved(msgs,"Save SKU?"))
        self.assertFalse(approved(msgs,"Save other SKU?"))
        self.assertFalse(approved(msgs[:1],"Save SKU?"))
        msgs[-1]["message"]="do not proceed"
        self.assertFalse(approved(msgs,"Save SKU?"))

    def test_spacing(self):
        r=dict(name="River  Tee",type="Configurable Product",sku="RT")
        self.assertEqual(exact_targets("Add a new color blue to size S of River Tee",[r]),[(r,None)])

    def test_variants(self):
        from pagepilot_browsergym.shopping_workflow import variant_request, draft_intact
        pairs={("m","red"):"RM",("s","red"):"RS",("s","blue"):"BS"}
        wanted,_=variant_request("Add a new color option brown to the size S of River Tee",pairs)
        self.assertEqual(wanted,{("s","brown")})
        self.assertEqual(variant_request("Add a new size 28 to blue and red River Tee",pairs)[0],
                         {("28","blue"),("28","red")})
        self.assertEqual(len(variant_request("Add new size 30 and 31 to all color variants of River Tee",pairs)[0]),4)
        rows=[dict(pair=k,sku=v) for k,v in pairs.items()]+[dict(pair=("s","brown"),sku="NS")]
        self.assertTrue(draft_intact(pairs,wanted,rows))
        self.assertFalse(draft_intact(pairs,wanted,rows[1:]))
        self.assertFalse(draft_intact(pairs,wanted,rows+rows[:1]))
        rows[-1]["sku"]="RM"
        self.assertFalse(draft_intact(pairs,wanted,rows))

    def test_wizard_selects_by_label(self):
        w=Workflow()
        w.mode="options"
        w.labels=["teal"]
        f={"text":"Step 2: Attribute Values","next":"9"}
        choices=[dict(title="red",bid="8",checked=True),dict(title="teal",bid="3",checked=False)]
        v=dict(rows=[],choices=choices)
        self.assertEqual(w.variant("",f,v),'click("3")')
        choices.reverse()
        self.assertEqual(w.variant("",f,v),'click("3")')
        choices[0]["checked"]=True
        self.assertEqual(w.variant("",f,v),'click("9")')

    def test_transaction(self):
        from unittest.mock import Mock, patch
        page=Mock(url="http://demo/admin/admin/dashboard/")
        task="3 blue River Tees with size M arrived, update the stock"
        w=Workflow()
        with patch.dict("os.environ", SHOPPING_ADMIN="http://demo/admin"):
            self.assertIn("goto",w.step({},task,page))
            page.url=w.grid_url
            grid=dict(search="1",value="",rows=[],complete=True)
            page.evaluate.return_value=grid
            self.assertIn("River Tees",w.step({},task,page))
            grid["value"]="River Tees"
            self.assertIn("press",w.step({},task,page))
            self.assertEqual(w.step({},task,page),'fill("1", "River Tee")')
            grid["value"]="River Tee"
            self.assertIn("press",w.step({},task,page))
            grid["rows"]=[row("M","Blue")]
            self.assertIn("10 to 13",w.step({},task,page))
            obs={"chat_messages":[dict(role="assistant",message=w.request), dict(role="user",message="yes")]}
            self.assertEqual(w.step(obs,task,page),'click("12")')
            page.url="http://demo/admin/catalog/product/edit/id/123"
            form=dict(grid["rows"][0],busy=False,input="7",save="8")
            page.evaluate.return_value=form
            self.assertEqual(w.step(obs,task,page),'fill("7", "13")')
            form["quantity"]="13"
            self.assertEqual(w.step(obs,task,page),'click("8")')
            self.assertIn("goto",w.step(obs,task,page))
            page.url=w.grid_url
            page.evaluate.return_value=grid
            self.assertIn("Not completed",w.step(obs,task,page))
            self.assertFalse(w.verified)

    def test_deny(self):
        from unittest.mock import Mock, patch
        task="Add a new color red to size M of River Tee"
        page=Mock(url="http://demo/admin/")
        with patch.dict("os.environ", SHOPPING_ADMIN="http://demo/admin"):
            w=Workflow()
            self.assertIn("send_msg_to_user",w.step({},task,page))
            self.assertIn("Not completed",w.step({},task,page))
            self.assertFalse(page.evaluate.called)

    def test_parent_whitespace(self):
        goal="4 red Lake Pant with size 31 arrived, update the stock"
        item=dict(name="Lake Pant -31-Red",sku="LP-31-R",type="Simple Product")
        self.assertEqual(exact_targets(goal,[item]),[(item,4)])
        self.assertFalse(exact_targets(goal,[item,dict(item,name="Lake Pant-31-Red",sku="other")]))

    def test_trade_mark(self):
        item=dict(name="Lake™ Active Top",sku="LT",type="Configurable Product")
        goal="Add a new size L to blue Lake Active Top"
        self.assertEqual(exact_targets(goal,[item]),[(item,None)])
        self.assertFalse(exact_targets(goal,[item,dict(item,name="Lake Active Top",sku="LT2")]))

    def test_save_needs_same_draft(self):
        w=Workflow()
        w.mode="draft"
        w.original={("s","red"):"RS"}
        w.lines=[dict(name="Lake Tee")]
        w.wanted={("s","blue")}
        rows=[dict(pair=("s","red"),sku="RS"),dict(pair=("s","blue"),sku="BS",draft=True)]
        f={"save":"2"}
        self.assertIn("send_msg_to_user",w.variant("",f,dict(rows=rows)))
        w.mode="approved_save"
        rows[1]["sku"]="different"
        self.assertIn("Not completed",w.variant("",f,dict(rows=rows)))

    def test_escaped_display_name(self):
        from unittest.mock import Mock, patch
        page=Mock(url="http://demo/admin/catalog/product/edit/id/1/")
        goal="Add a new size XXXL to red Lake Top"
        w=Workflow()
        w.phase=4
        w.origin="http://demo"
        w.mode="edit"
        w.lines=[dict(sku="RT",name="Lake\u2122 Top")]
        form=dict(name="Lake&trade; Top",sku="RT",configure="9",busy=False,body="Current Variations 1 of 1")
        page.evaluate.side_effect=[form,dict(rows=[dict(pair=["m","red"],sku="RT-M-R")])]
        with patch.dict("os.environ",SHOPPING_ADMIN="http://demo/admin"):
            self.assertEqual(w.step({},goal,page),'click("9")')
