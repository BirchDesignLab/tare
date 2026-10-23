# usage-meter

A Claude Code mod that records every model call of every session on this machine (main thread, subagents, workflow agents) in a local ledger and shows the numbers that matter at a glance. It costs no model tokens, and nothing leaves the machine.

- **Status entry**: `182k ctx · $0.07/call · session $4.10 · Oct $312 of $500 · 5h 41% · cache 3m`. Fields show only when known.
- **Band above the prompt**, only when something needs action: context past the handover line, the cache about to expire on a big context (with the rebuild cost), a rate limit at 80% or more, the month on pace over budget, Fable or xhigh/max effort on the main thread. One toast per crossing; Hide dismisses until it crosses again.
- **`/meter`**: a pane with this session (calls, split main/subagent/workflow, cost per call by context size, cache hit), the live sessions on this machine read from their ledgers, and the month by model, repo and day.
- **`/meter-report [YYYY-MM]`**: Markdown and CSV for the month: spend, tokens, average context, cache hit ratio, subagent and workflow share, commits and lines from `git log`, spend per commit.

Ledgers: `<Claude config dir>/usage-meter/<YYYY-MM>/<session id>.json`, one file per session (plus `.calls.json`, one compact row per call), so concurrent sessions never write the same file.

Spend is the list-price equivalent (platform.claude.com pricing, 10-22-26); the cost the engine reports is kept beside it. Settings live in `/config` under usage-meter: monthly budget, handover line, alert percent, cache TTL (`auto` learns it), price overrides, ledger and report folders.

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install usage-meter@generic-build-tools --scope user
```

The mod is then read from `mods/usage-meter/` itself: edit it there and run `/reload-plugins` in a session.

Design: `docs/claude-code-integration-10-22-26.md`, section 4, in genericBuildTools.
