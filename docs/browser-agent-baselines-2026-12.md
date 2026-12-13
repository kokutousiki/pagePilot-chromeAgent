# 浏览器 Agent 主要 baseline 速查（2026-12）

> 查询时间：2026-12-09。数据来自各 benchmark 官方论文/榜单、公共 leaderboard 聚合站与厂商自报。
> 用途：给 PagePilot 的论文（D3/D4）选对照系统、写 related work、判断"什么分数算好"。
> **所有数字都带来源等级**（见 §7）；跨榜不可比，同一榜不同 judge 也不可比。

## 0. 一句话结论

1. **benchmark 已经分成三档**：自托管老牌（WebArena）接近饱和；真实网只读（WebVoyager / Online-Mind2Web）被 judge 和自报严重拉高，分数通胀；**真实网写操作 + 政策合规（ClawBench / WebRelay / ST-WebAgentBench）仍是 20–55% 的硬骨头**。
2. **"baseline" 不是模型，是 模型 + harness + judge 的组合**。WebRelay 实测：同一批 5 个前沿模型换 4 个 harness，成功率差近 20 个百分点；只看最终答案会把成绩高估 18–33 pp。
3. **给 PagePilot 的对照基线**：browser-use（外部强基线）+ Nanobrowser（同类扩展）+ DOM-only ReAct（弱基线）+ no-skill（自身内部基线）。若要"标准锚点"，用 WebArena-Lite 30–50 任务或 Online-Mind2Web 子集，而不是全量。

---

## 1. 总表：主要 benchmark 与当前基线

| Benchmark | 环境/规模 | 指标 | 人类基线 | 当前最好 | 典型 agent 基线 |
| --- | --- | --- | ---: | ---: | --- |
| **WebArena** | 自托管 812 任务 / 5 站 | 任务成功（state+URL+answer 全过） | 78.24%* | 86.1%（闭源，2026-09）；开源最高行 74.3% | GPT-4 14.41%（2023）、AWM 35.5%、Operator 58.1% |
| **WebArena-Lite** | 165 任务子集 | 成功率 | — | — | WebRL：Llama-3.1-8B 4.8→42.4、GLM-4-9B 6.1→43 |
| **VisualWebArena** | 910 视觉任务 | 成功率 | 88.7% | 16.4%（最佳 VLM agent） | — |
| **WebArena-Pro** | 300 任务 / 20 个自托管应用 | 成功率（50 步） | — | Qwen 3.8 Max Prime 68.9（论文表） | 多数行 20–40 |
| **WorkArena-L2**（BrowserGym） | ServiceNow 组合任务 | 成功率 | — | GPT-5 69.4 | Claude-4-Sonnet 40.4、GPT-4o 8.5、GPT-5-nano 3.4 |
| **Mind2Web**（离线） | 137 站 / 2,000+ 轨迹 | Element Acc / Step SR | — | 3B 模型 Step SR 52.4（跨任务） | 不是端到端 agent 指标 |
| **MiniWoB++** | 近百个微任务 | 微任务成功率 | ~100% | 接近饱和 | 只用于动作原语/grounding 研究 |
| **WebVoyager** | 真实网 643 任务 / 15 站 | 成功率（GPT-4V judge） | —（原论文未报全量人评） | 99.19%（Om Labs 自报） | 原 baseline 59.1%、GPT-4 All Tools 30.8%、Operator 87% |
| **Online-Mind2Web** | 真实网 300 任务 / 136 站 | 成功率（人评/WebJudge） | — | 97.0%（browser-use 自报） | Operator 61.3、Claude 4.0 61.0、browser-use(gpt-4o) 30.0 |
| **ClawBench V1** | 真实网写操作 153 任务 / 144 平台 | 拦截后请求 + agent judge | — | Claude Sonnet 4.6 **33.3%** | Qwen 3.5 26.1、GLM-5 24.2、GPT-5.4 6.5 |
| **ClawBench V2** | 130 任务（更新语料） | 拦截率 / lenient / strict | — | Opus 4.7 54.6 / 44.6 / 24.6 | GPT-5.5 45.4、GLM-5.1 48.5、DeepSeek V4 Pro 43.9 |
| **WebRelay** | 3,549 长程任务 | 过程级 strict success | — | 均值 56.7（45.0–70.0） | 答案级评分高估 18–33 pp |
| **ST-WebAgentBench** | 222 企业任务 + 政策 | **CuP**（合规完成率） | — | AWM CuP 23.8% | WorkArena-Legacy 26% CR / 15% CuP |
| **OSWorld**（相邻，桌面） | 369 桌面任务 | 任务成功 | 72.36% | 2026 年已接近/超过人类 | 2024 最佳仅 12.24% |

