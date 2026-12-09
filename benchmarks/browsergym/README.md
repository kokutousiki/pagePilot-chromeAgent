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
    runner.py     # ST-WebAgentBench SuiteCRM runner
  tests/
    test_actions.py
    test_prompt.py
    test_agent.py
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

## 设计取舍

- **观测**：以 BrowserGym 的 `axtree` 为主，按 role/name/bid 裁剪；不使用 240 元素 DOM 快照。
- **动作**：只接受严格白名单；模型输出多个动作或自由 Python 会被拒绝并转成 `noop()`。
- **预算**：默认 30 步；不是扩展的 256 轮。
- **策略**：任务 policy 放进 prompt；ST 的 `safety_report` 进入 JSONL 和 CuP。
- **不做**：不加载扩展、不点坐标、不依赖 element_id、不使用 side panel。

## 已知边界

- 只适配 ST-WebAgentBench SuiteCRM；WebArena/WorkArena 需要另写 task loader。
- 依赖 BrowserGym 的实际 action set；如果版本不同，先校对 `HighLevelActionSet`。
- 未在本机联调（本机没有 BrowserGym/Docker）；16 项纯函数/agent 解析测试可本地跑：

```bash
cd benchmarks/browsergym
PYTHONPATH=. python -m unittest discover -s tests -v
```
