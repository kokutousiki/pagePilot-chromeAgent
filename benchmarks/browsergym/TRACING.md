# PagePilot detailed traces

The benchmark runner writes a per-episode trace by default (`--trace on`).
The trace is flushed after every record, so it survives `timeout`/SIGKILL.

## Layout

```text
<run>/
├── episodes.jsonl
├── traces/
│   └── pagepilot__<task>__r1/
│       ├── episode.json
│       └── steps.jsonl
└── screenshots/pagepilot__<task>__r1/
    ├── step-001.png
    └── final.png
```

## `episode.json`

Task id, intent, category/module, policies, model, base URL, guard mode,
`suitecrm_context`, max steps, temperature, max tokens, and the full CLI args
(API key excluded).

## `steps.jsonl`

One JSON object per line, in four phases:

| phase | contents |
| --- | --- |
| `step_start` | URL, goal, focused bid, last action/error, chat messages, policies, AXTree text, page text |
| `before_env` | source (`llm` / `deterministic_create` / `deterministic_read`), model action, final action, stale-bid note, guard note, full prompt messages, raw LLM attempts (response, usage, latency, finish reason, parse/API error), observation |
| `after_env` | URL, reward, success, terminated/truncated, last action error, page text, safety report |
| `end` / `error` | final steps, success, CuP, violations, final URL/text, duration, error/traceback |

Default truncation limits:

- AXTree: 20,000 chars (`--trace-axtree-chars`)
- page text: 8,000 chars (`--trace-page-chars`)
- each prompt/response: 40,000 chars (`--trace-prompt-chars`)

## Summarize a run

```bash
/root/ST-WebAgentBench/.venv/bin/python \
  /root/bench/summarize_pagepilot_traces.py \
  --run-dir /root/bench/runs/pagepilot-170-3shard-on
```

Writes:

- `trace_summary.json` — per episode: sources, noop count, prompt/response chars,
  parse/API errors, guard notes, actions, URLs, outcome.
- `trace_failures.csv` — one row per failed episode, ready for sorting by
  category/source/error.

## Useful greps

```bash
# API/parse failures
grep -h '"parse_error"' traces/*/steps.jsonl | grep -v 'null'

# guard interventions
grep -h '"guard_note"' traces/*/steps.jsonl | grep -v 'null'

# repeated noop episodes
grep -l '"stop_reason": "repeated_noop"' episodes.jsonl
```
