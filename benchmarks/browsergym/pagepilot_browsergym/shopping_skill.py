"""Compact ShoppingAdmin (Magento) skill for the PagePilot adapter."""

from __future__ import annotations

from typing import Any

SHOPPING_SKILL = """## ShoppingAdmin 站点技能（Magento Admin，优先按本节执行）
- 实例：Magento Admin，地址 `http://localhost:7780/admin`；已登录时不要重复登录。
- 产品列表：`/admin/catalog/product/index`；产品编辑：`/admin/catalog/product/edit/id/<id>`；
  属性：`/admin/catalog/product_attribute`；库存：`/admin/inventory` 或产品编辑页 Advanced Inventory。
- 找产品：在 Catalog → Products 的搜索框输入任务里的**完整产品名或 SKU**，点 Search，
  再点结果行的 Edit；不要连续 goto 同一个产品列表页。
- 添加 size/color：打开产品 → Configurations / Product Details → 添加 attribute option →
  关联任务要求的已有 size/color → Save；保存后重新打开确认变体存在。
- 更新库存时，先把每个颜色、尺码和数量分别匹配到唯一的简单商品 SKU，禁止使用父商品数量。
  到货量是增量，先读对应库存，不能当成目标总量。不要混用 Quantity 和 Salable Quantity。
  如果存在多个 SKU、重复结果、缺少目标行或“所有尺码”分配不明，先核对所有行和用户意图，
  不要只改第一行。遵守任务的确认要求，逐项回读核对后才可宣布完成。
- 规则：
  1. 连续两次点击/跳转没有改变页面时，停止重复，改用搜索框或列表行内 Edit；
  2. 不要用 `goto('/admin')` 或 `/admin/products/` 反复试探；
  3. 列表页能看到产品名时，优先点该行的 Edit；
  4. 修改后必须回到产品页确认字段/库存/变体，再 answer；
  5. 只读任务直接从产品页提取答案，不要为了确认重复导航。
"""


def classify_shopping_goal(goal: str) -> str:
    text = (goal or "").lower()
    if any(word in text for word in ("stock", "inventory", "received", "arrived", "quantity")):
        return "inventory"
    if "color" in text or "colour" in text:
        return "variant_color"
    if "size" in text:
        return "variant_size"
    return "product"


def format_shopping_context(
    goal: str,
    url: str,
    page_text: str = "",
    history: Any = None,
) -> str:
    kind = classify_shopping_goal(goal)
    recent = ""
    if history:
        actions = [
            str(item.get("action") or "")
            for item in list(history)[-4:]
            if isinstance(item, dict)
        ]
        recent = "\n".join(f"- {a}" for a in actions if a)
    return (
        f"{SHOPPING_SKILL}\n"
        f"当前子技能：**{kind}**\n"
        f"当前 URL：{url or '(未知)'}\n"
        + (f"最近动作：\n{recent}\n" if recent else "")
    )
