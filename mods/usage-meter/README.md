# usage-meter

A Claude Code mod that records every model call of every session on this machine (main thread, subagents, workflow agents) in a local ledger and shows the numbers that matter at a glance. It costs no model tokens, and nothing leaves the machine.

- **Status entry**: `182k ctx · $0.07/call · session $4.10 · Oct $312 of $500 · 5h 41% · cache 3m`. Fields show only when known.
- **Band above the prompt**, only when something needs action: context past the handover line, the cache about to expire on a big context (with the rebuild cost), a rate limit at 80% or more, the month on pace over budget, Fable or xhigh/max effort on the main thread. One toast per crossing; Hide dismisses until it crosses again.
- **`/meter`**: a pane with this session (calls, split main/subagent/workflow, the engine's cost beside the list-price estimate and how far apart they are, cost per call by context size, cache hit, the main and agent cache TTLs), the live sessions on this machine read from their ledgers (engine versus estimate on each), and the month by model, repo and day.
- **`/meter-report [YYYY-MM]`**: Markdown and CSV for the month: spend, tokens, average context, cache hit ratio, subagent and workflow share, commits and lines from `git log`, spend per commit, PRs opened and merged from `gh` (repos with a remote, `gh` signed in), spend per merged PR.
- **`/meter backfill [YYYY-MM] [--force] [--dry-run] [--wait]`**: builds a ledger for every past session from the transcripts in `<Claude config dir>/projects`, split into main thread, subagents and workflow agents the way `scripts/analysis/session-costs.mjs` does. Runs `scripts/backfill.mjs` with Node 23.6 or later from PATH, in the background; a toast gives the totals (`--wait` answers with them instead, for `claude -p`). A session that already has a ledger with calls is left alone, so run it once after installing; `--force` rebuilds only ledgers an earlier backfill wrote. A month limits it to sessions with calls in that month. A session that was running when the mod was installed keeps its partial live ledger.

Ledgers: `<Claude config dir>/usage-meter/<YYYY-MM>/<session id>.json`, one file per session that made a model call (plus `.calls.json`, one compact row per call), so concurrent sessions never write the same file.

Spend is the list-price equivalent (platform.claude.com pricing, 10-22-26); the cost the engine reports is kept beside it. Cache writes are priced at the TTL in force: for the main thread the `cacheTtl` option, else `CLAUDE_CODE_PROMPT_CACHE_TTL` or the `promptCacheTtl` setting, else learned from the first idle gap; for subagents and workflow agents the `subagentPromptCacheTtl` setting, else 5m. A backfill prices each write from the transcript's own 1h/5m split. Settings live in `/config` under usage-meter: monthly budget, handover line, alert percent, cache TTL (`auto` reads the settings, then learns), price overrides, ledger and report folders.

Check the backfill script after changing it: `node mods/usage-meter/scripts/backfill.check.mjs`.

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install usage-meter@generic-build-tools --scope user
```

The mod is then read from `mods/usage-meter/` itself: edit it there and run `/reload-plugins` in a session.

Design: `docs/claude-code-integration-10-22-26.md`, section 4, in genericBuildTools.
