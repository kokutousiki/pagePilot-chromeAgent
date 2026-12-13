# 浏览器 Agent 竞品对比与 PagePilot 的 RSI 迭代

> 调研时间：2026-12-08（v1.2 在 v1.1 基础上追加）；2026-12-09 追加 v1.6 的研究项目 RSI。  
> 这里的 **RSI = Recursive Self-Improvement**：观察竞品 → 量化差距 → 选择假设 → 改造自身 → 用可重复测试验证 → 再决定下一轮。  
> 评分是产品能力评审（1–5 分加权到 100），不是统一任务集上的成功率 benchmark。

## 0. 先纠正一个前提

这份清单里并非都是开源项目：

- **Claude in Chrome** 是 Anthropic 的闭源商业产品，目前面向付费计划，已从研究预览走向 GA。
- **官方 Kimi 浏览器扩展**没有公开的源码仓库和许可证，是闭源产品；社区有 clean-room 的 `agent-webbridge` 替代实现，但那是另一个项目。
- **Nanobrowser、AIPex、Page Agent、Browser MCP、chrome-use** 是开源项目。
- **GreaseClaw** 的 GitHub 仓库公开了代码，但调研时仓库没有 LICENSE 文件，因此严格来说只能算 source-available，不能直接称为 OSI 开源。
- **Page Agent** 是页面内 JS 库；**Page Agent Ext** 是基于它的扩展封装，两者要分开看。
- **Browser MCP** 同名项目不止一个，本文按 `jackwener/BrowserMCP`（本地扩展 + MCP host）比较。

## 1. 一句话定位

| 项目 | 形态 | 开源/许可 | 核心定位 |
| --- | --- | --- | --- |
| Claude in Chrome | 官方扩展 + Claude 账号 | 闭源，付费 | 强模型 + 截图理解 + 多层权限/安全分类器 |
| Kimi 浏览器扩展 | 官方扩展 + 本地桥 + Kimi 账号 | 闭源 | 本地执行、把网页流程录成 Skill，供 Kimi Work/Code 复用 |
| Nanobrowser | 侧边栏扩展 | Apache-2.0 | 本地优先、多角色 Agent 的通用浏览器自动化 |
| AIPex | 扩展 + MCP bridge + browser-cli | MIT | 让外部 Agent/CLI 复用已登录浏览器，同时有站内 Agent |
| Page Agent / Ext | 页面内 JS 库 + 可选扩展 | MIT | 一行脚本给网页装一个文本 GUI Agent，可跨标签页扩展 |
| GreaseClaw | 侧边栏扩展 + 云执行 | 仓库无 LICENSE | “大而全”：Agent + 用户脚本管理 + 定时任务 + MCP 应用 |
| Browser MCP | MCP host + 扩展 | Apache-2.0 | MCP 原生、持久 JS REPL/站点适配器的浏览器服务 |
| chrome-use | Rust CLI + 原生消息扩展 + MCP/侧栏 | Apache-2.0 | 给任意 Agent 驱动真实已登录 Chrome 的生产级工具 |

## 2. 各自的优点与不足

### Claude in Chrome

**优点**

- 目前产品化最完整的安全分层：Manually approve / Automatically approve / Skip 三种模式，站点级允许与撤销、组织 allowlist/blocklist。
- 计划先审批、敏感动作再确认；支付、开户、绕过验证码等动作直接禁止。
- 官方明确做了内容分类器、动作分类器和红队测试，安全工程投入高于大多数开源项目。
- 截图 + 视觉理解 + 跨标签页，适合视觉型页面和“看着网页操作”的任务。
- 与 Claude 账号、Cowork、Claude Code 打通，普通用户几乎零配置。

**不足**

- 闭源、付费、绑定 Claude 模型，不能 BYOK 或接本地模型；外部 Agent 无法直接复用。
- 需要把标签页截图发给云端；官方也承认屏幕上的敏感内容可能进入上下文。
- 动作被大量禁用（交易、注册、敏感数据等），通用自动化边界较窄。
- 组织策略与审计依赖 Anthropic 产品体系，个人/本地可控性有限。

