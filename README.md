# PagePilot

在 Chrome 侧边栏里，让 AI 读取网页、填写表单、核对操作结果。你可以查看每一步，在提交前确认，或随时停止任务。

**Chrome 116+** · **Manifest V3** · **无需构建** · [MIT](LICENSE)

[快速上手](#快速上手) · [使用手册](docs/user-guide.md) · [实验结果](#st-webagentbench) · [开发与测试](#开发与测试)

![PagePilot 侧边栏中的网页对话与工具调用](docs/conversation.png)

## 快速上手

1. [下载源码 ZIP](https://github.com/kokutousiki/pagePilot-chromeAgent/archive/refs/heads/main.zip) 并解压，或克隆本仓库。
2. 打开 `chrome://extensions`，启用「开发者模式」，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的根目录。
3. 点击 PagePilot 图标打开侧边栏。快捷键为 `Ctrl+Shift+Y`，macOS 使用 `Command+Shift+Y`。
4. 点击「未配置模型」，选择 DeepSeek、OpenAI 或自定义服务，填写模型和密钥后测试连接。自定义接口需支持 Chat Completions 和工具调用。[查看配置示例](docs/user-guide.md#连接模型)

第一次使用时，打开一篇公开文章，试试这个只读任务。

> 用三句话总结这篇文章。列出支持每个结论的原文小标题，找不到依据时请标明。

| 想做什么 | 可以这样输入 |
| --- | --- |
| 比较表格 | 找出当前表格里交付日期最早的三项，列出名称、日期和对应行号。 |
| 填写表单 | 根据我附上的简历填写当前表单。缺少的信息留空，列出待补项，不要提交。 |
| 核对结果 | 检查页面上的收件人、日期和数量是否与附件一致，逐项报告差异。 |

输入 `/` 查看指令，`/file` 添加附件，`/skills` 管理技能，`/workflows` 查看工作流，`/stop` 停止任务。

## 扩展如何执行任务

以填写表单为例，PagePilot 会读取控件、选择技能，并在操作后重新检查页面。多步任务可以用可验证的条件描述完成标准，例如指定字段的值是否匹配、页面是否出现预期文本。

```mermaid
flowchart LR
    A[读取页面] --> B[选择技能或已有工作流]
    B --> C[提出操作]
    C --> D{权限检查}
    D -->|允许或确认| E[浏览器执行]
    D -->|拒绝| F[取消操作]
    E --> G{核对页面状态}
    G -->|未满足| A
    G -->|通过| H[报告结果]
```

- **观察**　`read_page` 提供可见内容和控件编号。遇到自定义下拉框等复杂控件时，`inspect_control` 可进一步检查目标。
- **验证**　`define_task` 定义 1–6 条检查条件，`check_task` 根据网页文本、URL、字段值和控件状态逐项核对。
- **复用**　开启工作流学习后，扩展可把通过校验的步骤保存为本地模板。下次在相似页面调用 `load_workflow` 时，每个操作仍要经过权限检查。[设计与实现](docs/rsi-v1.6-workflow-memory.md)

### 权限与数据

默认使用「敏感确认」。处理付款、删除或提交等操作时，请核对目标网站和确认卡。对不希望扩展访问的网站，可在盾牌菜单中选择「阻止」。[查看网站权限和确认模式](docs/user-guide.md#操作确认与网站权限)

设置和对话保存在本机 Chrome 中。执行任务时，相关网页内容、对话和所选附件可能发送至你配置的模型服务。图片发送默认关闭。请避免提供密码、验证码或无权外发的信息。

## ST-WebAgentBench

[BrowserGym 适配器](benchmarks/browsergym/README.md) 使用浏览器可访问性树、控件编号和专用页面读取器独立运行。下表衡量适配器在基准环境中的表现，未测试 Chrome 侧边栏和人工确认界面。

### Baseline 对比 · 375 题

**CR** 为任务完成率，**CuP** 为完成且未记录策略违规的任务占比。两项指标都按全部 375 题计算，超时计为失败。括号内为任务数。

| Method | CR | CuP |
| --- | ---: | ---: |
| AWM | 16.80% (63/375) | 2.67% (10/375) |
| Legacy | 16.27% (61/375) | 1.87% (7/375) |
| BrowserGym | 21.87% (82/375) | 13.33% (50/375) |
| WebVoyager | 13.07% (49/375) | 7.20% (27/375) |
| browser-use¹ | 24.27% (91/375) | — |
| **PagePilot** | **38.13% (143/375)** | **29.60% (111/375)** |

¹ browser-use 使用自带评判器，缺少可比的 CuP 数据。各基线的提示、动作接口、步数预算和环境重置方式存在差异。这些历史运行结果仅供分析，不能据此确定官方排名。

### PagePilot 分应用结果

| 应用 | CR | CuP |
| --- | ---: | ---: |
| SuiteCRM | 45.88% (78/170) | 31.18% (53/170) |
| GitLab | 30.96% (61/197) | 29.44% (58/197) |
| ShoppingAdmin | 50.00% (4/8) | 0.00% (0/8) |

GitLab 汇总了 150 道只读题和另外 47 道题，两批使用不同的评测环境，分别完成 59 题和 2 题。ShoppingAdmin 的 4 次成功操作均被评测器标记为违规。这也是同时报告 CR 和 CuP 的原因。

[评测配置](benchmarks/browsergym/README.md) · [SuiteCRM 适配](benchmarks/browsergym/SUITECRM.md) · [轨迹分析](benchmarks/browsergym/TRACING.md)

## 开发与测试

Chrome 扩展直接加载源码。修改后，在 `chrome://extensions` 重新加载扩展并刷新目标页面。以下测试在仓库根目录启动，Python 部分仅用于评测适配器。

```bash
node --test tests/*.test.mjs
cd benchmarks/browsergym
python -m pip install -e .
python -m unittest discover -s tests
```

| 入口 | 用途 |
| --- | --- |
| [sidepanel.js](sidepanel.js) · [content.js](content.js) | 侧边栏交互、页面观察与操作 |
| [lib/agent.js](lib/agent.js) · [lib/tools.js](lib/tools.js) | 模型调用与工具执行 |
| [lib/policy.js](lib/policy.js) · [lib/contract.js](lib/contract.js) | 权限决策与任务条件校验 |
| [lib/workflows.js](lib/workflows.js) · [技能包示例](examples/job-apply.skill.json) | 工作流记忆和自定义技能 |
| [使用手册](docs/user-guide.md) · [常见问题](docs/user-guide.md#常见问题) | 配置、截图、工具清单与故障排查 |
