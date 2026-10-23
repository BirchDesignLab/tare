# usage-meter

**What every model call costs, on screen, for every session on this machine.** It records each call (main thread, subagents, workflow agents) in a local ledger and shows the numbers that matter. Since 1.2.0 it also guards the prompt cache: a keeper that holds a big idle cache warm while you are likely back, a price tag before a command that rewrites it, a guard before a prompt into a cold one, and a cause for every rebuild. Since 1.3.0: a receipt after each turn, a budget stop for unattended runs, and `/meter ask`. Its only model tokens are the keeper's pings, each priced in the ledger, and `/meter ask`'s Haiku call; nothing leaves the machine but the ledger summary that ask sends to Haiku.

![/meter in a terminal: this session, live sessions, the status entry](screenshots/pane-terminal.svg)

<sub>A terminal session, rendered from the Terminal panel's text with `scripts/screenshots/term-to-svg.mjs`.</sub>

## What you see

| Where | What |
|---|---|
| **Status entry** | `44k ctx · $0.02/call · session $0.05 · Oct $2,815 · 5h 22% · 7d 13% · cache 1h`: context, cost per call, the session, the month (of your budget, if set), rate limits, time left on the prompt cache (`kept` when the keeper will ping). A field shows only when known. |
| **Band above the prompt** | Only when something needs action: context past the handover line (with **Hand off** when the handoff mod is loaded), the cache about to expire on a big context (with the rebuild cost, or when the keeper pings; **Keep warm** and **Let it go**), a rate limit at 80% or more, the month on pace over budget, Fable or effort xhigh/max on the main thread. One toast per crossing; Hide dismisses it until it crosses again. |
| **`/meter` pane** | This session (calls by kind, the engine's cost beside the list-price estimate, cost per call by context size, cache hit, cache TTLs, the keeper's pings and the rebuilds they avoided, rebuilds by cause, rate limits), the **switchboard**: every live session on this machine with its context, warm minutes left or cold, the next call's price now and cold, idle time, the keeper's plan and what it waits on, with **Keep warm** and **Let go** per session; and the month by model, repo and day. Refresh, Write report, Close. |
| **`/meter waste` pane** | The census live, for this session and the month: idle rebuilds, in-TTL rebuilds by cause, the keeper's pings against the rebuilds they avoided, polls, tool errors, carry by tool, priced. |
| **Turn receipts** | One dim line after each main turn: `usage-meter: 7 calls · $0.84 · 2 polls · 1 error` (calls and list-price cost while the turn ran, its subagents' too; poll and errored tool calls; a cache rebuild's price; `stopped: budget`). Never sent to the model; `receipts` turns it off. |
| **Budget stop** | Off by default. With `stopTurnUsd` or `stopTurnCalls` set: once the calls since your last prompt pass it, the running turn ends, a native notification (else a toast) and a transcript line say why, and every turn that starts without a prompt from you (a task notification, a peer's message) ends too, until you send one. |
| **Toasts** | A rebuild inside the TTL that cost $0.50 or more: its likely cause and price. |
| **Asks** | Before `/model`, `/fast`, `/effort` (not on a 5.5 model), `/mcp` or `/reload-plugins` on a warm cache over the alert floor: run it now, after the next `/clear`, or not now. Before a prompt into a cold cache over 200k: send, compact first, hand off instead (with the handoff mod: `/handoff transcript`), or cancel (the prompt goes back in the box). |

The first session after install says once, in a toast, where to look.

## Commands

| Command | Does |
|---|---|
| `/meter` | Opens the pane. |
| `/meter waste` | Opens the waste pane. |
| `/meter ask "<question>"` | Haiku answers from a summary of this and last month's ledgers (days with weekdays, models, kinds, repos, the 40 costliest sessions with polls, errors and rebuilds), with its own price. E.g. `/meter ask "why was Tuesday expensive?"`. |
| `/meter refresh` | Reads the other sessions' ledgers again. |
| `/meter demo <id>` | Fires one surface with sample figures, labelled `(demo)`, changing nothing real: `band-handover`, `band-cache`, `band-limit`, `band-budget`, `ask-price`, `ask-cold`, `toast-rebuild`, `receipt`, `notify`; `off` clears the demo row, no id lists them. |
| `/meter-report [YYYY-MM]` | Writes Markdown and CSV for the month: spend, tokens, average context, cache hit, subagent and workflow share, commits and lines from `git log`, PRs opened and merged from `gh`, spend per commit and per merged PR. |
| `/meter backfill [YYYY-MM] [--force] [--dry-run] [--wait]` | Builds a ledger for every past session from the transcripts in `<Claude config dir>/projects`, split into main thread, subagents and workflow agents. Run it once after installing. Needs Node 23.6 or later on PATH; runs in the background and toasts the totals (`--wait` answers with them, for `claude -p`). Leaves any ledger with calls alone; `--force` rebuilds only what an earlier backfill wrote. |

## How it counts

- **Ledgers**: `<Claude config dir>/usage-meter/<YYYY-MM>/<session id>.json`, one per session that made a model call, plus `.calls.json` (one compact row per call). Each session writes only its own, so concurrent sessions never collide.
- **Spend** is the list-price equivalent (platform.claude.com pricing, 10-22-26), with the cost the engine reports kept beside it. A resumed session adds the engine's figure from its earlier processes (the engine counts each process from zero).
- **The keeper** pings with `$.model.fork`: one tool-less question over the session's own transcript, answered with one word that never enters the conversation. The cache serves it, and the read restarts the cache's TTL clock (checked 10-23-26, `scripts/probes/fork-refresh/`). It pings five minutes before a 1h cache lapses (one minute before a 5m one), only between turns, on contexts over the alert floor, and only when something says you are coming back: background work this session started is still running (subagents, workflow agents, background shells, Monitor), you are typing, a Keep warm, or (1h only) your usual hours, learned from when you prompt, at most `keeperGapPings` per idle gap. At most 24 pings a session a day. A ping that found no cache stops the keeper for that gap.
- **Rebuild causes**: a main call that writes most of a context over 20k again is a rebuild. Its cause is the first that fits: a compaction, an idle gap past the TTL, a model switch, an effort change (not on a 5.5 model), the tools sent changed, the system prompt changed, a resume, else unknown. Priced as the write over a warm read of the same tokens.
- **Waste** is counted as `scripts/analysis/waste-census.mjs` counts it: polls (status reads and sleeps: the calls that asked for them), tool errors (the calls that reacted), carry (each kept tool result read again on every later call, until a compaction). Ledgers from before 1.2.0 and backfilled ones have no waste record; the census covers history.
- **Holds**: Keep warm and Let go are files in `<ledger folder>/keeper/<session id>.json`, so any session's switchboard can set them; each session's keeper obeys its own, and clears it at your next prompt there.
- **Cache writes** are priced at the TTL in force: for the main thread the `cacheTtl` setting, else `CLAUDE_CODE_PROMPT_CACHE_TTL` or the `promptCacheTtl` setting, else learned from the first idle gap; for subagents and workflow agents `subagentPromptCacheTtl`, else 5m. A backfill prices each write from the transcript's own 1h/5m split. A ping's own write is priced at 5m.

## Settings

In `/plugin`, usage-meter's configuration:

| Key | Default | Meaning |
|---|---|---|
| `monthlyBudgetUsd` | `0` | List-price budget for the month; 0 shows no budget and no pace alert |
| `handoverTokens` | `150000` | Main-thread context that raises the handover alert |
| `alertPercent` | `80` | A rate-limit window at or above this raises an alert |
| `cacheTtl` | `auto` | Main-thread cache TTL: `auto` reads the settings, then learns; or `5m`, `1h` |
| `cacheAlertTokens` | `100000` | Warn about an expiring cache only above this context; also the keeper's and the price tags' floor |
| `keeper` | `auto` | `auto` pings as above; `by hand` only on Keep warm; `off` never |
| `keeperGapPings` | `2` | Pings per idle gap at most in your usual hours with nothing running |
| `coldSendTokens` | `200000` | A prompt into a cold cache over this context asks first; 0 turns it off |
| `priceTags` | `true` | Ask, with the price, before a command that rewrites a warm cache |
| `receipts` | `true` | One dim line after each turn |
| `stopTurnUsd` | `0` | Budget stop: list-price spend since your last prompt that ends the turn; 0 is off |
| `stopTurnCalls` | `0` | Budget stop: model calls since your last prompt (subagents count) that end the turn; 0 is off |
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
- The keeper can only ping its own session, and only while its process runs: a desktop session after an app restart has no process until its next prompt (the switchboard shows `keeper off (no process)`). A resumed session has nothing to fork until its first turn.
- In a terminal on the 1h TTL, Claude Code's own idle compaction (2.1.290+) may act before the keeper; turn `idleCompaction` off to let the keeper hold the cache instead.
- The desktop's model picker is no command, so it gets no price tag; its rebuild is still named (`model switch`) afterwards.
- Rebuild causes are likely, not certain: the tools and system prompt are compared as hashes of what the engine rendered for the main thread; a cause the engine keeps to itself reads `unknown`.
- No saving is claimed yet: measure with the census before and after (`scripts/analysis/waste-census.mjs`).
- The budget stop ends the main turn, its running tools with it; a background subagent or shell started earlier may keep spending (counted, not stopped). It counts from the person's last prompt in this process: a reload starts it over.
- A receipt counts the calls made while the turn ran, so a background agent's calls land in whichever turn is running. Keeper pings and `/meter ask` are left out.
- `/meter ask` sees only the ledgers (no transcripts): it answers what, when and where, not which prompt.
- Checks after changing the backfill script: `node mods/usage-meter/scripts/backfill.check.mjs`.

Design: `docs/claude-code-integration-10-22-26.md`, section 4; the cache pack: `docs/ideas-10-23-26.md`, ideas 1, 5, 6 and 8.