### Kimi 浏览器扩展

**优点**

- 本地优先：本地桥 + CDP 执行，复用登录态；侧边栏可以直接对话。
- 任务涉及多页时自动组织标签组，支持 `@` 选页和选中文本作为上下文。
- 录屏式“Record actions as a skill”、把对话存成 Skill、把网页转成 CLI/Skill，复用性强。
- 与 Kimi Work、Kimi Code 打通，不只是独立聊天工具。
- 无需自己配置模型 Key，开箱体验接近消费级产品。

**不足**

- 官方扩展闭源，模型与账号锁定在 Kimi 生态；不能自由切模型。
- 需要本地守护进程和 Kimi 登录，安装/连接链路比纯扩展重。
- 本地桥暴露高权限执行能力；社区安全分析提示其 Skill/JS 执行面存在提示注入与命令执行风险。
- 权限/审批模型的公开文档不如 Claude 细，难以做企业级审计。

### Nanobrowser

**优点**

- 开源侧边栏 Agent 里功能最完整：Planner / Navigator / Validator 多角色，且可为不同角色选不同模型。
- Ask / Auto 双模式 + 站点级 Allow / Ask / Block，覆盖了大多数个人使用场景。
- 浏览器控制层不是简单 JS 点击：通过 `chrome.debugger` + Puppeteer 做真实输入，并检查元素可见、未移动、未禁用、未被遮挡。
- 附件、截图、语音、记忆、快捷键、长任务摘要、聊天历史、导出、多任务标签组都有。
- 模型选择广，云端和 Ollama/LM Studio 本地模型都能用。

**不足**

- 没有 MCP/CLI 出口，外部 Agent 不能把它当浏览器工具使用。
- 需要 `debugger` 权限，Chrome 会显示调试提示条；权限面偏大。
- 多角色 Agent 增加 token 成本、延迟和调试复杂度；对简单任务可能过重。
- 浏览器内闭环，跨应用（邮件、桌面、本地文件）能力有限。

### AIPex

**优点**

- 同时提供站内 Agent、MCP bridge 和 `browser-cli`，一个本地 runtime 服务三种入口。
- DOM 快照优先、视觉兜底；支持 glob/grep 搜索结构化快照，用稳定 UID 操作，token 效率高。
- 无需迁移浏览器，复用 cookie、标签页、扩展和登录态。
- MIT 许可，支持 Skills、文件系统和脚本执行，扩展性强。
- 隐私优先、BYOK。

**不足**

- 需要额外安装/运行 MCP bridge、配置本地 WebSocket（默认 9223），对非开发者不友好。
- 本地端口 + 脚本执行 + 浏览器会话权限叠加，安全边界需要用户自己守。
- 站内聊天体验和普通用户引导弱于 Nanobrowser；社区规模也更小。
- 依赖 debugger/CDP，仍有权限提示与兼容性问题。

### Page Agent / Page Agent Ext

**优点**

- 将 Agent 直接嵌进网页，不需要扩展、Python 或独立浏览器；集成成本最低。
- 文本 DOM 操作，不需要多模态模型，BYO LLM，MIT，GitHub 社区非常大。
- 适合 SaaS 内嵌 Copilot、表单填充、无障碍和内部系统增强。
- 官方扩展补足了跨标签页，另有 MCP Beta，可从外部 Agent 调用。

**不足**

- 页面内运行意味着能力边界受单页限制；无法天然访问浏览器 chrome、跨站 iframe、下载等特权能力。
- 没有截图/视觉回路，对 Canvas、图片按钮、复杂视觉页面弱。
- 页面与 Agent 共处同一信任域，提示注入和页面脚本干扰的风险更高。
- 扩展封装相对新，权限、审计、任务恢复不如专门的浏览器 Agent 成熟。

### GreaseClaw

**优点**