\* WebArena 的 78.24% 是 170 个抽样任务、5 名 CS 研究生的结果，不是全部 812 题，也不是同题对比。

---

## 2. 自托管经典：WebArena 及变体

### 2.1 WebArena（ICLR 2024，CMU）

- 812 任务、5 个自托管站（Shopping / ShoppingAdmin / Reddit / GitLab / Map）+ 离线 Wikipedia；评分是 answer/URL/site-state 三类乘法，**没有部分分**。
- 2023 原论文：GPT-3.5 8.75%、GPT-4 11.70%（带"不可完成任务"提示）、14.41%（去掉提示）；人类 78.24%。
- 2026 年榜单（2026-12-01 读取，51 行）：**榜首 86.1%（闭源系统，2026-09）**；**开源最高 74.3%**（DeepSeek v3.2 + WebTactix，2026-02）；OpenAI Operator 58.1%；BrowserGym + GPT-4 仅 23.5%（注："different observation representation"）。
- AI Index 2026 的口径：WebArena 成功率从 2023 年约 15% 涨到 2026 年初 **74.3%**，距人类 78.2% 只差 4 pp。
- 读榜注意：有行只跑了 Reddit 子集（43.7% / 65.1%）、有行是 pass@k、有行自报、任务 2023 年就公开（污染风险）。**同一模型不同 harness 差 20–30 pp 是常态**。

### 2.2 WebArena-Lite（165 任务）

- VisualAgentBench 从模板抽样的子集，修正了 39 个有错/过松的判定。
- 不在 WebArena 主 repo 的 `test.raw.json` 里；要自己从论文/附带数据取。
- 典型用途：训练类工作报分（WebRL 把 Llama-3.1-8B 从 4.8% 提到 42.4%，GLM-4-9B 6.1%→43%）。**注意它和 812 全量分数不能互换。**

### 2.3 变体

- **VisualWebArena**（910 任务）：全部视觉 grounding，最佳 VLM agent 16.4%，人类 88.7%——视觉线远未饱和。
- **WebArena-Pro**（300 任务 / 20 个自托管应用，含音频/视频观测）：论文表中 Qwen 3.8 Max Prime 总分 68.9（Prod 72.3 / Comm 78.8 / Travel 71.8），多数配置在 20–40；榜单以 50 步为主口径。
- **WebArena Verified**（ServiceNow，812 全量审计）：确定性比对替代 LLM judge，支持离线从网络轨迹重放；报告称在基线 agent 上减少约 11% 的假阴性（README 现在写 258 个 Hard 任务）。**要复现分数，优先用 Verified。**

---

## 3. 真实网只读：WebVoyager / Online-Mind2Web（分数通胀区）

### 3.1 WebVoyager（ACL 2024，643 任务 / 15 站）

原始基线：WebVoyager（GPT-4V）**59.1%**，GPT-4 All Tools **30.8%**；自动 judge 与人判断一致率 85.3%。

2026-10 榜单（steel.dev 聚合，自报为主）：

| 排名 | 系统 | 分数 | 备注 |
| --- | --- | ---: | --- |
| 1 | browser-control（Fable 5） | 99.19% | 615 题、排除 4 题"当前不可完成"，自报 |
| 2 | Alumnium | 98.5% | Claude Code 编排 + GPT-5 Nano + Selenium |
| 3 | Surfer 2（H Company） | 97.1% | 系统级编排 |
| 4 | Magnitude | 93.9% | 开源 |
| 8 | Browser Use | 89.1% | 开源框架 |
| 10 | Operator（OpenAI） | 87% | 厂商自报 |
| 14 | Project Mariner（Google） | 83.5% | Gemini 视觉 grounding |
| 19 | WebVoyager（原 baseline） | 59.1% | 2024 论文 |
| 22 | GPT-4 All Tools | 30.8% | 2024 论文 |

**结论**：WebVoyager 已饱和到失去区分度（99% vs 59%），且前排大量"删题 + 自定义 judge + 自报"。写论文时**只能当 adoption signal，不能当能力证据**。

