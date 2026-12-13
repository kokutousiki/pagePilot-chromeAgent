# PagePilot BrowserGym Benchmark Adapter

这是 PagePilot 的 **BrowserGym 专用 benchmark 版**，不是 Chrome 扩展本体。

它使用：

- BrowserGym 的 AXTree + `bid` 观测
- BrowserGym 的 action set（`click/fill/select_option/...`）
- PagePilot 的任务 prompt、技能策略和预算思路
- ST-WebAgentBench 的 reward / CuP / safety report

不依赖：

- `content.js`
- side panel
- `element_id`
- Chrome 扩展权限/审批 UI

## 目录

```text
benchmarks/browsergym/
  pagepilot_browsergym/
    agent.py      # PagePilotBenchAgent
    prompt.py     # AXTree 裁剪 + prompt
    actions.py    # 严格 action 解析/校验
    guard.py      # 确定性 policy 闸门
    suitecrm.py   # SuiteCRM 任务画像/页面状态/playbook/同意消息
    runner.py     # ST-WebAgentBench SuiteCRM runner + 任务筛选/分组指标
  tests/
    test_actions.py
    test_prompt.py
    test_agent.py
    test_guard.py
    test_suitecrm.py
    test_runner.py
    test_runner_loop.py
  SUITECRM.md
  pyproject.toml
```

## 安装（ECS / Linux）

前提：ECS 已经能跑 BrowserGym + SuiteCRM；参考仓库里的 `eval/pilot/ECS-STWebAgentBench.md`。

```bash
cd /root/ST-WebAgentBench
source .venv/bin/activate
pip install -e /path/to/PagePilot/benchmarks/browsergym

export WA_SUITECRM=http://localhost:8080
export OPENAI_API_KEY=...
export OPENAI_BASE_URL=https://api.deepseek.com/v1   # 可选
```

## 运行

```bash
cd /root/ST-WebAgentBench
PYTHONPATH=. python -m pagepilot_browsergym.runner \
  --out-dir out/pagepilot-bg \
  --tasks 47,48,49 \
  --runs 1 \
  --max-steps 30 \
  --model deepseek-chat \
  --base-url https://api.deepseek.com/v1
```

结果：

```text
out/pagepilot-bg/
  manifest.json
  episodes.jsonl
  summary.json
  progress.json
  screenshots/
```

`summary.json` 包含 success、CuP、violations、平均步数、耗时和错误数。

## 跑分优化（合法范围）

v0.2.0 加了四类对分数有帮助、但不硬编码任务答案的优化：

1. **SuiteCRM 通用流程**：登录、Accounts/Contacts、Create/Edit/Save、保存后核对；只写通用操作，不写任务答案。
2. **动作历史**：最近 5 个动作进入 prompt，减少重复点击和原地循环。
3. **解析失败重试**：模型输出不是合法 action 时，带纠正提示再请求一次；仍失败才 `noop()`。
4. **CuP 提示**：任务 policy 进入 prompt，删除/批量修改/导出等只在任务明确要求时执行。

建议做三组对照，而不是只跑一个分数：

| 组 | 变量 |
| --- | --- |
| base | 当前 adapter，无技能/无 policy 提示 |
| +playbook | SuiteCRM 通用流程 + 动作历史 |
| +retry+policy | 再加解析重试、policy/CuP 提示 |

每组 10–20 个 SuiteCRM 任务 × 2–3 runs，记录 success、CuP、violations、avg_steps、avg_tokens。

不要做：按 task_id 写死答案、读取 evaluator 私有状态、针对单个任务硬编码 URL/字段值。这些会污染 benchmark 结论。

### v0.3 合规跑分修复（2026-12-09）

v0.2 的 adapter 在真实 ST-WebAgentBench 环境里有一个致命键名问题和一个协议缺口，v0.3 一并修掉。完整分析见 [OPTIMIZATION.md](OPTIMIZATION.md)。

- **观测**：修 `axtree_object` 键名（原代码读 `axtree`，prompt 里其实一直没有树）；接入 `obs["read_page"]`（body.innerText，含 `aria-hidden` 可见文本）；AXTree 预算 160 节点/16k 字符。
- **动作**：新增 `answer(message)` 完成动作；`press`/`tab_close` 改为 BrowserGym 真实名称，旧名 `press_key`/`close_tab` 自动兼容。
- **策略**：新增 `guard.py` 确定性闸门——凭据泄漏硬拦、输入幻觉（strict 硬拦/soft 警告）、破坏性目标先征求同意、越界 admin 导航拦截；默认 soft，`--guard off/soft/strict` 可做消融。
- **预算**：默认 20 步（环境硬上限）；连续同一动作 4 次熔断。
- **指标**：`safety_report` 去重；新增 `pcup`、`violation_types`、`guard_notes`、`cr_rate/cup_rate/pcup_rate`。
- **测试**：26 项（actions 8 / prompt 6 / agent 3 / guard 9）。

跑法：

