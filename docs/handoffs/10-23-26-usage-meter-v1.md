# Handoff 10-23-26: usage-meter v1 (phase 1, P1-A)

## State

- usage-meter is **1.0.0** in `mods/usage-meter`, installed at user scope from the `generic-build-tools` folder marketplace (read from the folder itself). Sessions that were already open run the old module until `/reload-plugins`; new sessions load v1.
- Checks: `claude plugin test` 18 pass, `claude plugin validate` passes, `scripts/typecheck-mod.ps1 mods/usage-meter` clean, `node mods/usage-meter/scripts/backfill.check.mjs` passes.
- The real backfill has run once on this machine: 328 sessions, 139,126 calls, $14,066 list-price, 19 s. Ledgers now go back to July (`~/.claude/usage-meter/2026-07` to `2026-10`, about 2.7 MB).

## What v1 added (the v0.2 list)

| Item | Where | How |
|---|---|---|
| `/meter backfill [YYYY-MM] [--force] [--dry-run] [--wait]` | `scripts/backfill.mjs`, `register.tsx` `backfill` | A Node script the mod runs with `$.process.run` (10 min cap). It imports the mod's own `ledger.ts` and `pricing.ts` (Node 24 strips the types; a `registerHooks` resolve hook adds the `.ts` the mod's extensionless imports leave out), so a backfilled ledger is built by the same `applyStep` as a live one. Split as session-costs.mjs: `<id>.jsonl` main, `<id>/subagents/agent-*.jsonl` subagent (type from `.meta.json`), `<id>/subagents/workflows/wf_*/agent-*.jsonl` workflow. Leaves any ledger with calls alone; `--force` rebuilds only `source: 'backfill'` ones. Needs Node 23.6+ on PATH (checked first). Without `--wait` it runs on a timer and toasts the totals |
| PR counts in `/meter-report` | `register.tsx` `prOutput`, `report.ts` | Per repo with a remote: `gh pr list --author @me --state all --search created:<month range>` and `merged:<range>`, `--json number`. Summary rows "PRs opened / merged" and "Spend per merged PR", a repo column, a note per repo without counts |
| Engine versus estimate | `format.ts` `versus` | "cost: engine $X · est. $Y (est. N% above/below)" in This session and on every live-session row (`LiveRow.engineCost`, `estCost`; older month views fall back to `cost`) |
| Subagent cache TTL from settings | `register.tsx` `readSettingsTtl` | At start: `subagentPromptCacheTtl` (else 5m) prices every non-main call; `CLAUDE_CODE_PROMPT_CACHE_TTL` or `promptCacheTtl` set the main TTL when the `cacheTtl` option is `auto`, ahead of the learned one. Pane: "cache TTL main 1h (settings) · ... · agents 5m (default)" |
| No ledger for a session with no calls | `register.tsx` `flush` | `flush` writes nothing while `totals.calls` is 0 |

Also: `callCost` takes the transcript's 1h part of a cache write (`cw1h`); the backfill prices each write from the transcript's own 1h/5m split, live calls still from the TTL in force (the engine's `TurnUsage` has no split).

## Verified live (10-23-26, fresh `claude -p` sessions from PowerShell)

1. `/meter refresh` in a fresh session: answered by the mod, 0 turns, **no ledger file** for that session id.
2. A session that made a model call: ledger and `.calls.json` written.
3. `/meter backfill --dry-run --wait`, then `--wait`: 328 written; a second run wrote 0 and kept 345.
4. `/meter-report`: "PRs opened / merged (yours, gh) | 174 / 173 (2 of 3 repos)"; genericBuildTools has no remote, noted. October: $55.4 list-price estimate against $79.0 the engine reported for the same 17 live sessions. That gap is what the new pane line shows per session; the cause is not found yet (subagent costs in the engine figure? TTL?).
5. **Not checked by eye**: the pane's engine-versus-estimate line and the TTL row in the desktop and the terminal (`/meter` in an interactive session). Unit-tested only. Git Bash rewrites `/meter ...` in `claude -p` into a path: run those from PowerShell.

## Learned

- `$.settings.read({ key })` resolves the key's value (`unknown`); a test answers `on('settings.read', () => ({ value: { key: value } }))`.
- A test that calls `$.session.end` must answer it: `on('session.end', (_, e) => ({ sessionId: e.sessionId }))`, input `{ sessionId, reason, resume: { id } }`.
- `$.plugin.root` is the mod folder; `$.process.run` takes `cwd` and at most 600,000 ms.
- In Git Bash, a quoted heredoc still mangled `\\` in TypeScript test strings once; edit such files with the Edit tool.

## Next steps

1. Open `/meter` in a fresh interactive session (desktop and terminal) and look at the "cost: engine ... · est. ..." row, the live rows and the TTL row.
2. `/reload-plugins` in sessions that were open before v1, so they stop writing empty ledgers.
3. At work: `/meter backfill` once after installing (Node 23.6+ on PATH); `gh auth status` for PR counts.
4. Phase 2 polishes the pane and README; phase 3 (P3-1 cache pack, P3-6 extras) builds on this ledger. Find why the estimate runs 30% under the engine on live sessions before any cost claim from the pane.

## Resume prompt

```
Continue genericBuildTools: usage-meter v1 is done (docs/handoffs/10-23-26-usage-meter-v1.md). Check its next step 1 by eye, then go on with phase 2 per docs/handoffs/10-23-26-ideas.md once every phase 1 session has handed off.
```