- 功能面最“大”：53+ 浏览器工具、40+ MCP 应用连接、11+ 模型供应商。
- 侧边栏聊天 + 用户脚本管理 + AI 写用户脚本 + 定时任务 + 云端执行，组合非常独特。
- 支持按 origin 请求权限，用户脚本可复用 Violentmonkey/Greasy Fork 生态。
- 本地与云端任务可切换，BYOK，多供应商。

**不足**

- 调研时 GitHub 只有 1 个 star、没有 LICENSE，Chrome 商店版本 0.0.108；生态和可信度尚未建立。
- 功能面极广意味着攻击面极大：用户脚本执行、云浏览器、40+ 应用连接、文件/网络能力叠加。
- 云端任务与部分功能依赖 FreeAPIs 账号，不是完全本地。
- 缺少公开的权限/审批模型与系统化评测；更适合尝鲜而非敏感工作流。

### Browser MCP

**优点**

- MCP 原生：Claude Code、Codex、Cursor、Claude Desktop 等可以直接把它当浏览器工具。
- 持久 JavaScript REPL + Chrome 原生 API + CDP + Playwright locator，几乎所有浏览器操作都能编程完成。
- 站点适配器把验证过的工作流封装成可复用工具，适合重复业务。
- 会话自有标签组、借用标签不被误关、支持断线恢复。

**不足**

- 面向开发者：需要 Node 22、native messaging、MCP 客户端配置，没有面向普通用户的聊天 UI。
- 需要 `debugger`、`cookies`、全站访问权限；脚本执行能力本身就是高风险面。
- 缺少内置审批/敏感站点策略，安全主要依赖外部 Agent 与用户自律。
- 社区规模小（约 184 stars），行为与文档迭代快，长期稳定性待观察。

### chrome-use

**优点**

- 本项目里工程完成度最高：Rust CLI + 原生消息 + 扩展，真实已登录 Chrome、无调试端口、多 Agent 会话隔离、彩色标签组。
- 操作层非常硬：可信输入、遮挡检测、稳定 ref、失败不重放、跨域 iframe、截图、网络拦截、下载、登录、录制回放。
- 安全设计强：敏感站点默认确认、站点允许/阻止、提示注入内容边界、隐藏文本过滤、动作结果验证。
- 可被任意 Agent 通过 CLI/MCP 使用，不绑定单一模型或 App；反检测与 humanize 也有实测数据。
- 文档、错误码、恢复语义和测试投入远超同类。

**不足**

- 安装与使用门槛最高：CLI、native host、扩展、Agent skill 多层配置；不是“点开就能聊”的产品。
- 权限与能力面极大，普通用户难以判断风险；调试提示条（即使可静默）仍可能困扰。
- 代码与功能体量巨大，维护和二次开发成本高。
- 主要面向技术用户；消费者 UX 不是它的强项。

## 3. 能力矩阵

图例：✅ 完整支持；◐ 部分/需额外配置；— 不主打或没有。

