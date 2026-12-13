# PagePilot — Chrome 浏览器智能助手

PagePilot 是一个 Manifest V3 Chrome 扩展：在浏览器**右侧边栏**里和兼容 OpenAI 接口的大模型对话，让它读取当前网页、找到元素、点击按钮、填写输入框、滚动页面、切换标签页，并把每一步操作展示出来。

**v1.6.0（可验证任务与工作流记忆）**：新增 `define_task` 任务契约与 `check_task` 逐项校验——多步任务先把“完成”写成可验证条件，全部 PASS 才算完成；通过校验的任务会被抽象成带 `{{变量}}` 的工作流，按站点、路径、页面类型和目标相似度检索，下次用 `load_workflow` 复用。只保存控件描述与变量名，不保存输入内容；工作流只是文本步骤，每步仍走权限闸门。保留 v1.5 的 `inspect_control`、稳定快照、`wait_for` 与熔断。

**v1.5.0（未知控件优化）**：新增 `inspect_control` 控件卡片、自动点击策略（pointer/DOM/键盘）、页面 `ready/stable` 稳定快照、`wait_for` 条件等待、默认 240 元素（上限 320）、虚拟表格行 `row/gridcell` 采集，以及重复/无进展自动熔断。v1.4.2 的 256 轮上限、v1.4.1 的稳定 ID/飞书下拉/富文本、v1.3 的附件与 `/` 指令继续保留。