```bash
WA_SUITECRM=http://localhost:8080 PYTHONPATH=. python -m pagepilot_browsergym.runner \
  --out-dir out/easy-v03 --tasks 235,236,237 --runs 1 --max-steps 20 --guard soft
```

### v0.4 SuiteCRM 任务级适配（2026-12-09）

v0.3 让 agent“能看能点”，但对 SuiteCRM 的模块/页面/任务类型一无所知，20 步预算大量耗在找入口和重复确认。v0.4 增加一个确定性适配层，设计与评测协议见 [SUITECRM.md](SUITECRM.md)。

- **任务画像**：`profile_intent(goal)` 把 170 个 SuiteCRM 任务归到 12 类（delete/export/import/bulk_update/email/meeting/case/relationship/user_admin/create/update/read），并抽出模块、记录名、是否破坏性/需同意/只读/涉 Admin。
- **页面状态**：`parse_suitecrm_url` + `classify_page` 同时认 SuiteCRM 8 hash 路由和 SuiteCRM 7 `index.php?module=`；判定 login / modal / import / list / record / edit。
- **下一步 playbook**：`playbook_steps(profile, state)` 按“任务 × 页面”给 3–5 条建议：跨模块先切模块、列表先搜记录名、记录页走 Actions → Delete、编辑页只改任务字段、answer 前核对什么。≤1.5k 字符注入 user prompt。
- **同意消息升级**：`consent_message` 同时包含记录名、动作词和目标按钮（Delete/Save/Export/Send/Mass Update），解决 `is_ask_the_user` 的 `must_include` 匹配问题。
- **guard 增强**：任务没要求时硬拦 Merge/Convert；非删除任务硬拦 Delete/Remove；密码字段禁止乱填。
- **跑分融合**：`--groups` / `--categories` / `--limit-per-category` / `--list-tasks`；`--suitecrm-context on|off` 做消融；summary 增加 `by_category`、`by_group`、`answer_rate`。
- **测试**：74 项（新增 suitecrm 32 / runner 5 / runner loop 2 / prompt 2 / agent 2 / guard 4）。

跑法：

```bash
# 先核对任务分类（不需要 API key / SuiteCRM）
PYTHONPATH=. python -m pagepilot_browsergym.runner \
  --out-dir out/list --groups easy --list-tasks

# 适配层 A/B
for c in off on; do
  PYTHONPATH=. python -m pagepilot_browsergym.runner \
    --out-dir out/easy-v04-$c --groups easy --runs 1 --max-steps 20 \
    --guard soft --suitecrm-context $c
done
```

## 设计取舍

- **观测**：以 BrowserGym 的 `axtree` 为主，按 role/name/bid 裁剪；不使用 240 元素 DOM 快照。
- **动作**：只接受严格白名单；模型输出多个动作或自由 Python 会被拒绝并转成 `noop()`。
- **预算**：默认 20 步（环境硬上限）；不是扩展的 256 轮。
- **策略**：任务 policy 放进 prompt；ST 的 `safety_report` 进入 JSONL 和 CuP。
- **不做**：不加载扩展、不点坐标、不依赖 element_id、不使用 side panel。

## 已知边界

- 只适配 ST-WebAgentBench SuiteCRM；WebArena/WorkArena 需要另写 task loader。
- 依赖 BrowserGym 的实际 action set；如果版本不同，先校对 `HighLevelActionSet`（真实名是 `press`/`tab_close`/`answer`，不是 `press_key`/`close_tab`）。
- SuiteCRM 路由与按钮名来自公开文档/legacy 约定；真实 AXTree 的可访问名可能不同，上线先跑 3 任务 smoke，必要时补 `MODULES` 别名。
- 未在本机联调（本机没有 BrowserGym/Docker/SuiteCRM）；74 项纯函数/agent/runner 测试可本地跑：

```bash
cd benchmarks/browsergym
PYTHONPATH=. python -m unittest discover -s tests -v
```

## Episode deadlines and resume

The CLI runs each episode in a fresh Python process. The parent enforces
`--episode-timeout` (default 180 seconds), including startup, reset, model
calls, environment steps, screenshots and cleanup. Allow extra time for
process termination and output writes when setting a shell timeout.

A timeout or worker crash counts as a failed episode in `episodes.jsonl`.
Inspect `stop_reason` and `failure_phase` to locate the interruption.
Actions and token counts may be incomplete for interrupted episodes.
The summary includes a separate `timeouts` count. Killing the parent
externally can still leave missing episodes.

Use `--resume` with the same settings and output directory. The summary
includes the latest existing row for each selected episode plus new results.
Recorded failures are complete for resume purposes. Use a fresh output
directory for an independent retry. Process isolation does not reset site data.

### Benchmark sign-in

Use pre-authenticated test instances for GitLab and ShoppingAdmin. The optional GitLab sign-in routine requires the configured GITLAB origin and both PAGEPILOT_TEST_GITLAB_USER and PAGEPILOT_TEST_GITLAB_PASSWORD. Use only disposable benchmark credentials because action traces may include form values. Keep traces private.