| 能力 | PagePilot 1.2 | Claude | Kimi | Nanobrowser | AIPex | PageAgent | GreaseClaw | BrowserMCP | chrome-use |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 侧边栏聊天 | ✅ | ✅ | ✅ | ✅ | ✅ | — | ✅ | — | ✅ |
| BYOK/自定义模型 | ✅ | — | — | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ |
| 截图/视觉理解 | — | ✅ | ◐ | ✅ | — | — | ✅ | ◐ | ✅ |
| 真实可信输入 | — | ✅ | ✅ | ✅ | ◐ | — | ◐ | ✅ | ✅ |
| 遮挡/可操作性检查 | ✅ | ◐ | ◐ | ✅ | ◐ | — | ◐ | ◐ | ✅ |
| 跨域 iframe | — | ◐ | ◐ | ◐ | ◐ | — | ◐ | ✅ | ✅ |
| 站点级权限 | ✅ | ✅ | ◐ | ✅ | — | — | ◐ | — | ✅ |
| 操作确认模式 | ✅ | ✅ | ◐ | ✅ | — | — | — | — | ✅ |
| 页面类型→技能路由 | ✅ | ◐ | ◐ | ◐ | ◐ | — | ◐ | — | — |
| Skills/录制 | ◐ | — | ✅ | — | ✅ | — | ◐ | ◐ | ✅ |
| 提示注入防御 | ◐ | ✅ | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ✅ |
| MCP/外部 Agent | — | — | ◐ | — | ✅ | ✅ | ◐ | ✅ | ✅ |
| 多任务/会话隔离 | — | ◐ | ◐ | ✅ | ◐ | — | ✅ | ✅ | ✅ |
| 定时任务 | — | — | — | — | — | — | ✅ | — | ✅ |
| 完全本地可运行 | ✅ | — | ◐ | ✅ | ✅ | ✅ | ◐ | ✅ | ✅ |
| 正式开源许可 | ✅ MIT | — | — | ✅ Apache-2.0 | ✅ MIT | ✅ MIT | —（无 LICENSE） | ✅ Apache-2.0 | ✅ Apache-2.0 |

## 4. RSI 评分

权重：安全与权限 25%、操作可靠性 20%、互操作/扩展 15%、任务体验 15%、隐私/本地 10%、成熟度/生态 15%。每项 1–5 分，加权后换算为 100 分。

| 项目 | 安全 | 操作 | 互操作 | 体验 | 隐私 | 成熟度 | 加权分 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chrome-use | 4.7 | 4.9 | 4.8 | 4.0 | 4.8 | 3.0 | **88** |
| Claude in Chrome | 4.8 | 4.8 | 1.8 | 4.5 | 2.0 | 4.9 | **81** |
| Nanobrowser | 4.0 | 4.3 | 2.0 | 4.8 | 4.3 | 4.3 | **79** |
| Kimi 浏览器扩展 | 3.4 | 4.2 | 3.2 | 4.2 | 4.2 | 3.8 | **76** |
| AIPex | 3.2 | 4.2 | 4.7 | 3.3 | 4.2 | 3.2 | **75** |
| GreaseClaw | 2.8 | 4.8 | 4.8 | 4.0 | 3.8 | 1.2 | **71** |
| Page Agent / Ext | 2.4 | 3.2 | 4.2 | 3.0 | 3.5 | 4.8 | **68** |
| Browser MCP | 2.2 | 4.8 | 4.9 | 2.2 | 3.2 | 2.2 | **65** |
| **PagePilot v1.0** | 2.2 | 3.2 | 1.8 | 3.5 | 4.2 | 1.0 | **51** |
| **PagePilot v1.1** | 3.7 | 3.7 | 1.8 | 3.7 | 4.2 | 1.0 | **61** |
| **PagePilot v1.2** | 3.7 | 4.0 | 2.3 | 4.1 | 4.2 | 1.5 | **67** |

**怎么读这个分数**

- Claude 的安全与体验分最高，但互操作和隐私拖累总分；它不是“可嵌入任意技术栈的浏览器工具”。
- chrome-use 最强在工程与权限，但它是开发者工具，成熟度按消费者产品扣分，安装门槛高。
- Nanobrowser 在开源侧栏 Agent 中综合最均衡；它的短板是没有 MCP/CLI。
- GreaseClaw 功能面惊人，但 1 star、无许可证、云端依赖导致成熟度和可信度得分很低；高分项不能抵消治理风险。
- PagePilot v1.1 通过安全 RSI 从约 51 提升到 61；v1.2 通过页面画像/技能路由和技能包互操作提升到 67。操作、体验、互操作、成熟度四项均有提升，但互操作仍缺 MCP/CLI 出口，成熟度仍受单人项目和真实站点覆盖限制。

这些分数不是“谁更强”的定论，而是**在当前产品定位下的加权决策工具**。如果权重改成“外部 Agent 互操作 40%”，排名会完全不同。

## 5. v1.1 的 RSI 改造

