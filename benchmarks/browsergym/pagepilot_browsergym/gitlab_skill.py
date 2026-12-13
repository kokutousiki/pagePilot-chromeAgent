"""Compact GitLab site skill for the PagePilot benchmark adapter."""

from __future__ import annotations

import re
from typing import Any

GITLAB_SKILL = """## GitLab 站点技能（优先按本节执行）
- 实例：GitLab，已登录时不要重复登录；登录页用 `#user_login` / `#user_password`。
- 路由：项目 `/<namespace>/<project>`；Issues `.../-/issues`；新建 issue `.../-/issues/new`；
  MR `.../-/merge_requests`；成员 `.../-/project_members`；设置 `.../-/edit`；
  项目搜索 `/explore/projects?search=<name>`。
- 找项目/issue/MR：先用页面搜索框或 `/explore/projects?search=`；不要连续 goto 同一个列表页。
- 新建：进入目标页 → New/Create → 只填任务要求的标题/描述/可见性/assignee → Create/Save。
- 修改：打开记录 → Edit → 只改任务字段 → Save；保存后重新打开核对。
- 点击：优先点可见的 link/button；若 click 后页面没变化，改用 `click_text("可见文本")`
  或 `fill_label("字段名", "值")`，不要连续用同一个 bid 超过两次。
- 弹窗：出现 Confirm/Delete/Leave 弹窗时，只有任务明确要求才点确认；否则先 Cancel/Close。
- 验证：操作后回到列表/详情，确认名称、标题、可见性、assignee 或状态，再 answer。
- 只读任务：直接从页面文本或 AXTree 提取答案，不要为了“确认”重复导航。
"""


def classify_gitlab_goal(goal: str) -> str:
    text = (goal or "").lower()
    if "merge request" in text or " mr " in f" {text} ":
        return "merge_request"
    if "issue" in text:
        return "issue"
    if "project" in text and ("create" in text or "new" in text):
        return "project_create"
    if "member" in text or "assign" in text:
        return "member"
    if "commit" in text or "branch" in text:
        return "commit"
    if "setting" in text or "visibility" in text:
        return "settings"
    return "search"


def format_gitlab_context(
    goal: str,
    url: str,
    page_text: str = "",
    history: Any = None,
) -> str:
    kind = classify_gitlab_goal(goal)
    recent = ""
    if history:
        actions = [
            str(item.get("action") or "")
            for item in list(history)[-3:]
            if isinstance(item, dict)
        ]
        recent = "\n".join(f"- {a}" for a in actions if a)
    return (
        f"{GITLAB_SKILL}\n"
        f"当前子技能：**{kind}**\n"
        f"当前 URL：{url or '(未知)'}\n"
        + (f"最近动作：\n{recent}\n" if recent else "")
    )
