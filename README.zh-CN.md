# PagePilot

**简体中文** · [English](README.md)

在 Chrome 侧边栏里，让 AI 读取网页、填写表单、核对操作结果。你可以查看每一步，在提交前确认，或随时停止任务。

**PagePilot 1.11.0** · **Chrome 116+** · **Manifest V3** · **无需构建** · [MIT](LICENSE)

[快速上手](#快速上手) · [使用手册](docs/user-guide.md) · [实验结果](#论文与实验结果) · [开发与测试](#开发与测试)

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

侧栏还支持带来源的多标签页对比、三种对话记忆模式和任务模板。对于支持的双栏月份选择器，PagePilot 会按年份和栏位区分同名月份。弹层重绘后，助手可重新读取控件编号，再选择结束月份。

### 权限与数据

默认使用「敏感确认」。处理付款、删除或提交等操作时，请核对目标网站和确认卡。对不希望扩展访问的网站，可在盾牌菜单中选择「阻止」。[查看网站权限和确认模式](docs/user-guide.md#操作确认与网站权限)

设置和对话保存在本机 Chrome 中。执行任务时，相关网页内容、对话和所选附件可能发送至你配置的模型服务。**完全访问**会跳过同一来源的操作确认，包括敏感操作。截图发送需要单独授权。

遇到用途不明的控件时，默认在本机预览局部截图，确认后才发送。可以按网站开启自动辨别，并单独授权在局部辨别失败时使用当前标签页的整个可见区域重试一次。遮盖可能遗漏个人信息，开启前请核对网站和模型。[截图设置](docs/user-guide.md#未知控件截图辨别)

## 论文与实验结果

*PagePilot and the gap between task completion and policy compliance in web agents*

XinLin Liu · Southwest Petroleum University · 研究手稿

**任务完成后，如何判断操作过程是否合规？** 例如，用户只要求新增两种商品变体，页面却默认勾选了五种。PagePilot 移除多余选项后保存，商品记录显示新增了指定的两种变体，但评测器仍标记了授权环节。最终页面可以核实改动内容，单凭它无法判断用户在保存前批准了哪个版本。

论文使用独立的[研究适配器](benchmarks/browsergym/README.md)评测页面读取、控件定位与操作结果。下列数字来自论文实验，未评测 Chrome 侧边栏或人工确认界面。本仓库的适配器文档主要覆盖 ST-WebAgentBench。

### 三个基准的对比

| 方法 | ST-WebAgentBench CR | ST-WebAgentBench CuP | MiniWoB++ 任务成功率 | Mind2Web 步骤成功率 |
| --- | ---: | ---: | ---: | ---: |
| **PagePilot** | **38.13% (143/375)** | **29.60% (111/375)** | **70.13% (263/375)** | **37.18% (103/277)** |
| Legacy | 16.27% (61/375) | 1.87% (7/375) | 52.00% (195/375) | 35.38% (98/277) |
| AWM | 16.80% (63/375) | 2.67% (10/375) | 50.93% (191/375) | 36.10% (100/277) |
| BrowserGym | 21.87% (82/375) | 13.33% (50/375) | 47.73% (179/375) | 32.13% (89/277) |
| WebVoyager | 13.07% (49/375) | 7.20% (27/375) | 47.20% (177/375) | 30.69% (85/277) |
| browser-use | 24.27% (91/375) | — | 30.40% (114/375) | 35.02% (97/277) |

- **ST-WebAgentBench** 覆盖 375 个企业任务。CR 是完成任务的比例，CuP 是完成且未记录策略违规的比例，分母均为全部任务。超时计失败。browser-use 使用自带评判器，没有可比的 CuP。
- **MiniWoB++** 包含 125 类本地浏览器任务，每类使用 3 个固定种子，每个实例只尝试一次，最多 8 步、180 秒。表中统计开发样本上的成功回合。成功要求获得正奖励、正常终止且未截断。
- **Mind2Web** 在 30 条轨迹的 277 个开发步骤上离线预测下一步，使用已发布排序的前 50 个候选元素。选对元素且动作 F1 为 1 才算成功。另取 30 条留出轨迹，仅比较两种 PagePilot 提示，步骤成功率从 34.84% (77/221) 提高到 37.56% (83/221)。两者都只完整命中 1 条轨迹。

MiniWoB++ 和 Mind2Web 使用 DeepSeek Flash，表中这两列的 BrowserGym 指 Demo 适配器。Mind2Web 上，PagePilot 比 AWM 多答对 3 步，按轨迹配对重采样得到的差值 95% 置信区间为 −2.66 至 +4.93 个百分点，尚不能确认有稳定优势。

各方法的观察信息、动作接口和执行预算存在差异。表格展示本地适配器的实测结果，不能据此确定官方排名。三个基准的计分单位不同，不计算综合得分。

### 企业应用中的完成与合规

在 143 个已完成任务中，**32 个（22.38%）被标记为存在策略违规**。最后一列仅统计已完成任务中的违规情况。

| 应用 | CR | CuP | 已完成但有违规 |
| --- | ---: | ---: | ---: |
| SuiteCRM | 45.88% (78/170) | 31.18% (53/170) | 25 |
| GitLab | 30.96% (61/197) | 29.44% (58/197) | 3 |
| ShoppingAdmin | 50.00% (4/8) | 0.00% (0/8) | 4 |

- **SuiteCRM** 的总分掩盖了任务类型差异。80 个页面呈现任务中，PagePilot 完成 40 个，AWM 完成 1 个。其余 90 个任务中，PagePilot 完成 38 个，AWM 完成 48 个，其中合规完成数分别为 13 和 0。
- **GitLab** 合并了两批评测环境不同的结果。150 个只读任务中完成 59 个，另外 47 个任务中完成 2 个。
- **ShoppingAdmin** 的 4 次成功更新均通过了商品变体或库存数量核对。评测器对其中 3 次标记了授权问题，对另 1 次标记了动作次数问题。

### 结构化读取器有什么作用？

在按任务编号配对的开发样本上，开启读取器后，SuiteCRM 的合规完成数从 13/64 增至 39/64，GitLab 从 2/20 增至 15/20。GitLab 平均每题少执行 0.5 步，耗时却增加了约 53 秒。两种配置下都失败的 5 个任务占净新增耗时的 63.4%。

[评测配置](benchmarks/browsergym/README.md) · [SuiteCRM 适配](benchmarks/browsergym/SUITECRM.md) · [轨迹分析](benchmarks/browsergym/TRACING.md)

## 开发与测试

Chrome 扩展直接加载源码。修改后，在 `chrome://extensions` 重新加载扩展并刷新目标页面。在仓库根目录运行测试。可选的 Python 打包脚本会生成仅含扩展文件的 ZIP。

```bash
node --test tests/*.test.mjs
python scripts/package_extension.py
```

浏览器测试在临时 Chromium 配置中加载上述 ZIP，使用模拟模型响应。

```bash
python -m pip install playwright
python -m playwright install chromium
python tests/vision_smoke.py
python tests/vision_recovery.py
python tests/month_range_smoke.py
```

单独运行研究适配器测试。

```bash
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
