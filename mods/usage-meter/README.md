# usage-meter

**What every model call costs, on screen, for every session on this machine.** It records each call (main thread, subagents, workflow agents) in a local ledger and shows the numbers that matter. It costs no model tokens, and nothing leaves the machine.

![/meter in a terminal: this session, live sessions, the status entry](screenshots/pane-terminal.svg)

<sub>A terminal session, rendered from the Terminal panel's text with `scripts/screenshots/term-to-svg.mjs`.</sub>

## What you see

| Where | What |
|---|---|
| **Status entry** | `44k ctx · $0.02/call · session $0.05 · Oct $2,815 · 5h 22% · 7d 13% · cache 1h`: context, cost per call, the session, the month (of your budget, if set), rate limits, time left on the prompt cache. A field shows only when known. |
| **Band above the prompt** | Only when something needs action: context past the handover line, the cache about to expire on a big context (with the rebuild cost), a rate limit at 80% or more, the month on pace over budget, Fable or effort xhigh/max on the main thread. One toast per crossing; Hide dismisses it until it crosses again. |
| **`/meter` pane** | This session (calls by kind, the engine's cost beside the list-price estimate, cost per call by context size, cache hit, cache TTLs, rate limits), every live session on this machine read from its ledger, and the month by model, repo and day. Refresh, Write report, Close. |

The first session after install says once, in a toast, where to look.

## Commands

| Command | Does |
|---|---|
| `/meter` | Opens the pane. |
| `/meter refresh` | Reads the other sessions' ledgers again. |
| `/meter-report [YYYY-MM]` | Writes Markdown and CSV for the month: spend, tokens, average context, cache hit, subagent and workflow share, commits and lines from `git log`, PRs opened and merged from `gh`, spend per commit and per merged PR. |
| `/meter backfill [YYYY-MM] [--force] [--dry-run] [--wait]` | Builds a ledger for every past session from the transcripts in `<Claude config dir>/projects`, split into main thread, subagents and workflow agents. Run it once after installing. Needs Node 23.6 or later on PATH; runs in the background and toasts the totals (`--wait` answers with them, for `claude -p`). Leaves any ledger with calls alone; `--force` rebuilds only what an earlier backfill wrote. |

## How it counts

- **Ledgers**: `<Claude config dir>/usage-meter/<YYYY-MM>/<session id>.json`, one per session that made a model call, plus `.calls.json` (one compact row per call). Each session writes only its own, so concurrent sessions never collide.
- **Spend** is the list-price equivalent (platform.claude.com pricing, 10-22-26), with the cost the engine reports kept beside it. A resumed session adds the engine's figure from its earlier processes (the engine counts each process from zero).
- **Cache writes** are priced at the TTL in force: for the main thread the `cacheTtl` setting, else `CLAUDE_CODE_PROMPT_CACHE_TTL` or the `promptCacheTtl` setting, else learned from the first idle gap; for subagents and workflow agents `subagentPromptCacheTtl`, else 5m. A backfill prices each write from the transcript's own 1h/5m split.

## Settings

In `/plugin`, usage-meter's configuration:

| Key | Default | Meaning |
|---|---|---|
| `monthlyBudgetUsd` | `0` | List-price budget for the month; 0 shows no budget and no pace alert |
| `handoverTokens` | `150000` | Main-thread context that raises the handover alert |
| `alertPercent` | `80` | A rate-limit window at or above this raises an alert |
| `cacheTtl` | `auto` | Main-thread cache TTL: `auto` reads the settings, then learns; or `5m`, `1h` |
| `cacheAlertTokens` | `100000` | Warn about an expiring cache only above this context |
| `priceOverrides` | empty | JSON per million tokens, keyed by model regex: `{"opus-5-5":{"in":4,"out":20,"read":0.2}}` |
| `ledgerDir`, `reportDir` | empty | Where ledgers and reports go (keep reports outside every repo) |

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install usage-meter@generic-build-tools --scope user
```

The mod is read from `mods/usage-meter/` itself: edit it there and run `/reload-plugins` in a session. It needs a Claude Code new enough for hooks modules (2.1.308 works).

## Limits

- In a terminal the pane opens inline above the prompt, as tall as the screen spares; focus it (click, or ctrl+x tab) and use the arrows to scroll the rest.
- The estimate and the engine's figure can differ by a few percent per session; the cause of larger gaps is open. Quote the engine's figure where it exists.
- Checks after changing the backfill script: `node mods/usage-meter/scripts/backfill.check.mjs`.

Design: `docs/claude-code-integration-10-22-26.md`, section 4.