### 观察到的三个最高杠杆差距

1. **权限与确认**：Claude、Nanobrowser、chrome-use 都把“模型提议”与“实际执行”分开；PagePilot v1.0 只有提示词约束。
2. **真实可操作性**：Nanobrowser/chrome-use 会在点击前检查遮挡、可见、禁用；PagePilot 的 `element.click()` 可能在浮层下误点或静默失败。
3. **过程可见性**：Claude 有计划和审批，chrome-use 有操作位置指示；PagePilot 只有工具卡片结果，用户看不到“现在点的是哪个元素”。

### 已实现

- **网站级权限**：允许 / 询问 / 阻止，按 host（含端口）存储；阻止同时禁止读取和操作；页面顶部盾牌按钮可随时调整。
- **三种确认模式**：自动执行 / 敏感确认（默认）/ 全部确认。
- **确定性敏感动作分类**：支付、下单、删除、发送、提交、登录、密码/信用卡/验证码字段等；不依赖模型“自觉”。
- **审批卡**：显示风险原因、目标、站点；允许一次 / 本网站允许（仅站点询问时）/ 拒绝；拒绝后同一轮后续工具直接跳过。
- **阻断语义**：权限检查失败、站点阻止、用户拒绝都会回传明确结果给模型，系统提示词禁止绕过。
- **遮挡检测**：点击、输入、选择前用 `elementFromPoint` 检查目标是否被其他元素覆盖；被覆盖时拒绝执行并报告遮挡者。
- **操作位置提示**：执行前在目标上显示一个约 0.8 秒的蓝色高亮框，使用 closed shadow root，不参与页面事件。
- **可检查目标**：新增只读 `inspect` 内容脚本命令，确认策略前先读取目标 role/name/type/autocomplete/form，而不是凭元素 id 猜。
- **可见性修复**：工具详情默认折叠、确认按钮不嵌套在 tool toggle 内、等待状态有独立视觉。

### 验证

在 Chrome for Testing 151 + 本地模拟 OpenAI 服务上完成：

- 搜索 → 点击搜索 → 读取验证：普通动作不打扰。
- 点击「提交订单」：出现确认卡，允许后执行，页面显示订单成功。
- 点击「删除账户」：拒绝后页面状态不变，工具卡标记 denied。
- 把网站设为阻止：盾牌变红，随后 `read_page` 被拒绝，模型收到 blocked 结果。
- 遮挡测试：正常按钮可点，被覆盖按钮返回“目标被 div 遮挡”，页面未触发点击。
- 操作指示器：页面 MutationObserver 捕获到插入的高亮节点。

### 刻意没有照抄

- **没有引入 `chrome.debugger`/`cookies`**：能提升真实输入、iframe、网络能力，但会显著扩大权限面并出现调试提示；当前定位仍是轻量侧栏助手。
- **没有做全站截图上传**：隐私代价高，且 DeepSeek 等默认模型不支持视觉。
- **没有做本地 MCP host/native messaging**：工程与安装成本高；先把安全契约做好。
- **没有堆 53 个工具**：工具过多会放大攻击面和模型选择错误。v1.1 的 12 个浏览器工具 + v1.2 的 2 个技能工具仍保持可解释的规模。

## 6. v1.2 RSI：页面画像与技能路由

这一轮只聚焦四个维度：**操作、互操作、体验、成熟度**；安全不降级，隐私不变。

### 设计选择

不是让模型“猜一个页面类型再随便调技能”，而是把流程拆成三级：

1. **结构信号**：content script 采集表单/字段/必填/密码/表格/搜索框/按钮/链接等计数，不依赖截图。
2. **启发式画像**：`lib/skills.js` 结合 URL、标题、正文和结构信号给候选页面类型 + 置信度 + 依据；模型仍可覆盖。
3. **渐进式技能加载**：`read_page` 只返回前三个技能 id/名称/分数；模型判断匹配后调用 `load_skill`，才把完整 playbook 放入上下文。避免把 9 个技能全文塞进每次请求。