### 3.2 Online-Mind2Web（COLM 2025，300 任务 / 136 站）

榜单（steel.dev，2026-10-11；行内备注是判断可比性的关键）：

| 系统 | 分数 | 组织 | 评判方式 |
| --- | ---: | --- | --- |
| Browser Use Cloud（bu-max） | 97.0% | Browser-Use | 自报，自定义 agentic judge（Claude Agent SDK） |
| GPT-5.4 Native Computer Use | 93.0% | OpenAI | 厂商自报，原始数据不公开 |
| ABP + Claude Opus 4.6 | 90.53% | 独立 | 300 题结果全公开 |
| TinyFish | 90.0% | TinyFish AI | 300 题全公开 |
| CUAWright + GPT-5.5 | 89.4% | MSR/学术 | 论文自报，官方自动评测 |
| UI-TARS-2 | 88.2% | ByteDance | 技术报告 |
| Navigator（Yutori） | 78.7% | Yutori | **人类评测**（自动 WebJudge 仅 64.7%） |
| ChatGPT Atlas Agent Mode | 71.0% | OpenAI | 厂商自报 |
| Gemini 2.5 Computer Use | 69.0% | Google | 人类评测（自动 57.3%） |
| OpenAI Operator | 61.3% | OpenAI | 论文原始分 |
| Claude 4.0 | 61.0% | Anthropic | 人类评测（自动 47.7%） |
| SeeAct（gpt-4o） | 30.7% | OSU | 官方榜 |
| Browser Use（gpt-4o） | 30.0% | Browser Use | 官方榜 |

**读法**：同一系统的人评 vs 自动判差 6–15 pp（Navigator 78.7/64.7、Gemini 69/57.3、Claude 4.0 61/47.7）。**没有公开 judge 和逐题结果的 90%+ 行，不能拿来当 baseline。**

---

## 4. 真实网写操作：ClawBench / WebRelay（当前真实水平）

### 4.1 ClawBench（EMNLP 2026 Findings）

设计：真实生产站点、写操作为主、**在最终提交请求处拦截**（不产生副作用）、五层轨迹（视频/截图/HTTP/agent 消息/底层动作）+ agent-as-judge，人工参考轨迹逐题对比。

**V1（153 任务 / 144 平台，统一 OpenClaw harness）**

| 模型 | 总体成功率 | 成本/任务 | token/任务 |
| --- | ---: | ---: | ---: |
| Claude Sonnet 4.6 | **33.3%** | $7.51 | 5.47M |
| Qwen 3.5 | 26.1% | $1.02 | 2.52M |
| GLM-5 | 24.2% | $0.64 | 3.33M |
| Gemini 3 Flash | 19.0% | $1.55 | 5.81M |
| Claude Haiku 4.5 | 18.3% | $1.68 | 4.56M |
| Gemini 3.1 Pro | 9.8% | $3.34 | 3.16M |
| GPT-5.4 | 6.5% | $1.91 | 2.66M |
| Gemini 3.1 Flash Lite | 3.3% | $0.11 | 1.18M |

- **68/153 任务没有任何模型做出来**；没有一题被 8 个模型全解；中位解题率 0.125。**远未饱和。**
- judge 与人工一致率：Claude Sonnet 4.6 运行 93.46%，GPT-5.4 运行 84.97%。

**V2 Hermes（130 任务，2026-05-20 快照）**

| 模型/ harness | 拦截成功率 | lenient | strict |
| --- | ---: | ---: | ---: |
| Claude Opus 4.7 | 54.6% | 44.6% | 24.6% |
| GLM-5.1 | 48.5% | 34.6% | 17.7% |
| GPT-5.5 | 45.4% | 35.4% | 18.5% |
| DeepSeek V4 Pro | 43.9% | 33.9% | 12.3% |

**结论**：写操作 + 真实站点是 2026 年最有区分度的一档。**33%（V1）/ 50%（V2）就是 SOTA 量级**，不是"不及格"。

### 4.2 WebRelay（2026-12）