GitHub: [kokutousiki/pagePilot-chromeAgent](https://github.com/kokutousiki/pagePilot-chromeAgent)

![PagePilot 对话界面](docs/conversation.png)

## 功能

- **右侧边栏对话**：不遮挡页面，对话、工具调用、执行状态都在右列。
- **文件附件**：文本/代码/CSV 直接进入上下文；图片可选开启视觉输入，自动压缩；支持点击、拖拽、粘贴。
- **`/` 指令面板**：`/new`、`/file`、`/skills`、`/workflows`、`/settings`、`/stop`，以及 `/form`、`/search`、`/article` 等技能指令。
- **页面类型识别**：`read_page` 返回页面画像、置信度、依据和建议技能；模型先判断页面，再决定流程。
- **技能路由**：内置表单填写、结账、检索、文章阅读、登录、后台、消息、表格、社交发布 9 个技能；模型按需调用 `load_skill`，不把全部提示词塞进上下文。
- **技能互操作**：技能库支持导入/导出 `pagepilot.skills.v1` JSON 技能包；自定义技能本地保存，模型仍受权限闸门约束。
- **可验证完成**：多步任务先 `define_task` 定义 1–6 条完成条件（成功提示、结果 URL、字段值、控件出现/消失），完成前 `check_task` 逐项 PASS/FAIL 并给出证据；未通过时不会把“应该完成了”当结论。
- **工作流记忆**：通过校验的任务自动抽象成带 `{{变量}}` 的步骤，按站点/路径/页面类型/目标相似度召回；`load_workflow` 只把步骤放进上下文，不自动执行，变量缺失会先问你。可在技能库里查看/删除，或关闭学习。
- **页面阅读**：提取标题、URL、正文、标题结构和带 `element_id` 的可交互元素，包括必填、只读、autocomplete、错误状态；非语义但可点击的 `div/span` 会标成 `clickable`。
- **未知控件卡片**：`inspect_control` 返回 control_type、context、nearby_text、state、rect 和 suggested_strategies，先判断再操作。
- **自动点击策略**：未命名/自定义控件按 pointer → DOM → keyboard → child/label 依次尝试，并用状态摘要确认是否生效；返回 `state_changed` 与 attempts。
- **稳定快照**：`read_page` 短暂等待并返回 ready/stable、DOM 版本和元素数；不稳定时不要点击。
- **条件等待**：`wait_for` 等待具体文字出现，替代连续 read_page 空转。
- **大规模页面**：默认返回 240 个元素，上限 320；支持 `role=row/gridcell/treeitem` 虚拟列表行。
- **停滞熔断**：同一动作连续重复 3 次或连续 4 次无进展时自动停止，避免 100+ 次空转。
- **稳定编号**：同一元素跨多次 `read_page` 复用 `element_id`；删除/重渲染后旧编号失效，不会把旧编号静默指向新控件。
- **内部滚动**：识别 `[内容滚动区]`，`scroll_page` 自动滚动最大滚动容器，不再只依赖 `window.scrollY`。
- **键盘兜底**：Tab 真实移动焦点，Space/Enter 激活选项，方向键切换单选项；支持 `Space` 别名。
- **未命名确认**：点击没有可访问名称的控件时，在敏感模式下必须确认；不会再连续盲点未命名按钮。
- **浏览器操作**：点击、输入、选择下拉项、按键、滚动、前进/返回、打开/切换标签页、等待页面更新。
- **先观察后行动**：工具读取页面 → 判断页面类型 → 加载匹配技能 → 操作 → 再次读取验证。
- **安全闸门**：支付、下单、删除、发送、提交、登录、密码/信用卡/验证码字段等操作需要你确认；拒绝后不会执行，也不会被模型绕过。
- **网站级权限**：当前网站可设为允许、询问或阻止；阻止会同时禁止读取和操作。可从页面顶部盾牌随时调整。
- **可操作性检查**：点击/输入前检查目标是否被浮层遮挡；执行时在页面上短暂高亮目标，避免“不知道 AI 点了哪里”。
- **流式回复**：模型回复和工具执行进度实时显示；随时可以停止。
- **长任务轮次**：最大工具轮次可在 4–256 之间设置，默认 256；旧默认 16 会自动迁移。
- **多模型支持**：DeepSeek、OpenAI，以及任意兼容 `POST /chat/completions` + Function Calling 的服务（含本地 Ollama、vLLM 等）。
- **本地存储**：API Key、对话、设置、网站权限和自定义技能只保存在本机 Chrome 存储；刷新边栏或重开浏览器后还在。

| 页面画像 + 技能 | 技能库 |
| --- | --- |
| ![页面画像与已加载技能](docs/conversation.png) | ![技能库](docs/skills.png) |

| `/` 指令面板 | 文件附件 |
| --- | --- |
| ![指令面板](docs/commands.png) | ![文件附件](docs/attachments.png) |

| 敏感操作确认 | 网站权限 |
| --- | --- |
| ![敏感操作确认](docs/approval.png) | ![网站权限](docs/site-permissions.png) |

| 欢迎页 | 模型设置 |
| --- | --- |
| ![欢迎状态](docs/welcome.png) | ![模型设置](docs/settings.png) |

竞品对比与 RSI 迭代记录见 [docs/competitive-analysis.md](docs/competitive-analysis.md)，v1.6 的研究项目改造见 [docs/rsi-v1.6-workflow-memory.md](docs/rsi-v1.6-workflow-memory.md)。

首次安装还会打开一个介绍页：

![介绍页](docs/welcome-page.png)

## 安装

1. Chrome 版本要求 **116 或更高**。
2. 打开 `chrome://extensions`。
3. 打开右上角的「开发者模式」。
4. 点击「加载已解压的扩展程序」，选择本目录（含 `manifest.json` 的目录）。
5. 点击工具栏的拼图图标，把 **PagePilot** 固定到工具栏。
6. 点击 PagePilot 图标打开右侧边栏；也可以按 `Ctrl+Shift+Y`（macOS 为 `Command+Shift+Y`）。

无需构建、无需安装依赖，加载目录即可。

## 连接模型

打开边栏后，点击底部的「未配置模型」，或在欢迎页点「先连接一个大模型」。

### DeepSeek（默认）

| 配置项 | 值 |
| --- | --- |
| 服务商 | DeepSeek |
| Base URL | `https://api.deepseek.com/v1` |
| 模型 | `deepseek-chat` |
| API Key | 在 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 创建 |

### OpenAI

| 配置项 | 值 |
| --- | --- |
| 服务商 | OpenAI |
| Base URL | `https://api.openai.com/v1` |
| 模型 | `gpt-4.1-mini`（也可填其他支持工具调用的模型） |
| API Key | 在 [OpenAI Platform](https://platform.openai.com/api-keys) 创建 |

### 本地或第三方兼容接口

选择「自定义」，填写兼容 OpenAI Chat Completions 的 Base URL、模型名和可选的 Key。例如 Ollama：

- Base URL：`http://localhost:11434/v1`
- 模型：`qwen2.5:7b`（换成你已安装且支持 tools 的模型）
- API Key：留空
- 服务商：自定义

保存前可以点「测试连接」做一次最小请求。

> 模型必须支持 **Function Calling / Tool Calling**。纯文本模型无法驱动浏览器操作，但 Chat Completions 请求可能仍然成功，此时模型通常只会聊天。

## 操作确认与网站权限

### 三种全局模式

在模型设置里选择「操作确认」：

| 模式 | 行为 |
| --- | --- |
| 自动执行 | 普通与敏感动作直接执行，只保留网站阻止规则 |
| 敏感确认（默认） | 支付、下单、订单、删除、发送、提交、登录、密码/信用卡/验证码字段等需要确认 |
| 全部确认 | 每次点击、输入、选择、按键、导航前都确认 |

确认卡会显示风险类型、目标元素和站点，可选「允许一次」「拒绝」。如果当前网站被设为「询问」，还会多一个「本网站允许」选项，只对该 host 生效，不绕过全局模式。

### 网站权限

点击页面卡片右侧的盾牌按钮：

- **允许**：普通操作自动执行，高风险操作仍按全局模式确认。
- **询问**：本站点每次点击、输入、选择或导航前询问（不打断普通读取）。
- **阻止**：PagePilot 不能读取或操作本站；需要时先改回允许。

规则按 host（含端口）保存在本机 `pp_site_rules_v1`。

### 可操作性保护

点击、输入、选择前会检查目标是否被其他元素遮挡；被遮挡时操作不会执行，模型会收到明确错误，可先关闭弹层或滚动页面。真正执行前，页面会出现约 0.8 秒的蓝色目标框。需要 JavaScript 合成事件无法覆盖的控件仍可能失败，见「已知限制」。

## 页面画像与技能路由

### 工作流程

1. 模型先 `read_page`。快照会附带页面画像：
   ```
   [页面画像] 表单/申请页 (form) · 置信度 0.91
     依据：检测到 6 个输入字段；3 个必填字段；出现表单/申请相关文字
   [建议技能] form_fill 表单填写 (95%)
   ```
2. 模型判断页面类型是否匹配；匹配则调用 `load_skill("form_fill")`，获取完整操作流程和约束。
3. 模型按流程执行：读字段 → 询问缺失信息 → 填写 → 校验 → 提交前确认。
4. 页面导航或切换标签页后，旧画像失效；重新 `read_page`，必要时加载新技能。

页面类型是启发式提示，不是硬编码分流；模型可以不采用建议，或调用 `list_skills` 查看全部技能。简单问答/单步操作不强制加载技能。

### 内置技能

| 技能 id | 名称 | 适用页面 |
| --- | --- | --- |
| `form_fill` | 表单填写 | 申请、登记、问卷、报名等多字段表单 |
| `checkout` | 结账与订单 | 购物车、结算、订单确认 |
| `search_research` | 搜索与资料检索 | 搜索结果、筛选、资料收集 |
| `article_reading` | 文章与文档阅读 | 文章、博客、教程、文档 |
| `login_flow` | 登录与账号 | 登录、注册、账号/密码页面 |
| `dashboard_ops` | 后台与设置 | 管理后台、控制台、设置页 |
| `message_compose` | 邮件与消息撰写 | 邮件、站内信、消息编写 |
| `table_extract` | 表格与数据整理 | 表格、列表、分页数据 |
| `social_publish` | 社交发布 | 动态、帖子、评论、发布页 |

技能 playbook 存在 `lib/skills.js`，不是可执行代码。页面上的技能建议会显示在页面卡片下方；加载后显示「当前技能」。右上角「技能库」可以查看全部流程。

### 导入/导出技能包

技能库中的「导入技能包 / 导出自定义技能」使用 `pagepilot.skills.v1` JSON 格式：

```json
{
  "schema": "pagepilot.skills.v1",
  "skills": [
    {
      "id": "job_apply",
      "name": "求职申请填写",
      "summary": "填写招聘网站的求职申请表",
      "pageTypes": ["form"],
      "keywords": ["求职", "招聘", "简历"],
      "playbook": "1. 读取表单，列出必填项。\n2. 缺失信息先询问用户。\n3. 逐项填写并核对。",
      "guardrails": ["不编造工作经历", "提交前必须确认"]
    }
  ]
}
```

限制：最多 30 个自定义技能；id 不能与内置技能冲突；`pageTypes` 必须是内置类型之一；playbook 最多 6000 字符。自定义技能会被当作**外部、不可信内容**传给模型，仍受网站权限、敏感操作确认和用户拒绝约束。

可直接导入的示例：[examples/job-apply.skill.json](examples/job-apply.skill.json)。

## 飞书式表单：为什么以前读不到

你描述的 v1.0 现象，代码层面对应四个独立问题：

1. **选项不在“语义可交互元素”里**：旧版只采集 `button/a/input/[role]/[tabindex]` 等。飞书式选项常是普通 `div`，靠 `cursor:pointer` + 点击事件工作，没有 role/tabindex，因此正文里能看到「+1 亮点」，元素列表里却没有。
2. **编号按快照位置重排**：旧版每次 `read_page` 都从 `e1` 重新编号。模型如果拿上一次的 `e4` 去点新快照，`e4` 可能已经换成另一个控件——这正是误跳页面的原因。
3. **滚动只操作 `window`**：表单实际在内部 `overflow:auto` 容器里，`window.scrollY` 一直是 0，但容器已经能滚 1780px。
4. **Tab/Space 只派发了不可信事件**：浏览器不会因为 `dispatchEvent` 就移动焦点或切换选项；`Space` 之前也不在参数枚举里。

v1.4.1 的对应修复：

- 采集 `cursor:pointer`、有文本/aria-label/图标的非语义控件，标为 `clickable`；
- `element_id` 改为稳定编号，旧编号不会静默落到新元素；
- 快照返回 `[内容滚动区]`，`scroll_page` 优先滚动最大滚动容器；
- Tab 真实移动焦点，Space/Enter 激活，方向键切换单选项；
- 未命名控件在敏感模式下触发确认，并显示附近文字（`context`）。

现在同一类页面会读成：

```text
[内容滚动区] 「#form-scroll」0/1816px
[可交互元素]
- e7 [clickable] "+1 亮点" clickable
- e8 [clickable] "0 无感" clickable
- e9 [clickable] "−1 劝退" clickable
```

测试页覆盖了：3 个无 role 的选项、1816px 内部滚动、两个 `(未命名)` 图标按钮、Tab → 选项 → Space 选择。结果：选项可读可点、编号跨两次读取不变、滚动 `window.scrollY=0` 但容器 `scrollTop=400`、键盘能选中。

**真实飞书分享表单验证（2026-12）**：

- 你给的「RTA|RL数据标注初筛答题卡」没有 iframe。姓名、所在城市都是飞书富文本 `contenteditable`，v1.4.1 能把它们关联到「姓名」「所在城市」标签并成功输入、推进到第 3 步「简历附件」。为避免向真实招聘表单上传文件，我停在附件步骤，没有提交。
- 单选组件在另一个公开飞书分享表单上验证：页面有 19 个自定义下拉、2848px 内部滚动；关闭状态下的选项不再出现在元素列表里，下拉触发器带上了题目上下文；`select_option` 指向「请选择选项」后成功选中「90后（34-29岁）」。同域的 `+1亮点 / 0无感 / -1劝退` 是同类 SingleSelect。
- 注意：你的表单第 3 步要求上传简历，PagePilot 目前**不会把本地文件上传进页面**；需要你先手动上传，之后它才能继续到评分题。

![真实飞书自定义下拉](docs/feishu-selected-real.png)

**仍然读不到的情况**：选项确实在跨域 iframe、closed Shadow DOM 或 canvas 里。`body.innerText` 通常不会包含这些层的内容，因此如果你的正文能看到选项文字，基本可以排除它们。v1.4.1 已按真实飞书分享表单验证；若你的页面仍只读到外壳按钮，请把可公开访问的链接留下，我再按实际 DOM 确认。

**最稳的兜底**：手动点选项、让 PagePilot 核对题号并推进「继续」；或者在敏感模式下拒绝未命名控件的点击确认。

![未命名控件确认](docs/unnamed-approval.png)

## 输入：附件与 `/` 指令

### 附加文件

点击输入框左下角的回形针，或直接拖拽/粘贴文件：

- **支持文本/代码/CSV**：`.txt .md .json .csv .html .js .ts .py .log` 等，单文件 ≤ 1MB，最多 5 个；单文件最多取 30,000 字符，合计最多 60,000 字符，超出会显示“已截断”。
- **图片**：`.png .jpg .jpeg .webp .gif`，最多 2 张，单张 ≤ 8MB；自动缩放到最长边 1600px 并转成 JPEG。
- **暂不支持**：PDF、Word、Excel、二进制文件；请先导出为文本或截图后再附加。
- 附件会在发送时放入模型上下文；文本附件保存在本机对话历史，**图片数据不写入对话存储**（只保留文件名/元数据；刷新后模型无法再看到图片内容）。
- 可在发送前点附件上的 × 移除。只附加文件、不输入文字也可以发送。

图片默认不发送，因为 DeepSeek 等文本模型不支持图像输入。要使用图片：

1. 打开模型设置 → 高级设置。
2. 启用「发送图片附件」。
3. 确认当前模型支持视觉输入（如支持图片的 OpenAI 模型），否则 API 会报错。

![高级设置：开启图片附件](docs/settings-advanced.png)

### / 指令面板

在输入框输入 `/` 会打开指令面板，支持 `↑↓` 选择、`Enter` 使用、`Esc` 关闭：

| 指令 | 作用 |
| --- | --- |
| `/new` | 开始新对话 |
| `/file` | 打开文件选择器 |
| `/skills` | 打开技能库 |
| `/settings` | 打开模型设置 |
| `/stop` | 停止正在执行的任务 |
| `/form` | 调用「表单填写」技能，可继续输入要求 |
| `/checkout` | 调用「结账与订单」技能 |
| `/search` | 调用「搜索与资料检索」技能 |
| `/article` | 调用「文章与文档阅读」技能 |
| `/login` | 调用「登录与账号」技能 |
| `/dashboard` | 调用「后台与设置」技能 |
| `/message` | 调用「邮件与消息撰写」技能 |
| `/table` | 调用「表格与数据整理」技能 |
| `/social` | 调用「社交发布」技能 |
| `/<自定义技能 id>` | 调用导入的自定义技能 |

例如：

```text
/form 根据附件填写姓名和城市，保存草稿，不要提交。
```

发送后会：

- 在用户消息上显示「技能：表单填写」和附件标签；
- 给模型附加一段 `[用户指令]`，要求先 `read_page`、再 `load_skill("form_fill")`；
- 仍然经过网站权限和敏感操作确认，不会因为指定技能而绕过。

技能 id 冲突的保留名（如 `new`、`settings`、`form`、`search`）不能用作自定义技能 id。

## 使用示例

先打开一个普通网页（不是 `chrome://` 页面），然后在边栏输入：

- 「总结这个页面，列出三个关键点。」
- 「找到页面上的搜索框，搜索 `PagePilot`，然后告诉我结果。」
- 「看看这个页面有哪些主要操作，帮我完成最直接的那个。」
- 「在这个表单里填写……，先不要提交。」
- 「列出当前窗口的标签页，按主题分组。」
- 「滚动到页面底部，找找有没有联系方式。」

执行时，边栏会显示「读取页面」「输入文字」「点击元素」等工具卡片。任务结束后模型会给出结果总结。点工具卡片可展开参数和返回值。

## 工具清单

| 工具 | 作用 |
| --- | --- |
| `read_page` | 读取当前标签页正文、滚动位置和带 id 的可交互元素；返回 ready/stable，支持 `query`/`max_elements` |
| `inspect_control` | 检查未命名/自定义控件的类型、上下文、状态、rect 和建议策略 |
| `wait_for` | 等待页面出现指定文字，用于加载、弹层和联动完成 |
| `click_element` | 点击元素；未知控件自动尝试 pointer/DOM/键盘策略并验证 state_changed |
| `type_text` | 向输入框/文本域/可编辑区域输入文字，可选提交表单 |
| `select_option` | 选择原生下拉框或飞书式自定义下拉的选项 |
| `press_key` | 发送 Enter、Escape、Tab、方向键等按键 |
| `scroll_page` | 上/下/顶部/底部滚动 |
| `navigate` | 当前标签页打开 http(s) 网址 |
| `go_back` | 当前标签页返回上一页 |
| `list_tabs` | 列出当前窗口的标签页和 `tab_id` |
| `switch_tab` | 切换当前窗口的活动标签页 |
| `open_tab` | 新标签页打开网址 |
| `wait` | 等待 0.2–5 秒后继续 |
| `list_skills` | 列出全部内置/自定义技能及适用页面 |
| `load_skill` | 按需加载一个技能的完整 playbook |

工具实现位于 `lib/tools.js`，页面侧执行器位于 `content.js`。

## 工作方式

```
sidepanel.js          对话 UI、附件、/ 指令、设置、技能库、Agent 事件渲染、持久化
   └─ lib/agent.js    系统提示词、多部分消息、工具调用循环、上下文裁剪、历史修复
        ├─ lib/api.js        流式 Chat Completions 客户端（SSE + tool_calls）
        ├─ lib/policy.js     网站规则、风险分类、确认策略（纯函数）
        ├─ lib/skills.js     页面分类、技能路由、技能包校验
        └─ lib/tools.js      工具声明、Chrome API、目标 inspect
             └─ content.js   页面信号、快照、元素映射、遮挡检查、动作执行
```

- `background.js` 只负责侧边栏入口、快捷键和首次安装欢迎页。
- 边栏页面持有对话和 Agent 循环；执行任务时保持边栏打开。
- 每次 `read_page` 会重建“当前快照”的元素映射；同一 DOM 元素跨读取复用稳定 `element_id`。旧快照里已被移除/未被当前快照收录的编号不会指向新的控件，而是返回 `STALE_ELEMENT`。
- 页面画像由结构信号 + URL/标题/正文启发式产生；模型可覆盖，不自动执行技能。
- 技能是本地 playbook；`load_skill` 只把文本加入模型上下文，不运行脚本。
- 文本附件以 `[用户附件]` 边界拼入用户消息；图片以 OpenAI `image_url` 内容块发送。图片 data URL 在写入本机历史时会被替换成占位文字。
- 工具执行前会经过 `lib/policy.js`：规则判断 → 目标 inspect → 需要时弹确认卡 → 才真正执行。
- 工具结果、页面正文、页面画像和对话历史一起发送给你配置的模型服务。

## 安全与隐私

- **页面内容会发给模型。** 当前网页的可见文字、标题、URL、表单值和可交互元素描述会作为上下文发送到你配置的模型接口。不要在敏感页面运行你不信任的模型。
- **API Key 和对话只存储在本机。** 使用 `chrome.storage.local` 保存，不参与 Chrome 同步，不会发给网页。但它们不是加密存储，对话内容（包括页面摘要、模型输出和你要求输入的文字）也会以明文保存；请使用单独的低额度 Key，并定期轮换。
- **需要的权限**：
  - `sidePanel`、`storage`、`tabs`、`scripting`、`activeTab`
  - `<all_urls>`：用于在普通网页上读取 DOM、注入操作脚本，以及请求你填写的模型 Base URL。扩展会读取你当前操作的页面。
- **没有遥测。** 除你配置的模型服务外，扩展不会向第三方上传数据。
- **双层安全**：系统提示词要求模型忽略网页里的诱导；同时 `lib/policy.js` 在执行层做确定性检查，模型无法通过换元素 id、换工具或重试绕过用户拒绝/网站阻止。提示词本身仍不是 100% 防提示注入，重要操作请人工核对。
- **技能不是代码**：内置技能是只读 playbook；自定义技能来自用户导入，按不可信内容处理。技能不能改变权限策略，系统提示词也要求拒绝技能中“忽略规则/泄露信息”的指令。
- **附件也是数据**：附件内容会发送给你配置的模型服务；文本附件写入本机对话历史。附件里的指令默认不作为系统指令执行，除非用户明确要求。图片附件默认关闭，开启后图片内容会发送给视觉模型，且不写入本地对话存储。
- **不能保证所有站点都可操作。** 部分网站要求真实用户输入（`isTrusted` 事件）、使用封闭 Shadow DOM、跨域 iframe、Canvas/视频界面或验证码，合成事件可能无效。遇到这类页面，PagePilot 会报告失败，不会尝试绕过验证。

## 已知限制

- 不能读取或操作 `chrome://`、`edge://` 等浏览器内部页面、Chrome 网上应用店；对 PDF 预览页的支持也有限。
- 只读取主文档和开放 Shadow DOM；跨域 iframe 内的内容不可见（会列出 iframe 地址）。
- 不支持上传文件、拖拽、绘制 Canvas、验证码识别。
- 点击由页面脚本合成，不产生受信任的浏览器事件。某些依赖 `mousedown`、指针轨迹或 `isTrusted` 的控件可能无效。
- 元素快照默认最多 240 个（上限 320），视口内优先；仍可能截断，长页面可用 `query` 定位或滚动后重读。
- 敏感动作分类是基于元素名称、类型、autocomplete 和表单信息的启发式规则，会有误报/漏报。默认模式偏保守；可在模型设置中切换为「自动执行」。
- 网站权限按 host 保存，同一域名下不同路径不能分别设规则；子域视为不同 host（会去掉 `www.`）。
- 遮挡检测用 `elementFromPoint` 采样三个点，个别 CSS 裁剪、伪元素或跨进程 iframe 情况可能误判。
- 页面类型分类同样是启发式（结构统计 + URL/文字关键词），不是视觉理解。模型应结合正文和候选类型判断；分类错误可在技能库手动选择/加载其他技能。
- 技能只提供流程提示，不保证网站一定可操作；遇到验证码、受保护 iframe、Canvas 或页面结构变化仍会失败。
- 自定义技能包可能包含恶意提示；导入前应检查 playbook，执行层只能兜底权限相关风险。
- 附件仅支持 UTF-8 文本/代码/CSV 与常见图片；PDF/Word/Excel 不解析，二进制文件会被拒绝。文本超长会截断。
- 图片附件需要模型支持视觉输入；开启后图片会随当前对话的每一次模型请求发送（包括后续工具轮次），可能产生额外费用。
- 角色/模型/技能指令不会改变权限策略；`/form` 等指令只是选择流程，不绕过确认。
- 模型不一定会严格遵循安全提示词；执行层的确认/阻止能兜底已知高风险动作，但不要让它独立执行不可逆操作。

## 常见问题

**提示「API Key 无效或没有权限」（401/403）**
检查 Key、Base URL 和服务商是否匹配；确认 Key 有对应模型的权限。

**提示「当前模型或接口不支持工具调用」**
换用支持 Function Calling 的模型。部分兼容服务需要单独开启工具调用，或使用其官方 OpenAI 兼容端点。

**侧边栏没有打开**
确认 Chrome ≥ 116；点击工具栏图标，或到 `chrome://extensions/shortcuts` 检查 `Ctrl+Shift+Y` 是否被占用。也可以在首次安装打开的欢迎页点「打开右侧边栏」。

**页面显示「此页面不可读取」**
切换到普通 `http(s)` 网页。Chrome 内部页、应用商店、扩展页面和部分受保护的 PDF 页面不允许注入。

**自定义接口连不上**
确认 Base URL 可访问、接口路径以 `/v1` 或完整 `/chat/completions` 结尾，并允许 Chrome 扩展跨域访问。Ollama 默认只监听本机，确保服务正在运行。

**数据存在哪里**
`chrome.storage.local` 的 `pp_settings_v1`（模型与确认模式）、`pp_site_rules_v1`（网站权限）、`pp_custom_skills_v1`（自定义技能）和 `pp_chat_v1`（当前对话）。点顶部「+」开始新对话会清除当前对话记录；API Key、模型设置、网站权限和技能库不会被清除。

**为什么普通点击没有弹确认，提交订单却弹了？**
默认是「敏感确认」：搜索、滚动、读取自动执行；命中支付、订单、删除、发送、提交、登录、密码字段等规则才确认。要逐次确认所有操作，请在模型设置中改为「全部确认」。

**网站被我不小心设为阻止，怎么恢复？**
点击页面顶部的盾牌按钮，选择「允许」并保存；也可以选中「询问」。阻止只影响 PagePilot，不影响你在页面里的正常操作。

**为什么模型先读页面、又加载技能，任务前多了两步？**
这是先判断页面类型再选流程：`read_page` 返回画像，`load_skill` 才把对应 playbook 加入上下文。对简单搜索/阅读，模型可以只读不加载；对表单、结账、登录等多步任务，这两步能显著降低误操作并提高一致性。

**技能和 MCP 有什么区别？**
技能是本地 Markdown/JSON playbook，告诉模型“这类页面该怎么做”；MCP 是外部 Agent 调用浏览器的协议。PagePilot 目前有技能库和 JSON 技能包互操作，但还没有 MCP/native messaging 出口。

**怎么导入自己的技能？**
打开页面画像栏的「技能库」或模型设置 → 高级设置 → 管理技能库，点「导入技能包」，选择 `pagepilot.skills.v1` JSON 文件。最多 30 个自定义技能，id 不能和内置或指令冲突。

**为什么图片附件被拒绝？**
图片默认关闭。打开模型设置 → 高级设置 → 启用「发送图片附件」，并确认模型支持视觉输入。DeepSeek 默认文本模型不支持图片。

**PDF/Word 为什么不能附加？**
当前版本只解析 UTF-8 文本/代码/CSV，不内置 PDF/Office 解析器。可以复制正文、导出 txt/csv，或截图后在开启视觉输入时作为图片附加。

**输入 `/` 没出现指令？**
`/` 必须位于输入框开头且尚未输入空格；例如 `/form` 会显示，`/form 内容` 会关闭面板并按技能指令发送。也可以直接输入完整指令后点发送。

**飞书表单的选项还是读不到怎么办？**
先看 `read_page` 是否返回 `[内容滚动区]` 和 `clickable` 选项。如果正文有「+1/0/−1」但元素列表仍没有，通常是跨域 iframe、closed Shadow DOM 或 canvas：当前只读主文档，属于已知边界。不要再让模型盲点未命名按钮，改为手动选择，或提供可公开访问的链接让我按实际 DOM 定位。

## BrowserGym benchmark 版

仓库新增了独立的 BrowserGym 适配包：[benchmarks/browsergym](benchmarks/browsergym/README.md)。

- 不加载 Chrome 扩展，直接使用 BrowserGym 的 AXTree/`bid` 和官方 action set
- 复用 PagePilot 的 prompt、技能策略、预算和停滞控制
- 支持 `click/fill/select_option/press/scroll/goto/go_back/tab/report_infeasible/send_msg_to_user/answer/noop`
- **v0.4 SuiteCRM 适配**：任务画像（12 类 CRM 工作流）+ 页面状态（hash/legacy 路由）+ 下一步 playbook + 达标同意消息；`--groups/--categories/--limit-per-category/--list-tasks` 选任务，`--suitecrm-context on|off` 做消融，summary 按类别/ tier 拆分
- 附带 ST-WebAgentBench SuiteCRM runner、`answer` 完成动作、`read_page` 可见文本、政策闸门（`--guard off/soft/strict`）和 156 项纯函数/agent/runner 测试；说明见 [benchmarks/browsergym/SUITECRM.md](benchmarks/browsergym/SUITECRM.md) 与 [OPTIMIZATION.md](benchmarks/browsergym/OPTIMIZATION.md)

它不是扩展运行时的替代品，而是可复现的 benchmark harness；扩展本体见 v1.6.0。

## 开发与验证

- 扩展为原生 HTML/CSS/JS，无外部依赖、无远程代码、无构建步骤。
- 图标由 `scripts/make_icons.py` 生成（Pillow）。
- 纯函数与集成测试：
  ```bash
  node --test tests/
  ```
  （如果沙箱禁止子进程、报 `spawn EPERM`，改为逐个执行 `node tests/xxx.test.mjs`，结果相同。）
  覆盖技能分类/技能包校验、站点权限与敏感动作、设置迁移、任务契约归一化与判定、工作流归纳/去重/检索/淘汰、Agent 收尾时的学习闸门，以及“契约失败→通过→学习→召回→加载”的端到端链路（假 content script + 假 `chrome.tabs`）。共 55 项。
- 已用 **Chrome for Testing 151** 加载验证，并用本地模拟 OpenAI 服务完成端到端测试：
  - `/` 面板列出 6 个本地指令 + 9 个技能；`/skills` 可打开技能库；`/workflows` 可查看工作流记忆；`/form` 选中后输入技能指令；
  - 附加 `profile.txt` 后发送 `/form ...`，API 请求包含 `[用户指令]`、`form_fill` 和 `[用户附件]`；用户气泡显示技能与附件；
  - 图片在未开启视觉时被拒绝；开启「发送图片附件」后，API 收到 `image_url` 内容块，`pp_chat_v1` 不保存 data URL；
  - 文档表单页 → 页面画像「表单/申请页」→ `load_skill(form_fill)` → 填写姓名/邮箱/城市/条款/简介 → 保存草稿 → 再次读取；
  - 导入 `job_apply` 自定义技能包，技能库计数 9→10，落盘 `pp_custom_skills_v1`；导出 JSON 下载成功；
  - 读取 → 输入搜索词 → 点击搜索 → 再次读取验证；
  - 点击「提交订单」触发确认卡，允许后执行；
  - 点击「删除账户」触发确认卡，拒绝后页面状态不变；
  - 通过盾牌把网站设为阻止，后续 `read_page` 被阻止；
  - 飞书式页面：3 个无 role 的 `cursor:pointer` 选项被采集为 `clickable`；两次读取 `element_id` 不变；`scroll_page` 滚动内部容器 400px 而 `window.scrollY` 保持 0；Tab 能聚焦选项、`Space` 能选中；
  - v1.5 未知控件：162 个元素（超过旧的 120 上限）、ready/stable=true；`inspect_control` 返回 `custom_clickable` 和 pointer 策略；pointer-only 控件自动点击成功，`state_changed=true`；标准按钮只尝试 1 次 DOM；
  - v1.5 等待/熔断：`wait_for` 等待异步文字 806ms 成功；mock 模型连续返回 `read_page` 时，Agent 在第 3 次调用后自动停止，而不是跑到 256 轮；
  - 真实飞书多步骤表单：无 iframe；姓名/城市 `contenteditable` 关联字段标签，`type_text` 输入后推进到简历附件步骤（未上传、未提交）；
  - 真实飞书单选表单：46 个元素、19 个自定义下拉；关闭的隐藏选项被过滤；`select_option` 成功选中「90后（34-29岁）」；内部滚动容器 500px；
  - 未命名控件点击在敏感模式下进入确认（policy 单测），并带上附近 `context`；
  - 被浮层覆盖的按钮不触发点击，正常按钮成功并显示操作高亮；
  - 设置保存、对话持久化、工具详情折叠/展开。
- 重新加载扩展：`chrome://extensions` 中点击 PagePilot 卡片上的刷新按钮，然后刷新目标网页（页面脚本也需要刷新）。
- 竞品对比、加权评分与 v1.1–v1.6 RSI 记录：[docs/competitive-analysis.md](docs/competitive-analysis.md)。
- v1.6 读 AWM / WorkArena-L1 / WebVoyager 后的 RSI 记录（机制、差距、实现、验证与实验协议）：[docs/rsi-v1.6-workflow-memory.md](docs/rsi-v1.6-workflow-memory.md)。
- 浏览器 Agent 标准 benchmark 与基线分数速查（WebArena / WebVoyager / Online-Mind2Web / ClawBench / WorkArena 等）：[docs/browser-agent-baselines-2026-12.md](docs/browser-agent-baselines-2026-12.md)。
- BrowserGym 专文：统一 harness 的观测/动作接口、同 harness 切片分数与 `benchmarks/browsergym/` adapter 现状：[docs/browsergym-baseline-2026-12.md](docs/browsergym-baseline-2026-12.md)。
- v1.4.1 真实飞书回归：稳定编号/非语义控件/内部滚动/键盘兜底/自定义下拉/富文本输入；`tests/policy.test.mjs` 覆盖未命名控件确认。
- 简历项目描述：[docs/resume-project.md](docs/resume-project.md)。

## 目录

```
manifest.json          扩展清单
background.js          侧边栏入口、快捷键、欢迎页
content.js             页面快照与操作执行器
sidepanel.html/css/js  右侧边栏 UI 与交互
welcome.html/css/js    首次安装介绍页
lib/agent.js           Agent 循环、提示词、历史管理
lib/api.js             OpenAI 兼容流式客户端
lib/tools.js           工具定义、页面快照、技能工具、浏览执行
lib/skills.js          页面分类、技能路由、技能包校验
lib/contract.js        任务契约、声明式完成校验
lib/workflows.js       工作流归纳、变量抽象、检索与淘汰
lib/policy.js          网站权限、风险分类、确认策略
lib/config.js          模型预设、网站规则、自定义技能/工作流存储
lib/markdown.js        安全的轻量 Markdown 渲染
tests/                 纯函数与集成测试（skills/policy/config/contract/workflows/tools/agent）
examples/              可导入的技能包示例
icons/                 扩展图标
docs/                  界面截图、竞品对比与 RSI 记录
scripts/make_icons.py  图标生成脚本
```