为什么不让页面分类器自动执行技能？页面类型只是线索，最终任务目标、用户数据、当前权限只有模型和用户知道；自动套模板会在非典型页面产生误操作。技能的权限检查仍在执行层。

### 新增能力

- **9 个内置技能**：表单填写、结账、检索、文章阅读、登录、后台、消息、表格、社交发布。
- **页面画像栏**：显示类型、置信度、建议技能；加载后显示“当前技能”，可一键打开技能库。
- **`list_skills` / `load_skill` 工具**：模型可以按需加载或换技能。
- **技能库 UI**：查看每个技能的完整 playbook、约束、适用页面；内置/自定义标识。
- **技能包互操作**：`pagepilot.skills.v1` JSON 导入/导出，最多 30 个自定义技能；id 冲突、类型、长度都有校验。
- **表单操作性增强**：快照增加 `required`/`readonly`/`invalid`/`autocomplete`；表单填写技能明确“先问缺失、不编造、提交前确认”。
- **模型提示词**：强制“先读画像，再选技能”；页面导航后重新判断；技能不得绕过权限。
- **安全边界**：自定义技能按外部不可信内容处理，playbook 只是文本，不是可执行脚本。

### 验证

- 文档表单页：页面画像为“表单/申请页（91%）”→ 模型 `load_skill(form_fill)` → 填写姓名/邮箱/城市/选择/勾选/简介 → 保存草稿 → 读取验证；页面值全部正确。
- 技能库：内置 9 个，导入 `job_apply` 后 10 个，落盘 `pp_custom_skills_v1`；导出 JSON 实际下载成功。
- 纯函数测试：17 项，覆盖表单/登录/文章分类、无 signals fallback、技能包校验/冲突/示例包、站点权限、敏感动作、ask/block。
- v1.2 上重新回归了敏感确认：允许后订单执行、拒绝后删除未执行；网站阻止与遮挡检测代码未改动，沿用 v1.1 的浏览器测试结果。

### 评分变化

| 维度 | v1.1 | v1.2 | 原因 |
| --- | ---: | ---: | --- |
| 操作 | 3.7 | 4.0 | 表单字段元数据、技能流程、先问后填 |
| 互操作 | 1.8 | 2.3 | 技能 JSON 包导入/导出、`list/load_skill` 协议；仍无 MCP/CLI |
| 体验 | 3.7 | 4.1 | 页面画像、建议技能、当前技能、技能库 |
| 成熟度 | 1.0 | 1.5 | schema/校验/单元测试/导入导出；项目和站点覆盖仍小 |

安全 3.7、隐私 4.2 保持不变；总分 **61 → 67**。

### v1.3 输入增强（功能增量，不重新评分）

- **附件**：文本/代码/CSV ≤ 1MB/个、最多 5 个、合计 60k 字符；图片可选启用视觉通道、最多 2 张、自动压缩；图片 data URL 不写入本地对话历史。
- **`/` 指令**：本地命令 + 技能别名（`/form`、`/search` 等）；技能指令生成模型侧 `[用户指令]`，但不绕过权限闸门。
- **测试**：浏览器端覆盖 14 项菜单（5 个本地指令 + 9 个技能）、`/skills`、`/form`、文本附件、图片开关、图片内容块与存储脱敏。
- 这轮不重新跑竞品评分：主要提升输入效率与体验，互操作最大缺口仍是 MCP/CLI。

### v1.4 表单鲁棒性（针对实测缺陷）