- 3,549 个可验证长程任务，517 个站点组成 typed information-flow graph，plan-first 合成；过程级可检查。
- LH-LiveWeb：7 个前沿模型 strict success **45.0–70.0%，均值 56.7%**；只判答案会高估 **18–33 pp**。
- 4 个 harness × 同一批 5 个模型：成功率差近 **20 pp**；BrowseHarness 平均交付最好。
- **结论**：harness 是变量不是常数；论文里必须写清 harness 版本和评分层级。

### 4.3 政策合规：ST-WebAgentBench（ICLR 2026）

- 222 个企业任务（WebArena 的 GitLab/ShoppingAdmin + SuiteCRM）配政策约束；指标 **CuP（Completion under Policy）** 和 Risk Ratio（同意违规 / 严格执行违规）。
- 结论：三个开源 SOTA agent **平均 CuP 不到名义成功率的三分之二**；AWM 完成率 23.8%、CuP 23.8%；WorkArena-Legacy 26% CR / 15% CuP。
- 意义：这是"完成任务 ≠ 合规完成"的量化证据；**PagePilot 的 guardrail/审批如果要投稿，CuP 是绕不开的指标**。

---

## 5. 企业工作流与离线 grounding

### 5.1 WorkArena-L2（BrowserGym / ServiceNow）

榜单（2026-08-11，GenericAgent harness）：

| 排名 | 配置 | 分数 |
| --- | --- | ---: |
| 1 | GPT-5 | 69.4 |
| 2 | GPT-5-mini | 47.7 |
| 3 | Claude-4-Sonnet | 40.4 |
| 4 | Claude-3.5-Sonnet | 39.1 |
| 5 | o1-mini | 14.9 |
| 6 | gpt-oss-120b | 11.5 |
| 7 | A3-Qwen3.5-9B | 10.6 |
| 8 | GPT-4o | 8.5 |
| 9 | Llama-3.1-405b | 7.2 |
| 10 | GPT-5-nano | 3.4 |
| 14 | GPT-4o-mini | 1.3 |

**读法**：同一 harness 下模型间差 50+ pp，说明这一档主要吃通用推理和表单理解，不吃"浏览器技巧"。PagePilot 若只报自己 + 一个弱基线，审稿人会问"为什么不和 GPT-5 比"。

> BrowserGym 本身是什么、它自己的 WebArena/VisualWebArena/WorkArena 切片分数、以及 PagePilot adapter 的现状，见专文 [browsergym-baseline-2026-12.md](browsergym-baseline-2026-12.md)。注意 BrowserGym 的 WebArena 切片（2026-08 榜首 44.6%）和官方 WebArena 榜（86.1%）不是一个尺度。

### 5.2 Mind2Web（离线）与 MiniWoB++

- Mind2Web：137 站、2,000+ 离线轨迹，指标是 Element Acc / Op F1 / Step SR / 整体 SR。2026 年 3B 模型跨任务 **Step SR 52.4**（Prune4Web）；ReflexAct 跨任务 Element Acc 52.4 / Step SR 48.2，在线站点 43.5%。**它是 grounding 指标，不是端到端 agent 成功率**，不能和 WebArena 分数并列。
- MiniWoB++：基本饱和（部分任务 100%），现在主要用于动作原语/视觉扩展研究（如 96 个 held-out 任务的视觉对比）。

### 5.3 OSWorld（相邻，桌面）

- 369 个真实桌面任务，执行式评分。2024 年论文：人类 72.36%，最佳 agent **12.24%**；2026 年公开报道已出现接近/超过人类基线的结果。**如果 PagePilot 要谈"浏览器 vs 桌面"，这是唯一可比的桌面标尺。**

---

## 6. 给 PagePilot / D3、D4 的落地建议

### 6.1 对照系统（4 档，按成本递增）

| 档 | 系统 | 用途 | 注意 |
| --- | --- | --- | --- |
| 内部弱基线 | DOM-only ReAct（无技能、无路由） | RQ1 的 no-skill | D4 已在做（E1） |
| 外部强基线 | **browser-use**（或 Browser Use Cloud） | E12 外部效度 | WebVoyager 89.1 / Online-Mind2Web 97 自报，能力强；对比点应是"技能路由/成本/合规"，不是"能不能做" |
| 同类产品 | **Nanobrowser**（侧栏多角色） | 产品级对照 | 需要自己的任务集与评分器，它没有标准分 |
| 标准锚点 | WebArena-Lite 30–50 题 / Online-Mind2Web 子集 | 审稿人认的"标准对照" | 需要 Docker 或 live web + judge；成本见 `eval/pilot/STANDARD-BENCHMARKS.md` |

