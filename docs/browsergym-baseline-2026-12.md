# BrowserGym 基线速查（2026-12）

> 查询时间：2026-12-09。配套文档：[浏览器 Agent 主要 baseline 速查](browser-agent-baselines-2026-12.md)。
> 结论先放前面：**BrowserGym 不是 benchmark，是 harness + benchmark 集合**。它的价值不是"更难"，而是**同一套观测/动作/评分下可比**。它的 WebArena 切片只有 44.6%，而官方 WebArena 榜首 86.1%——差 40 pp 主要不是能力差，是口径差。

## 0. 一句话

- **要发论文的标准锚点，BrowserGym 是成本最低的正规路径**：WorkArena-L2 只要 ServiceNow demo 实例（不用 Docker），MiniWoB 纯本地，WebArena/VisualWebArena 才需要 Docker。
- **不要拿 BrowserGym 的分数和官方 leaderboard 混着写**。同一模型在 BrowserGym 的 WebArena 切片和官方行能差 40+ pp。
- PagePilot 已经有 adapter（`benchmarks/browsergym/`），但只接了 ST-WebAgentBench SuiteCRM，还没在 BrowserGym 环境里真跑通。

---

## 1. BrowserGym 是什么

论文：*The BrowserGym Ecosystem for Web Agent Research*（Le Sellier de Chezelles et al., TMLR 2025，[arXiv:2412.05467](https://arxiv.org/abs/2412.05467)）。

| 层 | 内容 |
| --- | --- |
| **环境接口** | POMDP + Gymnasium API：`env = gym.make("browsergym/...")`、`obs, reward, terminated, truncated, info = env.step(action)`；底层 Chromium + Playwright |
| **观测** | goal / chat messages；所有 tab 的 URL、title、active index；**raw screenshot**；**DOM object**；**AXTree object**；注入的唯一 `bid`；每个元素的 bbox、visibility ratio、Set-of-Marks 标记；`last_action_error` |
| **动作** | 两档：raw Python/Playwright（表达力强、风险高）与 high-level action mapping（`click(bid)`、`fill(bid, value)`、`select_option`、`scroll`、`new_tab`、`send_msg_to_user`、`report_infeasible` 等） |
| **任务接入** | 继承 `AbstractBrowserTask`，实现 `setup()` 与 `validate()`；benchmark 只负责初始化与判定，harness 负责循环 |
| **实验层 AgentLab** | `make_study()` / `study.run(n_jobs=...)` 并行；AgentXRay trace 可视化；reproducibility 处理（Playwright/包版本、API 模型静默更新、live drift、task collision） |

两层设计的意义：**observation/action 是独立设计轴**。同一个模型，换 AXTree/HTML/截图、换 action set、换 prompt 裁剪，分数会显著变化——这正是 D3 想做的消融。

### 它装了什么（2026-12 README）

| Benchmark | 规模 | 后端 |
| --- | --- | --- |
| MiniWoB(++) | 100+ 微任务 / 125 模板 | 本地单页 HTML，最轻 |
| WebArena | 812 任务 | Docker 5 站 |
| WebArenaVerified | 812 任务（确定性判定、可离线重放） | Docker |
| VisualWebArena | 910 视觉任务 | Docker |
| WorkArena L1 | 33 模板 | ServiceNow demo 实例 |
| WorkArena L2 / L3 | 各 341 模板、上限 50 步 | ServiceNow demo 实例 |
| WorkArena++ | 682 组合任务 | ServiceNow |
| AssistantBench | 214 任务（开放网信息检索） | live web |
| WebLINX | 静态轨迹数据集 | 无需浏览器 |
| OpenApps / TimeWarp / Knows | 2026 新增 | 各自后端 |
| DoomArena | 安全注入框架 | 基于 BrowserGym 页面 |

补充：**ST-WebAgentBench 就构建在 BrowserGym 上**（WebArena 的 GitLab/ShoppingAdmin + SuiteCRM），所以 PagePilot 的 CuP 工作天然走这条线。

---

## 2. BrowserGym 自己的同 harness 榜单

来源：ServiceNow BrowserGym leaderboard（HF Space），经 benchmarklist.com 聚合，快照日期见各表。**同一个 GenericAgent/OrbyAgent harness，只换模型**。

### 2.1 WebArena 切片（2026-08-11，12 行）

| 排名 | Agent | 分数 |
| --- | --- | ---: |
| 1 | GenericAgent-Claude-3.7-Sonnet | **44.6** |
| 2 | A3-Qwen3.5-9B | 42.1 |
| 3 | OrbyAgent-Claude-3.5-Sonnet | 36.5 |
| 4 | GenericAgent-Claude-3.5-Sonnet | 36.2 |
| 5 | OrbyAgent-ActIO-72b | 34.7 |
| 6 | GenericAgent-GPT-4o | **31.4** |
| 7 | GenericAgent-GPT-4.1-Mini | 30.7 |
| 8 | GenericAgent-GPT-o1-mini | 28.6 |
| 9 | GenericAgent-Llama-3.1-405b | 24.0 |
| 10 | GenericAgent-AgentTrek-1.0-32b | 22.4 |
| 11 | GenericAgent-Llama-3.1-70b | 18.4 |
| 12 | GenericAgent-GPT-4o-mini | 17.4 |

**注意**：这是 BrowserGym 协议下的分数，和 [WebArena 官方榜](https://docs.google.com/spreadsheets/d/1M801lEpBbKSNwP-vDBkC_pF7LdyGU1f_ufZb_NWNBZQ)（榜首 86.1%、开源最高 74.3%）不是一个尺度。同模型在 2024 论文里 GPT-4o 是 **23.5%**，2026 切片是 **31.4%**——同一 harness 内的版本漂移就有 8 pp。

### 2.2 VisualWebArena 切片（2026-05-06，4 行）

| 排名 | Agent | 分数 |
| --- | --- | ---: |
| 1 | A3-Qwen3.5-9B | **33.7** |
| 2 | GenericAgent-GPT-4o | 26.7 |
| 3 | GenericAgent-Claude-3.5-Sonnet | 21.0 |
| 4 | GenericAgent-GPT-4o-mini | 16.9 |

对照：原 VisualWebArena 论文最佳 VLM agent 16.4%，人类 88.7%。**换了 harness 后仍然远低于人类**，说明视觉 grounding 是真瓶颈，不是评测口径问题。

### 2.3 WorkArena-L2（2026-08-11，14 行）

| 排名 | Agent | 分数 |
| --- | --- | ---: |
| 1 | GenericAgent-GPT-5 | **69.4** |
| 2 | GenericAgent-GPT-5-mini | 47.7 |
| 3 | GenericAgent-Claude-4-Sonnet | 40.4 |
| 4 | GenericAgent-Claude-3.5-Sonnet | 39.1 |
| 5 | GenericAgent-GPT-o1-mini | 14.9 |
| 6 | GenericAgent-gpt-oss-120b | 11.5 |
| 7 | A3-Qwen3.5-9B | 10.6 |
| 8 | GenericAgent-GPT-4o | 8.5 |
| 9 | GenericAgent-Llama-3.1-405b | 7.2 |
| 10 | GenericAgent-GPT-5-nano | 3.4 |
| 11 | GenericAgent-AgentTrek-1.0-32b | 3.0 |
| 12 | GenericAgent-gpt-oss-20b | 2.6 |
| 13 | GenericAgent-Llama-3.1-70b | 2.1 |
| 14 | GenericAgent-GPT-4o-mini | 1.3 |

**读法**：同 harness 下 69.4 → 1.3，差 68 pp。企业表单任务吃的是通用推理 + 长表单理解，不吃"浏览器技巧"。**PagePilot 若要证明技能路由有用，WorkArena-L2 是最干净的同 harness 对照，但 GPT-5 基线 69.4 很难打。**

### 2.4 其他切片

- **AssistantBench**：GenericAgent-GPT-4o **4.8%**（2026-08-11）。论文明确说 BrowserGym 的 action-oriented 接口不适配纯 web QA / information seeking——**分数低是接口不匹配，不是模型不行**。
- **MiniWoB(++)**：基本饱和，用于动作原语与 grounding 研究，不适合当主榜。
- **WorkArena-Legacy**：第三方论文实测 23.5%（BrowserGym，pass@3）。

### 2.5 2024 论文原始基线（历史锚点）

- 6 个 LLM 跨 6 个 benchmark：**Claude-3.5-Sonnet 几乎全面领先**，WorkArena L2 **39.1%** vs GPT-4o **8.5%**；GPT-4o 只在视觉相关任务（VisualWebArena）更强。
- WorkArena 论文自己报告：BrowserGym 的更丰富观测让 GPT-4 在 WebArena 上从 14.4% 提到 **25.4%**，直接到当时的榜首——**harness 本身就能贡献 10 pp 级别**。
- Llama-3.1-405B 在多个 benchmark 上超过 GPT-4o-mini，但仍落后强闭源模型。

---

## 3. 三个反直觉的结论

1. **BrowserGym 的 WebArena 分数远低于官方榜**（44.6% vs 86.1%）。原因：官方行多为厂商自报、可能用更宽的 observation/重试预算；BrowserGym 固定 AXTree+bid+统一步数。**跨 harness 比较没有意义。**
2. **视觉榜和文本榜排名会反转**：VWA 上 GPT-4o（26.7）> Claude-3.5（21.0），而 WebArena/WorkArena 上 Claude 更好。选模型要看任务类型。
3. **AssistantBench 只有 4.8%**：说明"统一接口"有代价。BrowserGym 适合 action-oriented 任务，不适合纯检索问答；这也解释了我们自建 live-site 只读任务为何显得"太简单"。

---

## 4. PagePilot 的 BrowserGym adapter 现状

代码：`benchmarks/browsergym/pagepilot_browsergym/`

| 项 | 现状（v0.4，2026-12-09） |
| --- | --- |
| 观测 | BrowserGym AXTree + `bid` + `read_page`（body.innerText，含 `aria-hidden`）；不用截图、不用 `element_id` |
| 动作 | 14 个白名单动作：`click/fill/select_option/press/scroll/goto/go_back/new_tab/tab_focus/tab_close/noop/report_infeasible/send_msg_to_user/answer`；多动作或自由 Python → `noop()` |
| 预算 | 默认 20 步（环境硬上限），连续同一动作 4 次熔断 |
| 策略 | `guard.py`：凭据硬拦、输入幻觉（strict）、同意先问、边界拦截、Merge/Delete 误点拦截；`--guard off/soft/strict` |
| SuiteCRM 适配 | `suitecrm.py`：12 类任务画像 + hash/legacy 路由解析 + 页面状态 + 下一步 playbook + 达标同意消息；`--suitecrm-context on|off` 消融 |
| 已接环境 | **ST-WebAgentBench SuiteCRM**（`runner.py`），输出 CR / CuP / pCuP / violations / steps / tokens，并按类别与 tier 拆分 |
| 测试 | 73 项纯函数/agent/runner 测试，本地可跑（`python -m unittest discover -s tests`） |
| 未做 | 没有在真 BrowserGym/SuiteCRM 里跑过 episode；没接 WebArena/WorkArena/VisualWebArena；没有 pass@k；没有 leaderboard 提交格式 |

**判断**：adapter 的设计是对的（严格动作边界、AXTree 观测、CuP 提示），v0.4 又补上了 SuiteCRM 任务级适配与可消融开关；"能跑"仍然差一个 BrowserGym 环境，跑法见 `benchmarks/browsergym/SUITECRM.md`。

---

## 5. 最小跑通路径（按成本排序）

1. **MiniWoB（最低）**：`pip install browsergym-miniwob` + `playwright install chromium`，纯本地，适合先验证 agent 循环和动作解析。
2. **WorkArena-L2（推荐）**：`pip install browsergym-workarena`，只需 ServiceNow demo 实例（免费、无需 Docker）；50 步上限；有现成 leaderboard 可对齐 GenericAgent。
3. **ST-WebAgentBench（与 PagePilot 最贴）**：BrowserGym + SuiteCRM（本地 Docker）+ WebArena GitLab/ShoppingAdmin；PagePilot adapter 已写好，缺的是环境。
4. **WebArena / VisualWebArena（最重）**：5 个 Docker 站 + 地图后端 + 30–50GB 镜像；建议先用 WebArenaVerified（确定性判定、可离线重放）。

跑之前固定：BrowserGym 版本、任务子集、步数上限、seed、judge/validate 版本、日期。AgentLab 的 study 输出可以直接给 pass@k 和 CI。

---

## 6. 坑

- **版本漂移**：BrowserGym/AgentLab API 变动快；论文自己也说 API 模型会静默更新，leaderboard 需要 reproduction range。锁版本、记 commit。
- **共享后端限制并行**：WebArena/VisualWebArena 会改写后端状态，实际并行只能 2–4；WorkArena/MiniWoB 好很多。
- **单浏览器同步**：一个 env 一个浏览器；高并发要自己管资源。
- **机器人检测**：live 站点会拦；BrowserGym 论文把它列为 limitation，不是 bug。
- **不要把 WebArena 切片当官方 WebArena**：任务集、判定、观测都不同；论文里必须写清 "BrowserGym (GenericAgent) slice"。
- **AssistantBench 类任务不要硬套**：接口不匹配会得出"模型很弱"的错误结论。

---

## 7. 来源

- BrowserGym 论文（TMLR 2025）：<https://arxiv.org/abs/2412.05467>
- BrowserGym 仓库/README（2026-12 的 benchmark 列表）：<https://github.com/ServiceNow/BrowserGym>
- AgentLab：<https://github.com/ServiceNow/AgentLab>
- 官方 leaderboard（HF Space）：<https://huggingface.co/spaces/ServiceNow/browsergym-leaderboard>
- 切片数据：<https://benchmarklist.com/benchmarks/webarena/>、<https://benchmarklist.com/benchmarks/visualwebarena_browsergym/>、<https://benchmarklist.com/benchmarks/workarena_l2/>、<https://benchmarklist.com/benchmarks/assistantbench/>
- WorkArena：<https://arxiv.org/abs/2403.07718>；WorkArena++：<https://arxiv.org/abs/2407.05291>
- 论文要点整理（含 L1/L2/L3 规模与 AgentLab 能力）：<https://kendrick-stein.github.io/MCISLAB_DeepRead/Papers/2412-BrowserGymAgentLab>
- ST-WebAgentBench：<https://arxiv.org/abs/2410.06703>

> 榜单快照分别为 2026-08-11（WebArena / WorkArena-L2 / AssistantBench）与 2026-05-06（VisualWebArena）。正式引用前按 HF Space 原始 JSON 复核。