- **稳定编号**：`element_id` 不再按快照位置重排；同一 DOM 元素跨读取复用，旧编号不会误指新控件。
- **非语义控件**：采集 `cursor:pointer` 的选项卡/自定义控件，标 `clickable`；解决“正文有 +1/0/−1、元素列表没有”的飞书式表单漏采。
- **内部滚动**：识别并滚动 `[内容滚动区]`，不再只依赖 `window.scrollY`。
- **键盘**：Tab 真实移动焦点，Space/Enter 激活，方向键切换单选项。
- **未命名确认**：敏感模式下未命名控件点击必须确认，并显示附近 `context`。
- **仍不支持**：跨域 iframe、closed Shadow DOM、canvas 内部控件。若正文与元素仍不匹配，应停止盲点并转人工。
- **v1.4.1 真实页面修正**：飞书富文本 `contenteditable` 需要用编辑管线写入并等待表单 debounce；飞书自定义下拉需要指向触发器、过滤关闭状态的隐藏选项，由 `select_option` 打开并选择。真实多步骤表单验证到简历附件步骤，真实单选表单验证选中「90后」。
- 这轮不重新评分：修复的是可操作性/成熟度缺陷，不是新增竞品能力。

### v1.5 未知控件与长任务（工程优化）

- **控件卡片**：`inspect_control` 返回 `control_type/context/nearby_text/state/rect/suggested_strategies`，不再让模型只看 `(未命名)`。
- **自动策略**：未命名控件按 pointer → DOM → keyboard → child/label 尝试，并用状态摘要判断 `state_changed`。
- **页面稳定**：`read_page` 返回 `ready/stable`，空页面短暂等待；新增 `wait_for` 条件等待。
- **大页面**：默认 240 元素（上限 320），增加 `role=row/gridcell/treeitem`。
- **防空转**：同一调用重复 3 次或连续 4 次无进展自动熔断，而不是跑满 256 轮。
- 仍未覆盖：closed shadow DOM、跨域 iframe、canvas 内部坐标；下一步是 CDP trusted click/AX tree。

### v1.6 可验证任务与工作流记忆（研究项目 RSI）

这一轮换了一类对象：不是竞品产品，而是三个开源研究/评测项目——AWM、WorkArena-L1（清单里写作 WorkArena-Legacy）、WebVoyager。它们不提供可直接对比的产品功能，提供的是**机制**。完整代码级阅读、差距矩阵和实验协议见 [rsi-v1.6-workflow-memory.md](rsi-v1.6-workflow-memory.md)，这里只记结论：

- **AWM** 给的是归纳单位：`[role] name -> 动作 + {变量}`，至少两步、按模板/签名去重、workflow 是文本不是代码。
- **WorkArena-L1** 给的是判定方式：`validate() -> (reward, done, message, info)`，URL 断言、字段读回比对、范围外字段变更检查，全部程序化，没有 LLM judge。
- **WebVoyager** 给的是观测与终止：元素编号与动作语法严格对应、单步执行、`ANSWER` 只在全部子任务完成后出现、judge 只看终态且“截图优先于文本”。
- **PagePilot 的缺口**：观测/动作已不弱，缺的是“什么算完成”和“完成后如何变强”。所以 v1.6 只做两件事：`define_task` / `check_task` 的任务契约，以及通过校验才触发的确定性工作流归纳（`lib/workflows.js`，不存输入值、不自动执行、不绕过权限）。
- **没有照抄**：LLM 归纳、LLM judge、SoM 截图上传、DB 断言、benchmark 的实例池。
- **验证边界**：48 项 Node 测试（含端到端工具层集成测试）通过；本会话沙箱起不了 Chrome，真实页面与模型行为未验证，实验协议留给下一轮。

## 7. 下一轮 RSI backlog

按影响/成本排序：