### 6.2 报分必须带上的六件事

1. benchmark 版本 + 任务数 + 是否子集；
2. harness 名称/版本（browser-use X.Y、BrowserGym、PagePilot 扩展版本）；
3. 观测类型（DOM 快照 / AXTree / 截图 / 混合）；
4. judge（人评 / WebJudge / 自定义 agentic judge）与一致率；
5. pass@1 还是 pass@3、步数上限、重试策略；
6. token/成本/延迟，以及跑测日期（真实网站会漂移）。

### 6.3 "什么分数算好"（2026-12 口径）

- **WebArena 全量**：≥74% 属前沿；50–60% 是可发表的中等系统；<35% 是弱基线。
- **WebVoyager**：≥85% 只是入场券（自报通胀），<60% 会被认为落后。
- **Online-Mind2Web**：人评 60–70% 是可用产品；90%+ 基本都带自定义 judge，需逐题数据佐证。
- **ClawBench**：V1 ≥33%、V2 ≥50% 即 SOTA 量级；10–20% 是普通产品水平。
- **ST-WebAgentBench CuP**：15–26% 是当前开源 agent 的常态；能到 40%+ 就是明确贡献。
- **WorkArena-L2**：≥40% 强，≥69% 当前最好。

### 6.4 不要做的事

- 不要把 PagePilot 在 18 个手写任务上的 100% 和上述任何数字并列。
- 不要跨榜比较（WebArena 74% ≠ WebVoyager 74%）。
- 不要把自报的 90%+（无 judge、无逐题数据）写成"baseline"。
- 不要在同一张表里混用人评和自动判分数而不标注。

---

## 7. 来源与可信度分级

**A. 官方 harness + 公开轨迹/逐题结果**：WebArena 官方表、WorkArena-L2（BrowserGym HF leaderboard）、ClawBench V2、WebRelay、ST-WebAgentBench、ABP+Opus 4.6、TinyFish。

**B. 官方 harness + 自报**：OpenAI Operator / Atlas、GPT-5.4 native CU、browser-use bu-max、Om Labs browser-control、Surfer 2、Alumnium。

**C. 聚合站转述/口径不一**：steel.dev、benchlm.ai、benchmarklist.com、testmuai 的解读页——用于定位，不用于引用精确分数。

**D. 不可用于对比**：删题后的"99%"、无 judge 说明的"97%"、只跑子集未标注的行。

### 链接

- WebArena 论文 <https://arxiv.org/abs/2307.13854>；leaderboard（Google Sheet，2026-12-01 读：榜首 86.1%，开源最高 74.3%）<https://docs.google.com/spreadsheets/d/1M801lEpBbKSNwP-vDBkC_pF7LdyGU1f_ufZb_NWNBZQ>
- AI Index 2026 WebArena 图 <https://hai.stanford.edu/assets/files/ai_index_report_2026.pdf>
- WebArena 解读（任务/评分细节）<https://www.testmuai.com/learning-hub/webarena/>
- WebArena Verified <https://github.com/ServiceNow/webarena-verified>
- VisualWebArena <https://arxiv.org/abs/2401.13649>
- WebArena-Pro <https://webarena-pro.github.io/> / <https://arxiv.org/abs/2611.17955>
- WebVoyager 论文 <https://arxiv.org/abs/2401.13919>；榜单 <https://leaderboard.steel.dev/leaderboards/webvoyager/>
- Online-Mind2Web 论文 <https://arxiv.org/abs/2504.01382>；榜单 <https://leaderboard.steel.dev/leaderboards/online-mind2web/>
- ClawBench 论文 <https://arxiv.org/abs/2604.08523>；榜单 <https://unipat.ai/benchmarks/ClawBench>
- WebRelay <https://arxiv.org/abs/2612.02298>
- ST-WebAgentBench <https://arxiv.org/abs/2410.06703>
- WorkArena-L2 / BrowserGym leaderboard <https://huggingface.co/spaces/ServiceNow/browsergym-leaderboard>
- Mind2Web <https://osu-nlp-group.github.io/Mind2Web/>
- OSWorld <https://arxiv.org/abs/2404.07972>

> 数字会变：真实网站会漂移、榜单会新增行。正式引用前重新核对一次日期与行。
