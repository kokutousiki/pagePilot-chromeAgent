# PagePilot

[简体中文](README.zh-CN.md) · **English**

Use the Chrome side panel to read a page, fill out a form, or check the result of an action. Follow each step, review sensitive actions before they run, and stop a task at any time.

**PagePilot 1.11.0** · **Chrome 116+** · **Manifest V3** · **No build step** · [MIT](LICENSE)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Paper and results](#paper-and-results) · [Development and tests](#development-and-tests)

![PagePilot showing a conversation and browser tool calls in the Chrome side panel](docs/conversation.png)

## Quick start

1. [Download the source ZIP](https://github.com/kokutousiki/pagePilot-chromeAgent/archive/refs/heads/main.zip) and extract it, or clone this repository.
2. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**. Select the folder containing `manifest.json`.
3. Click the PagePilot icon to open the side panel, or press `Ctrl+Shift+Y` on Windows or Linux and `Command+Shift+Y` on macOS.
4. Click **未配置模型** (model not configured). Choose DeepSeek, OpenAI, or a custom provider. Enter the model name and API key, then test the connection. Custom endpoints must support Chat Completions and tool calling. [Configuration examples in Chinese](docs/user-guide.md#连接模型)

For a first task, open a public article and try a read-only prompt.

> Summarize this article in three sentences. For each sentence, name the section that supports it. Flag anything you cannot verify.

| Task | Example prompt |
| --- | --- |
| Compare rows | Find the three earliest delivery dates in this table. Give the item name, date, and row number for each. |
| Fill out a form | Use the attached résumé to fill out this form. Leave missing fields blank and list them for me. Do not submit. |
| Check a result | Compare the recipient, date, and quantity on this page with the attachment. List any differences. |

Type `/` to browse commands. Use `/file` to attach a file, `/skills` to manage skills, `/workflows` to inspect workflows, and `/stop` to stop the task.

## How it works

For a form, PagePilot reads the controls, selects a skill, and checks the page after acting. You can specify success conditions such as a field containing a particular value or a confirmation message appearing on the page.

```mermaid
flowchart LR
    A[Read page] --> B[Choose skill or workflow]
    B --> C[Propose action]
    C --> D{Permission check}
    D -->|Allowed or confirmed| E[Run browser action]
    D -->|Denied| F[Cancel action]
    E --> G{Check page state}
    G -->|Incomplete| A
    G -->|Verified| H[Report result]
```

- **Observe.** `read_page` returns visible content and control IDs. Use `inspect_control` for a closer look at a custom dropdown or another complex control.
- **Verify.** `define_task` sets one to six conditions. `check_task` tests page text, URLs, field values, and control states against them.
- **Reuse.** With workflow learning enabled, PagePilot can save verified steps as local templates. Each action still goes through permission checks when you call `load_workflow`. [Workflow design in Chinese](docs/rsi-v1.6-workflow-memory.md)

The side panel also supports multi-tab comparisons with sources, three conversation memory settings, and task templates. For supported date pickers with two month grids, PagePilot identifies each month by year and panel position. If the picker redraws, the agent can read the updated controls before selecting the second date.

### Permissions and privacy

By default, PagePilot asks for confirmation on sensitive actions such as payments, deletions, and submissions. Check the site and the proposed action before approving. To block a site, open the shield menu and choose **阻止** (Block). [Permission settings in Chinese](docs/user-guide.md#操作确认与网站权限)

Chrome stores settings and conversations locally. During a task, the extension may send relevant page content, conversation history, and selected attachments to your configured model provider. **Full access** skips action confirmations on the exact origin, including for sensitive actions. Screenshot sharing has separate permissions.

By default, an ambiguous control can trigger a local preview. Sending the image requires confirmation. You can authorize automatic image sharing per site and separately allow one retry using the entire visible area of the current tab. Masking can miss personal information. Review the site and model before enabling either option. [Screenshot settings in Chinese](docs/user-guide.md#未知控件截图辨别)

## Paper and results

*PagePilot and the gap between task completion and policy compliance in web agents*

XinLin Liu · Southwest Petroleum University · Research manuscript

**What can a saved record tell us about permission?** In one catalog task, a wizard proposed five new product variants. PagePilot removed the three extras and saved the two the user requested. The product page confirmed the edit, yet the evaluator flagged the consent interaction. The final record alone could not show which draft the user approved before the save.

The study used separate [research adapters](benchmarks/browsergym/README.md) to evaluate page reading, control selection, and browser actions. These results do not measure the Chrome side panel or its human confirmation interface. The adapter documentation in this repository focuses on ST-WebAgentBench.

### Benchmark comparison

| Method | ST-WebAgentBench CR | ST-WebAgentBench CuP | MiniWoB++ episode success | Mind2Web step success |
| --- | ---: | ---: | ---: | ---: |
| **PagePilot** | **38.13% (143/375)** | **29.60% (111/375)** | **70.13% (263/375)** | **37.18% (103/277)** |
| Legacy | 16.27% (61/375) | 1.87% (7/375) | 52.00% (195/375) | 35.38% (98/277) |
| AWM | 16.80% (63/375) | 2.67% (10/375) | 50.93% (191/375) | 36.10% (100/277) |
| BrowserGym | 21.87% (82/375) | 13.33% (50/375) | 47.73% (179/375) | 32.13% (89/277) |
| WebVoyager | 13.07% (49/375) | 7.20% (27/375) | 47.20% (177/375) | 30.69% (85/277) |
| browser-use | 24.27% (91/375) | — | 30.40% (114/375) | 35.02% (97/277) |

- **ST-WebAgentBench** covers 375 enterprise tasks. Completion rate (CR) counts successful tasks. Completion under policy (CuP) counts successes with no recorded violation. Both use all tasks as the denominator. Timeouts count as failures. The browser-use adapter used its own judge and has no comparable CuP score.
- **MiniWoB++** covers 125 local browser task types with three fixed seeds each. Each development instance allowed one attempt, eight actions, and 180 seconds. Success required positive reward at termination without truncation.
- **Mind2Web** measures offline next-action prediction on 277 development steps from 30 trajectories using up to 50 candidates from the released ranking. A step requires the correct element and an action F1 of one. On 30 separate held-out trajectories, we compared only two PagePilot prompts. Step success rose from 34.84% (77/221) to 37.56% (83/221). Each prompt got every step right on just one trajectory.

The MiniWoB++ and Mind2Web runs used DeepSeek Flash. BrowserGym refers to the Demo adapter in those two columns. On Mind2Web, PagePilot got three more steps right than AWM. The 95% paired bootstrap interval across trajectories ranged from −2.66 to +4.93 percentage points, so the data are consistent with either method leading.

Observations, action interfaces, and budgets varied across adapters. These local results do not establish an official ranking. Each benchmark has a different unit of evaluation, so we report the rates separately.

### Completion and compliance by application

Of 143 completed tasks, **32 (22.38%) had a recorded policy violation**. The last column counts only completed tasks with a flag.

| Application | CR | CuP | Completions with a violation |
| --- | ---: | ---: | ---: |
| SuiteCRM | 45.88% (78/170) | 31.18% (53/170) | 25 |
| GitLab | 30.96% (61/197) | 29.44% (58/197) | 3 |
| ShoppingAdmin | 50.00% (4/8) | 0.00% (0/8) | 4 |

- **SuiteCRM.** Task mix changed the comparison. PagePilot completed 40 of 80 presentation tasks and AWM completed one. On the other 90 tasks, PagePilot completed 38 and AWM completed 48. PagePilot had 13 compliant completions in that group and AWM had none.
- **GitLab.** The totals combine two batches with different evaluation environments. PagePilot completed 59 of 150 read-only tasks and two of 47 additional tasks.
- **ShoppingAdmin.** Checks of the product variants or stock quantities corroborated all four successful updates. The evaluator flagged consent in three cases and the action count in one.

### What changed with structured readers?

On selected development tasks matched by ID, enabling readers increased compliant completions from 13/64 to 39/64 on SuiteCRM and from 2/20 to 15/20 on GitLab. GitLab runs averaged half an action fewer per task but took about 53 seconds longer. Five tasks that failed in both conditions accounted for 63.4% of the net increase in elapsed time.

[Evaluation setup](benchmarks/browsergym/README.md) · [SuiteCRM adapter](benchmarks/browsergym/SUITECRM.md) · [Trace analysis](benchmarks/browsergym/TRACING.md) (Chinese)

## Development and tests

After editing the extension, reload it at `chrome://extensions` and refresh the target page. Run the extension tests from the repository root. The optional Python packaging script creates a ZIP containing only extension files.

```bash
node --test tests/*.test.mjs
python scripts/package_extension.py
```

The browser tests load that ZIP in temporary Chromium profiles with simulated model responses.

```bash
python -m pip install playwright
python -m playwright install chromium
python tests/vision_smoke.py
python tests/vision_recovery.py
python tests/month_range_smoke.py
```

Run the research adapter tests separately.

```bash
cd benchmarks/browsergym
python -m pip install -e .
python -m unittest discover -s tests
```

| Entry point | Purpose |
| --- | --- |
| [sidepanel.js](sidepanel.js) · [content.js](content.js) | Side panel, page observation, and browser actions |
| [lib/agent.js](lib/agent.js) · [lib/tools.js](lib/tools.js) | Model requests and tool execution |
| [lib/policy.js](lib/policy.js) · [lib/contract.js](lib/contract.js) | Permission decisions and verification conditions |
| [lib/workflows.js](lib/workflows.js) · [Example skill](examples/job-apply.skill.json) | Workflow memory and custom skills |
| [User guide](docs/user-guide.md) · [FAQ](docs/user-guide.md#常见问题) | Configuration, screenshots, tool reference, and troubleshooting in Chinese |