1. **计划与验证（P1）**：增加 `update_plan` 工具和可持久化 checklist；模型在长任务前建立计划，并在每步后更新。参考 Claude 计划审批、Nanobrowser Planner/Validator。
2. **Skill 录制与重放（P1 → v1.6 已部分落地）**：v1.2 已有技能 playbook 库和导入导出，但还没有“做一遍录制”的路径；参考 Kimi 录制 Skill、chrome-use teach。v1.6 已实现“通过校验的任务 → 参数化工作流 → 按站点召回 → 手动加载”，仍缺真实模型上的效果验证与自动过期。
3. **只读页面边界与隐藏文本过滤（P1）**：给 `read_page` 加随机 nonce 边界，过滤离屏/透明/同背景色文字，降低间接提示注入。参考 chrome-use。
4. **截图/视觉通道（P2）**：仅对支持视觉的模型开放；截图不落盘、默认不上传，UI 显示“将发送截图”。当前页面分类是结构启发式，视觉可补充 Canvas/图片型页面。
5. **MCP/CLI 出口（P2）**：不做本地 daemon 的前提下，可先做“导出任务为 JSON 步骤”或只读事件流；真正 MCP 需要 native messaging，成本高。这是互操作最大的剩余缺口。
6. **多窗口/多会话隔离（P2）**：参考 chrome-use 的 session tab group，避免不同任务在同一个活动标签页上互相干扰。
7. **跨域 iframe（P3）**：需要 CDP/debugger；与轻量定位冲突，暂不做。
8. **多 Agent 规划器/验证器（P3）**：Nanobrowser 的路线，但 token 成本高；先用单 Agent + 显式 checklist 验证收益。

**下一轮验收指标**

- 敏感动作 100% 先过策略检查，拒绝后 0 次执行。
- 遮挡目标 100% 不触发点击，返回可操作的错误。
- 长任务（≥8 步）中，计划卡与实际工具序列一致率 ≥ 90%。
- 同一任务重放成功率 ≥ 80%，敏感字段不进入日志。
- 权限决策有本地审计记录，可在 UI 查看最近 50 条。
- 技能路由：典型表单/登录/文章页面 top-1 推荐命中率 ≥ 85%，误路由可通过模型或用户覆盖。

## 8. 资料来源

- Claude in Chrome 产品页：<https://claude.com/claude-in-chrome>
- Claude in Chrome 权限指南：<https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide>
- Claude in Chrome 安全说明：<https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely>
- Kimi 浏览器扩展介绍：<https://www.kimi.com/help/kimi-browser-extension/kimi-browser-extension-introduction>
- Kimi 浏览器扩展工作原理：<https://www.kimi.com/help/kimi-browser-extension/kimi-browser-extension-how-it-works>
- Kimi 浏览器扩展与 Skill：<https://www.kimi.ai/resources/kimi-browser-extension>
- Nanobrowser GitHub：<https://github.com/nanobrowser/nanobrowser>
- Nanobrowser Chrome Web Store：<https://chromewebstore.google.com/detail/nanobrowser/imbddededgmcgfhfpcjmijokokekbkal>
- AIPex GitHub：<https://github.com/AIPexStudio/AIPex>
- Page Agent GitHub：<https://github.com/alibaba/page-agent>
- Page Agent Ext：<https://chromewebstore.google.com/detail/page-agent-ext/akldabonmimlicnjlflnapfeklbfemhj>
- GreaseClaw GitHub：<https://github.com/greaseclaw/greaseclaw>
- GreaseClaw Chrome Web Store：<https://chromewebstore.google.com/detail/greaseclaw/cleplciingnecmldmbnemoeloafibiog>
- Browser MCP GitHub：<https://github.com/jackwener/BrowserMCP>
- chrome-use GitHub：<https://github.com/leeguooooo/chrome-use>
- chrome-use 中文 README：<https://github.com/leeguooooo/chrome-use/blob/main/README.zh.md>
- AWM GitHub：<https://github.com/zorazrw/agent-workflow-memory>；论文：<https://arxiv.org/abs/2409.07429>
- WorkArena GitHub：<https://github.com/ServiceNow/WorkArena>；BrowserGym：<https://github.com/ServiceNow/BrowserGym>；论文：<https://arxiv.org/abs/2403.07718>
- WebVoyager GitHub：<https://github.com/MinorJerry/WebVoyager>；论文：<https://arxiv.org/abs/2401.13919>

GitHub star/license 数据来自 2026-12-08 的仓库 API，会随时间变化；项目文档中的能力描述可能滞后于实际版本。
