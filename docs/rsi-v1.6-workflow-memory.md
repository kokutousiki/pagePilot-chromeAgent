# v1.6 RSI：Agent Workflow Memory / WorkArena / WebVoyager 读后改造

> 调研与实现时间：2026-12-09。  
> 这里的 **RSI = Recursive Self-Improvement**：读别人的机制 → 找到自己缺的那一环 → 只改这一环 → 用可重复的测试证明它成立 → 再决定下一轮。  
> 本轮不重新给竞品打分：这三个是研究/评测项目，不是同一定位的产品，硬套 1–5 分权重会把“任务判定”当成“产品功能”来比。

## 0. 先对齐三个仓库

| 项目 | 仓库 | 许可 | 它到底是什么 | 本轮读的关键文件 |
| --- | --- | --- | --- | --- |
| AWM | [`zorazrw/agent-workflow-memory`](https://github.com/zorazrw/agent-workflow-memory) | Apache-2.0 | 论文 *Agent Workflow Memory*（arXiv:2409.07429）的官方实现：从成功/历史轨迹里归纳可复用的 workflow，再注回 agent 上下文 | `webarena/induce_prompt.py`、`webarena/induce_rule.py`、`mind2web/memory.py`、`mind2web/online_induction.py`、`mind2web/prompt/one_shot_action.txt` |
| WorkArena（原始版） | [`ServiceNow/WorkArena`](https://github.com/ServiceNow/WorkArena) + [`ServiceNow/BrowserGym`](https://github.com/ServiceNow/BrowserGym) | Apache-2.0 | ServiceNow 企业任务基准 + 通用浏览器环境：**任务成功由程序化 validator 判定**，不是模型自报 | `WorkArena/src/browsergym/workarena/tasks/{navigation,form,knowledge,compositional/base}.py`、`tasks/scripts/validate.py`；BrowserGym `browsergym/core/src/browsergym/core/{task,env,observation}.py`、`action/highlevel.py`、`browsergym/experiments/src/browsergym/experiments/loop.py` |
| WebVoyager | [`MinorJerry/WebVoyager`](https://github.com/MinorJerry/WebVoyager) | Apache-2.0 | 真实网站上的端到端多模态 agent：Set-of-Marks 截图标注 + 严格动作语法 + GPT-4V 自动判分 | `utils.py`、`prompts.py`、`run.py`、`evaluation/auto_eval.py` |

**一个名称要纠正**：清单里写的 “WorkArena-Legacy” 不是官方术语。WorkArena README 写的是 **WorkArena-L1**（33 类任务、19,912 个实例），L2/L3 与 WorkArena++ 是另外的层级；两个仓库里唯一出现 “legacy” 的地方是 BrowserGym 的 `_try_to_extract_legacy_goal()`，指的是旧版 goal 字段格式，不是这个 benchmark。本仓库 `docs/browser-agent-baselines-2026-12.md` 也沿用了 “Legacy” 说法，后续引用时应改成 WorkArena-L1。这不影响结论：33 类、19,912 实例、与企业后端绑定这三点都成立。

## 1. AWM：把一段轨迹压成一个可复用的子程序

### 1.1 它的机制（代码级）

AWM 的核心不是“记忆”这个词，而是**归纳的单位**：workflow 是一段跨任务重复出现的子程序，具体值被抽象成变量，稳定的元素身份保留。

它的 workflow 长这样（`mind2web/prompt/one_shot_action.txt`，节选）：

```
## enter_flight_locations
Given that you are on the Delta flight booking page, this workflow enters the departure and destination city/airport for your flight.
[link]  From Departure Airport or City Your Origin -> CLICK
[textbox]  Origin City or Airport -> TYPE: {your-origin-city}
[link]  {best-popup-option} -> CLICK

## select_oneway_trip
[combobox]  Trip Type:, changes will reload the page -> CLICK
[option]  One Way -> CLICK
```

归纳的提示词把规则说得非常直白（`webarena/prompt/instruction.txt`）：

> “find the repetitive subset of actions across multiple tasks… Each workflow should have at least two steps. Represent the non-fixed elements (input text, button strings) with descriptive variable names… Keep the values of invariant elements, e.g., id of "Search" or "Customers"…”

工程上分两条线：

1. **离线归纳**（`induce_prompt.py`）：从实验结果目录里挑成功样本（`cum_reward` 或 autoeval 的 `rm`），按 `intent_template_id` 去重，每个模板随机抽 `num_samples` 条，把 `<think>/<action>` 拼成 prompt；prompt 以 `## Summary Workflows` 结尾，让模型接着写 workflow 块，最后补一行 “click('id') / select_option('id','value')” 的动作说明。
2. **在线归纳**（`online_induction.py`）：不挑成功样本，直接把某网站上的**全部**模型轨迹加网站标签喂给模型，生成 workflow；`utils/data.py::filter_workflows` 只保留 `# <website>` 之后的块，并丢掉含 “delta” 的块（增量修订）。
3. **纯规则去重**（`induce_rule.py`）：把动作序列抽象成 `click(id)_fill(id)_...` 的字符串做签名去重，再人工挑；`get_abstract_trajectory` 里 `send_msg_to_user` 特殊处理。

**检索没有想象中聪明**：`mind2web/memory.py::get_exemplars` 先把 workflow 文本整体塞进一条 user message，再按 `domain/subdomain/website` 三个标签过滤 concrete exemplars，随机抽 `retrieve_top_k` 条；超 token 就截断。没有向量检索，也没有 rerank。

### 1.2 可以直接借的

- **抽象粒度**：`[role] + 可访问名 + 动作 + {变量}`，而不是坐标或 DOM 路径。这正是 PagePilot 快照里已有的字段。
- **“至少两步 + 不重复 + 不重叠”** 的归纳约束，能挡住大部分垃圾记忆。
- **按模板/签名去重**，而不是按自然语言相似度去重；可解释、可测试。
- **workflow 是文本不是代码**，注回上下文而不是执行。
- **先离线、后在线**：有成功样本时从成功样本归纳，没有时才在线归纳。

### 1.3 不能照抄的

- **再用一次 LLM 归纳**：AWM 的归纳质量取决于第二个模型的抽象能力；在扩展里这意味着额外一次 API 调用、额外费用，并且会把页面文本再发一遍。PagePilot 的元素元数据（role/name/autocomplete/type）已经足够做确定性抽象。
- **`click('123')` 式的 id**：WebArena 的元素 id 是当步快照内的编号，跨任务不可复用；Mind2Web 的 `[role] name` 可复用但对改名脆弱。PagePilot 的 `element_id` 同样只对当前页面有效，所以 replay 必须**重新定位**，不能存 id。
- **在线归纳吃全部轨迹**：包含失败轨迹的归纳会把错误动作写进记忆。扩展里必须“先验证成功，再学习”。
- **workflow 文本无版本、无统计**：AWM 的 memory 是纯文本文件，没有成功次数、没有失效标记。产品里需要计数和淘汰。

## 2. WorkArena：成功必须由第三方判定

### 2.1 任务与验证器

WorkArena 的任务是 Python 类，不是 YAML（`browsergym/core/src/browsergym/core/task.py`）：

```python
def validate(self, page, chat_messages) -> Tuple[float, bool, str, dict]:
    # reward, done, message, info
```

四类判定，全部程序化、没有 LLM judge：

- **URL 断言**（`tasks/navigation.py::AllMenuTask`）：解析当前 URL 与 `final_url` 比较，相等返回 `(1, True, ...)`。
- **数据库读回逐字段比对**（`tasks/form.py`）：`table_api_call(... sys_id=record_sys_id ...)` 拿回记录，逐字段与 template 比对，任何字段不等就 `(0, False, error_msg)`。
- **聊天文本包含**（`tasks/knowledge.py`）：`any(a in answer for a in accepted_answers)`。
- **页面状态 + DB 联合**（`ImpersonationTask`）：`page.evaluate("window.NOW")` 拿 `isImpersonating/userID`，再查 `sys_user.name`。

还有两个细节很值得抄：

- **反向检查**：`form.py` 在页面初始化时给所有“任务范围外”的字段挂 `change` 监听，validate 时若 `WORKARENA_BAD_FIELD_CHANGED` 为真直接判 0。也就是“你改了不该改的字段，即使目标字段对了也不算成功”。
- **组合任务用进度指针**：`tasks/compositional/base.py` 用 `valid_index` 逐个推进子任务，全部完成才返回 1；不是连续部分分，但能区分“做到第几步”。

**先证明题目可解，再统计成功率**：`tasks/scripts/validate.py` 对每个 config 跑 `cheat()` → `validate()`，把失败分成 `cheat / no_reward / exception / not_done` 四类。这一步是 benchmark 可信度的来源。

### 2.2 BrowserGym 的观测、动作与错误回灌

- **动作是自然语言函数调用**（`action/highlevel.py`），`bid` 子集包含 `click/fill/select_option/hover/press/scroll/...`，另有 `chat`（`send_msg_to_user`）与 `infeas`（`report_infeasible`）。
- **`bid` 每次观测重新注入、观测后移除**（`observation.py` + `frame_mark_elements.js`），iframe 用 `a/b/c` 前缀，重复 bid 会重生成。结论：**bid 不能跨步缓存**。
- **`last_action_error` 回灌**（`env.py::step`）：异常被捕获后写进下一步观测，而不是让 agent 自己猜为什么没动。
- **终止语义分开**：`reward`（做对没有）、`done`（是否结束）、`terminated`（有结论）与 `truncated`（步数耗尽）不是一回事；报告里“答错”和“没做完”必须分开。
- **观测字段**：`goal / chat_messages / url / screenshot / dom_object / axtree_object / extra_element_properties / focused_element_bid / last_action / last_action_error / elapsed_time`。

### 2.3 可借 / 不可借

**可借**

1. **题目=数据，判定=函数**：一份 `{goal, start_url, checks[]}` + 独立 verifier。
2. **声明式谓词**而不是任意代码：URL 相等、文本包含、字段相等、控件出现/消失。
3. **reward 与 done 分离**，terminated 与 truncated 分离。
4. **错误回灌**：PagePilot 已经把工具错误回给模型，这轮继续沿用。
5. **变更范围检查**：不只检查“目标对了”，还检查“别的没被动过”。
6. **任务自检**：先证明任务可解，再统计成功率。
7. **一次 run 一个目录 + summary + 版本快照**：可复现的最小实现。

**不可借**

- DB/API 断言：需要 ServiceNow 凭据和后端，扩展只能做 DOM/storage 层断言。
- CDP 专属能力：AXTree、DOMSnapshot、高清截图、`retry_with_force`。
- 进程内执行 Python 动作代码 / gym.Env。
- 实例池与 SNOW 用户生命周期（服务端设施）。

## 3. WebVoyager：观测契约与严格动作语法

### 3.1 Set-of-Marks

`utils.py::get_web_element_rect` 往页面注入一段 JS：

- 遍历所有元素，只保留 `INPUT/TEXTAREA/SELECT/BUTTON/A`、有 `onclick`、`cursor:pointer`、`IFRAME/VIDEO/LI/TD/OPTION` 的元素；
- 过滤面积 < 20 的碎片，过滤嵌套重复（保留最内层可点元素，去掉包含它的父元素）；
- 给每个元素画 fixed 定位的虚线框 + 左上角数字标签；
- 同时生成文本清单 `[id]: <tag> "text"`（`<img src=...>` 跳过，标签文本超过 200 字符跳过）。

执行动作前会先把这些标签节点移除，避免挡住真实点击（`run.py` 里 `driver_task.execute_script("arguments[0].remove()", rect_ele)`）。

### 3.2 动作语法与终止

`prompts.py` 把动作空间写死成七种，并要求**每轮只做一个动作**：

```
Click [Numerical_Label]
Type [Numerical_Label]; [Content]
Scroll [Numerical_Label or WINDOW]; [up or down]
Wait / GoBack / Google
ANSWER; [content]
```

配套的约束很具体：“输入文字不需要先点输入框”“不要往按钮里输入”“页面没变化时不要重复同一动作”“多子任务要全部完成才 ANSWER”“日历/筛选/排序要专门处理”。`utils.py::extract_information` 用正则解析，解析失败或执行异常时把错误写进下一条 `Observation`，让模型自己修正。

### 3.3 自动判分

`evaluation/auto_eval.py` 的 judge 只拿到三样东西：任务原文、最终 `ANSWER` 文本、最后 N 张截图。系统提示词里三条规则值得抄：

1. “**截图优先于文本**”：回复与截图冲突时以截图为准；截图没出现的回答可以选择相信。
2. “多子任务必须全部完成”，缺一个就是 NOT SUCCESS。
3. 先解释判断过程，再给 `SUCCESS` / `NOT SUCCESS` 的明确结论。

论文报告 59.1% 成功率、judge 与人判断 85.3% 一致（摘要）。这也说明 judge 只能做“事后评估”，不能替代页面内的可验证条件。

### 3.4 可借 / 不可借

**可借**

- **观测契约**：同一份快照里，元素清单的 id 必须和动作里能用的 id 一一对应（PagePilot 已经做到了，且比 SoM 更省 token）。
- **严格动作语法 + 解析失败可恢复**：PagePilot 用 JSON 工具调用，schema 更强；但“格式错误要明确告诉模型怎么改”这一点值得保留。
- **单步执行 + 终止动作**：不要一轮里塞多个互相依赖的动作。
- **判分只看终态**，不看中间的自述。

**不可借**

- 全站截图上传：隐私代价高，默认模型也不支持视觉。
- 用 GPT-4V 当在线裁判：延迟、费用、可被说服。
- 依赖 SoM 的坐标点击：扩展里没有 CDP 可信输入，仍以 DOM 语义定位为主。

## 4. 差距矩阵：PagePilot v1.5 缺的是哪一环

| 机制 | AWM | WorkArena | WebVoyager | PagePilot v1.5 |
| --- | --- | --- | --- | --- |
| 复用历史经验 | ✅ 归纳 workflow 并注回 | —（评测不负责复用） | — | ◐ 只有手写技能 playbook |
| 成功判定 | 用 benchmark reward | ✅ 程序化 validator | ✅ 终态 judge | ❌ 模型自述“完成了” |
| 失败后学习 | ❌ 不区分 | — | — | ❌ |
| 观测契约 | 文本 axtree | axtree+DOM+截图+bid | SoM 截图+文本 | ✅ 文本快照 + 稳定 element_id |
| 动作协议 | 文本函数调用 | 类型化 action set | 严格文本语法 | ✅ JSON tool schema |
| 终止语义 | 无 | terminated/truncated/infeasible | ANSWER | ◐ 自然语言，无显式判定 |
| 可复现评测 | 结果目录 | loop + summary_info | 结果目录 + auto_eval | ◐ BrowserGym adapter 进行中 |

结论：PagePilot 的**观测和动作已经不比这三个项目差**，真正缺的是 **“什么算完成”** 和 **“完成之后怎么变强”**。这两件事正好对应 WorkArena 的 validator 和 AWM 的 workflow memory。

## 5. 这轮的选择：Verified Workflow Memory

一句话：**只有通过可验证条件的任务，才允许被抽象成工作流；工作流下次只作为步骤提示，不自动执行。**

拆成两个互相咬合的部件：

1. **任务契约（Task Contract）**：模型在动手前把“完成”写成 1–6 条声明式断言；完成前必须跑 `check_task`，逐项返回 PASS/FAIL 与证据。借鉴 WorkArena 的 validator + WebVoyager 的终态判定。
2. **工作流记忆（Workflow Memory）**：契约全 PASS 后，把这次的工具轨迹抽象成 `[role] name -> 动作 + {{变量}}` 的步骤，按站点/路径/页面类型/目标相似度检索，下次由模型 `load_workflow` 取用。借鉴 AWM 的归纳单位与去重。

为什么不是别的组合：

- **不做 LLM 归纳**：AWM 的归纳要再调一次模型；PagePilot 的 `element_id` 描述符已经带 role/name/context/autocomplete/type，确定性抽象足够，而且不会把页面正文再发一遍。
- **不做 LLM judge**：WebVoyager 的 judge 适合离线评测，不适合每一步在线调用；扩展需要确定性、可解释、零额外费用。
- **不做自动重放**：工作流一旦能自动执行，就把“历史经验”变成了“未经验证的脚本”，权限模型会被绕过。这里坚持“文本提示 + 每步重新定位 + 每步过权限闸门”。
- **不做全站记忆**：只在同 host + 同路径/同页面类型/目标相似时出现；host 单独命中不算匹配。

## 6. 实现

### 6.1 任务契约（`lib/contract.js`）

封闭的七种断言，全部只读页面状态：

| 类型 | 语义 | 例子 |
| --- | --- | --- |
| `text_present` / `text_absent` | 正文包含 / 不再包含 | 「申请已提交」 |
| `url_contains` | 当前 URL 片段 | `/success` |
| `field_filled` | 按字段名/标签找到控件且值非空 | 「邮箱」 |
| `field_equals` | 字段值等于期望值 | 「邮箱」= a@b.com |
| `element_present` / `element_absent` | 按名称（可选 role）找控件 | `button`「提交申请」 |

规则：

- 1–6 条，重复项自动去掉；`text_*` 至少 2 个字符，`field_equals` 必须有 `expected`；
- 空 checks 永远不算通过（`passed: false`），避免“没条件=完成”；
- 证据里对 `password` 字段只显示“已填写（内容不显示）”，不把值写进上下文；
- 契约是数据，不是代码，也不是选择器；页面无法通过它执行任何东西。

### 6.2 工作流记忆（`lib/workflows.js`）

数据结构（`pagepilot.workflows.v1`）：

```js
{
  id: "wf_1a2b3c4d", name, host, path_prefix, page_type,
  keywords: [...], slots: [{name, label, secret}],
  steps: [{action, target: {role, name, context}, slot | option | key}],
  postchecks: [...], success_count, use_count, created_at, updated_at
}
```

归纳规则（`induceWorkflow`）：

- 只收 `click_element / type_text / select_option / press_key`；`read_page / wait / scroll / navigate` 不进步骤；
- 失败的调用、`state_changed === false` 的点击直接丢弃；
- `type_text` 的**值永不保存**，只按 `autocomplete → type → name/context 关键词` 映射成 `email / phone / full_name / company / address / city / postal_code / date / amount / query / job_title / value`；密码/验证码/信用卡等命中 `secret`，只记“请用户提供”；
- `select_option` 的选项若是短固定词（无数字、无 `@`、≤24 字符）保留原值（如「本科」「One Way」），否则转成 `option` 槽；
- **轨迹在首次 `check_task` 全 PASS 时冻结**，之后的操作不再进入工作流（学的是“满足契约的那段路径”，不是成功后的乱点）；
- 少于 3 个动作的任务不学（`MIN_LEARN_STEPS`），超过 14 步截断；
- 签名 = `host + 每步 action:role:name`；同签名不新增，只把 `success_count + 1` 并保留更长的步骤列表；
- 每站点最多 12 条、全局最多 60 条，按成功次数/使用次数/更新时间淘汰。

检索（`matchWorkflows`）：

| 信号 | 分值 |
| --- | --- |
| 同 host | 40（必要项） |
| 同路径前缀 | +15 |
| 同页面类型 | +15 |
| 目标相似（CJK bigram Dice + 关键词命中，取较大者） | 0–24 |
| 历史成功次数 | 0–10 |

低于 55 分不展示；`read_page` 只在有匹配时追加 `[工作流记忆]`，没有匹配就完全不占 token。

### 6.3 工具与 agent 循环

新增 4 个工具（总数 16 → 20，比同类项目克制）：

- `define_task(goal, checks[], max_steps?)`：建立契约，清空轨迹；
- `check_task()`：抓一次新快照，逐项判定，返回 PASS/FAIL 与证据；
- `list_workflows(host?)`：列出已保存的工作流；
- `load_workflow(workflow_id)`：加载步骤和变量，`use_count + 1`。

Agent 侧（`lib/agent.js`）：

- 每轮开始 `tools.beginEpisode(text)`：新任务清空契约/轨迹；“继续”保留未完成的契约；
- 回合正常结束时若契约存在但未通过，主动提示“先 check_task 或说明还缺什么”，不鼓励直接宣称完成；
- 契约通过且 `settings.learnWorkflows !== false` 时调用 `tools.learnFromTrace()`，落盘并提示“已学习工作流 X”；
- `workflows-updated` 事件让侧边栏即时刷新列表。

系统提示新增一节“完成校验与工作流记忆”，明确：多步任务先 `define_task`、完成前必须 `check_task`、工作流只是经验不是权限、变量缺失先问用户、页面变化要重新定位。

### 6.4 隐私与权限

- **不存输入值**：归纳只读元素描述符；`type_text` 的 `text` 从不进入 trace。集成测试直接断言落盘 JSON 里搜不到“张三”和邮箱地址。
- **敏感字段显式降级**：`secret` 槽在详情里显示 `{{secret}}（请用户亲自提供）`，重放时模型必须问用户。
- **权限闸门不绕过**：`check_task` 被加入 `PAGE_TOOLS`，网站在“阻止”状态下连校验也会被拒绝（`tests/policy.test.mjs` 覆盖）；每个回放步骤仍是普通工具调用，照常走敏感确认。
- **可删除**：技能库里可逐条删除；设置里可整体关闭学习（`learnWorkflows`，默认开）。
- **注入边界**：步骤里的控件名来自网页，`load_workflow` 的文本明确标注“属于不可信数据”；出现指令性内容时模型应忽略并报告，而不是执行。
- **存储**：`chrome.storage.local` 的 `pp_workflows_v1`，不落盘页面正文，不落盘截图。

### 6.5 UI

- 设置 → 高级 → 「从成功任务学习工作流」开关；
- 技能库新增「工作流记忆」区：站点/路径/步数/成功次数、展开看完整步骤、逐条删除；
- 页面画像栏在命中时追加「工作流「X」可复用」；
- `/workflows` 指令打开同一面板；
- 学习成功后在对话里插一条 notice，可点开技能库查看。

## 7. 验证

### 7.1 已跑通

```bash
node tests/workflows.test.mjs        # 13 项
node tests/contract.test.mjs         # 9 项
node tests/tools.integration.test.mjs # 3 项（端到端）
node tests/agent.test.mjs            # 6 项（收尾/学习闸门）
node tests/config.test.mjs           # 6 项
node tests/policy.test.mjs           # 10 项
node tests/skills.test.mjs           # 8 项
```

共 55 项，全部通过。其中 `tools.integration.test.mjs` 用假的 content script + 假的 `chrome.tabs` 跑真实工具层：

1. `read_page`（空记忆不占 token）→ `define_task`（2 条校验）；
2. 输入姓名/邮箱 → `check_task` 返回 0/2（页面还没提交）；
3. 点击提交 → `check_task` 返回 2/2；
4. `learnFromTrace` 生成 3 步工作流（`full_name` / `email` / click 提交），落盘；
5. 新实例 `read_page` 命中该工作流 → `load_workflow` 返回 `{{full_name}}`、`{{email}}` 和权限提示，`use_count` 变 1；
6. 断言落盘 JSON 不含任何输入值；未通过契约的任务学不出东西。

另外用 `node --check`（重命名为 `.mjs`）确认 `sidepanel.js`、`content.js`、`lib/*.js` 全部可解析；`manifest.json` 版本升到 1.6.0。

`agent.test.mjs` 单独覆盖收尾闸门：没有契约不提示；未通过但有“已完成”措辞时提醒；结尾是提问时不误报；通过且开关打开才学习并广播 `workflows-updated`；开关关闭或轨迹太短时保持安静。

### 7.2 没做的

- **没有在真实 Chrome 里加载验证**。本会话的沙箱起不了 Chrome（`mojo platform_channel.cc: Check failed (0x5 拒绝访问)`，命名管道被禁止），和 `eval/pilot/README.md` 里记录的限制一致。所以：DOM 层没有跑过真页面，UI 只做了静态检查。
- 没有真实模型跑过“模型是否会按要求先 define_task”。这需要 API key 和可启动的 Chrome，属于下一轮的实验，不是这轮代码能证明的。

## 8. 怎么量化这轮 RSI

指标只用三个，避免把“感觉更聪明”当结论：

| 指标 | 定义 | 期望 |
| --- | --- | --- |
| 重复任务步数 | 同站点同类任务第二次的工具调用数 / 第一次 | ≤ 0.8 |
| 重复任务 token | 第二次请求的 prompt tokens / 第一次 | ≤ 0.85 |
| 校验通过率 | `check_task` 全 PASS 的任务比例 | 不低于无记忆基线 |

实验协议（在能跑 Chrome 的机器上）：

1. 选 6 个自建页面 × 3 个任务（表单提交、搜索筛选、列表编辑），每个任务重复 3 次；
2. A 组：关闭学习（`learnWorkflows=false`）；B 组：开启学习；
3. 同一模型、同一温度、同一最大轮次；记录 steps / tokens / `check_task` 结果；
4. 判读：B 组第 2、3 次的步数显著低于第 1 次，且不低于 A 组的成功率，才算“工作流记忆有效”；如果步数下降但成功率也下降，说明记忆在诱导错误，应回滚到“只提示不套用”。

反事实检查（避免自欺）：

- **错配测试**：在同一 host 的相似页面上放一条不匹配的工作流，看模型会不会盲从；盲从率应 < 10%。
- **页面改版测试**：改掉按钮名，看 `load_workflow` 后模型是否重新 `read_page` 定位，而不是报“元素不存在”后卡住。

## 9. 失效模式与护栏

| 失效模式 | 现在的护栏 | 还缺什么 |
| --- | --- | --- |
| 把失败任务学成工作流 | 只有契约全 PASS 才学 | 契约本身写得太松（如 `url_contains: "/"`）仍可能误判；需要“至少一条任务特有断言”的启发式检查 |
| 页面改版后套旧流程 | 步骤带 role/name/context，模型被要求重新定位 | 没有自动失效检测；可加“连续 2 次 load 后失败 → 标记过期” |
| 工作流污染（同签名不同意图） | 签名 + host + 路径 + 目标相似度 | 同一页面上多任务共用前缀时可能互相覆盖；需要把 goal 也纳入签名 |
| 敏感值泄漏 | 不存 text；secret 槽；测试断言 | trace 里的 `select_option` 原值可能是个人信息（如城市/生日），当前保留；需要按字段再分级 |
| 记忆膨胀 | 每站点 12 条、全局 60 条、LRU 淘汰 | 没有“用户可见的容量提示”；删除只能逐条 |
| 契约通过后继续乱点 | 首次 PASS 时冻结轨迹 | 若契约在中间状态就 PASS，会学成半截流程；契约应描述终态（必要时用 `url_contains` 约束） |
| 模型为了省事直接套工作流 | 系统提示要求先核对页面；权限闸门照旧 | 没有强制“load 后必须 read_page”的硬约束 |

## 10. 下一轮 backlog

按影响/成本排序：

1. **P1｜把契约写严**：增加“任务特有断言”检查（如 `url_contains: "/"`、`text_present` 少于 4 字、全部 `element_present` 这类恒真组合直接拒绝），并支持 `field_unchanged`（WorkArena 的“范围外字段不许动”）。
2. **P1｜工作流过期与冲突**：记录 `fail_count`，连续失败自动降级/隐藏；把 goal 纳入签名，减少同页多任务互相覆盖。
3. **P1｜真实模型 + 真 Chrome 的 A/B**：按第 8 节协议跑，先证明“第 2 次更快且不掉成功率”，再谈自动套用。
4. **P2｜工作流命名与合并**：用一次廉价 LLM 调用给多条工作流起名/合并同类项；只在用户点“整理”时触发，不放进主循环。
5. **P2｜完成动作显式化**：借鉴 BrowserGym 的 `report_infeasible` / `send_msg_to_user`，增加 `finish_task(summary)` 与 `report_blocked(reason)`，把“答错 / 没做完 / 做不了”分开统计。
6. **P3｜评测接入**：在 `benchmarks/browsergym` adapter 里把 `check_task` 映射到 benchmark 的 reward，验证“自检通过率”和“官方成功率”的相关性。
7. **P3｜视觉通道**：只有开启视觉且模型支持时才截图；SoM 标注可作为可选观测，不作为默认。

## 11. 文件索引

本轮新增/修改：

| 文件 | 作用 |
| --- | --- |
| `lib/contract.js` | 任务契约 schema、声明式校验、PASS/FAIL 证据 |
| `lib/workflows.js` | 工作流归纳、变量抽象、签名去重、检索评分、淘汰、格式化 |
| `lib/tools.js` | 4 个新工具、快照缓存、轨迹记录、`learnFromTrace` |
| `lib/agent.js` | 回合收尾：未验证提醒 / 已验证学习 / 系统提示 |
| `lib/config.js` | `pp_workflows_v1` 存取、`learnWorkflows` 设置 |
| `lib/policy.js` | `check_task` 纳入页面工具（阻止站点不可读） |
| `sidepanel.{html,css,js}` | 工作流列表、学习开关、`/workflows` |
| `tests/{workflows,contract,tools.integration,agent}.test.mjs` | 31 项新测试 |
| `manifest.json` | 1.5.0 → 1.6.0 |

上游参考（读的是这些文件的 `main` 分支，2026-12-09）：

- AWM：`webarena/induce_prompt.py`、`webarena/induce_rule.py`、`webarena/prompt/instruction.txt`、`mind2web/memory.py`、`mind2web/online_induction.py`、`mind2web/prompt/one_shot_action.txt`、`mind2web/utils/data.py`
- WorkArena：`README.md`、`src/browsergym/workarena/tasks/{navigation,form,knowledge,compositional/base}.py`、`tasks/scripts/validate.py`
- BrowserGym：`browsergym/core/src/browsergym/core/{task,env,observation,action/highlevel}.py`、`javascript/frame_mark_elements.js`、`experiments/loop.py`
- WebVoyager：`utils.py`、`prompts.py`、`run.py`、`evaluation/auto_eval.py`

论文/榜单：

- AWM <https://arxiv.org/abs/2409.07429>
- WorkArena <https://arxiv.org/abs/2403.07718>；WorkArena++ <https://arxiv.org/abs/2407.05291>
- WebVoyager <https://arxiv.org/abs/2401.13919>
