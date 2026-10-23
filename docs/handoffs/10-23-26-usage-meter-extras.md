# Handoff 10-23-26: phase 3, P3-6 usage-meter extras (usage-meter 1.3.0)

## State

- Branch `master`, no remote, not pushed. One commit: `mods/usage-meter` (1.3.0) and this handoff.
- usage-meter **1.3.0** is read from its folder by the user-scope install: new sessions load it; open sessions keep 1.2.x until `/reload-plugins` (all checks green).
- Checks: `claude plugin test mods/usage-meter` 43 pass (34 old, 9 new in `tests/extras.test.tsx`); `claude plugin validate` passes for the mod and the marketplace; `scripts\typecheck-mod.ps1 mods\usage-meter` clean; `backfill.check.mjs` passes.
- The handover row's **Hand off** (handoff 0.1.0 via 1.2.1) is untouched; its test still passes.
- `mods/lean-gate/scripts/describe-dump/` and `dump-descriptions.ps1` belong to another session (P3-8). This session left them alone.

## What 1.3.0 adds (idea 8)

| Piece | What | Where |
|---|---|---|
| Turn receipts | After each main turn, `$.ui.log` writes one line, e.g. `usage-meter: 7 calls · $0.84 · 2 polls · 1 error`. It counts the calls made while the turn ran (subagents included), their list-price cost, the main thread's poll and errored tool calls, the price of any cache rebuild, and `stopped: budget` when the budget stop ended the turn. Zeros are left out. The model never sees it. Setting `receipts` (default true) | `hooks/extras.ts` `receiptText`; `register.tsx` `receipt`, `turnTally` |
| Budget stop | Settings `stopTurnUsd` and `stopTurnCalls`, both 0 (off) by default. Once the calls since the person's last prompt pass either limit, `$.turn.abort` ends the running main turn, and `$.ui.notify` raises a notification, with a toast as fallback (the desktop has no terminal channel). A transcript line goes out too. Each later turn that starts with no prompt from the person (a task notification, a peer's message) ends at `turn.start`, until the person sends a prompt. Keeper pings do not count | `overBudget`, `stopIfOver`, `sinceInput`, `stoppedFor` |
| `/meter ask "<question>"` | One `$.model.complete` call on `haiku` over a plain-text summary of this month's and last month's ledgers. The summary has days with weekday names, models, loop kinds and repos, the top 3 sessions on each of the last 14 days, and the 40 costliest sessions with their polls, errors and rebuilds. The answer comes back in the command output with its own price | `ledgerSummary`, `ASK_SYSTEM`, `ask` |

The README has these in What you see, Commands, Settings and Limits. The manifest description now says that `/meter ask` sends the summary to Haiku: nothing else leaves the machine.

## Checked live

- Receipt under `claude -p --output-format stream-json` (Haiku, one `git status`): `ui_log` `usage-meter: 2 calls · $0.003 · 1 poll`. The engine reported $0.0026.
- `/meter ask "why was Tuesday expensive?"` under `claude -p`: 377 ledgers, 6k tokens in, about $0.001. It picked 2026-10-20 ($202, 11 sessions), named the top three sessions, said what the ledger cannot attribute, and mentioned 09-29 as the costlier Tuesday. The first version read "Tuesday" as the costliest Tuesday on record. The fix was a rule that a bare weekday means the latest one, plus the per-day top sessions.
- **Not checked live**: the budget stop. Unit tests cover the abort, the single notify, the later unprompted turn and the reset on a prompt. To try it live, set `stopTurnCalls` to about 5 in the plugin's settings and give a multi-step task in a terminal. Also unchecked: the receipt line's look in the desktop and the terminal (dim system row), and which notify channel the desktop uses (probably `no-surface`, so the toast fallback).

## Learned

- `$.ui.log` gets no plugin prefix from the engine (the stream shows `plugin` as a field and the text as given), so the receipt carries `usage-meter: ` itself.
- `UiNotifyResult.channel` lists terminal channels only (`iterm2`, `kitty`, `ghostty`, `terminal_bell`). A desktop session probably answers `isSent: false`, so a mod that must be seen needs a toast fallback.
- `FsEntry` in a test mock needs `size`, `mtimeMs` and `isLink`; the type-check catches that, `plugin test` does not.
- A Haiku answer over a summary is only as good as the summary's slices. Ask it date questions with weekday names and recent per-day detail, or it goes for all-time extremes.
- Process slip: the second ask fix was made in `mods/usage-meter` directly, not the scratch copy. Checks ran right after and were green. Next time, edit the scratch copy first, even for small fixes.

## Measured

No saving is claimed. These pieces are feedback and insurance, not a lever. The census baselines from the cache-pack and handoff-autopilot handoffs still stand. Receipts make in-session polls and errors visible, so the wrap-up's census re-run can compare poll and error counts in the weeks after 1.3.0.

## Open

1. `/reload-plugins` in open sessions (they keep 1.2.x).
2. A live budget-stop check (above), and the receipt and toast in the desktop.
3. From earlier handoffs: handoff 0.1.0 install (needs the user's go-ahead), desktop eye checks for the cache band and switchboard, handoff's icon.
4. The idea 8 v0.2 list that is still open: engine against estimate (24% gap on one session), the subagent TTL.

## Next resume prompt (phase 3 wrap-up)

Watch mode (idea 14) is built only if the user asks for it. In that case, write the P3-11 prompt from `docs/ideas-10-23-26.md` idea 14 instead. Otherwise:

```
Continue genericBuildTools: phase 3 wrap-up. Read docs/handoffs/10-23-26-usage-meter-extras.md, docs/handoffs/10-23-26-handoff-autopilot.md, docs/handoffs/10-23-26-cache-pack.md and the other phase 3 handoffs in docs/handoffs/ (radar, tiering extras, papercut, shadow-undo, coach, lean extras, inbox), and docs/handoffs/10-23-26-ideas.md (the roadmap). Re-run the census against the baselines: node scripts/analysis/waste-census.mjs --since 2026-10-01 (cache-pack baseline: idle-gap rebuilds 319 $826; in-TTL prefix changed 141 $507; polls $1,104; tool errors 1,714 $237) and node scripts/probes/handoff-fork/context-bands.mjs --since 2026-08-01 (300k+ share by week; 10-19: 42.8%). Compare only the weeks after each mod went live, and claim a saving only where the numbers show one. List what is installed at user scope against what is built (claude plugin list), and what is still open across the handoffs (installs waiting on the user's go-ahead, desktop eye checks, icons). Write one summary handoff, docs/handoffs/<MM-DD-YY>-phase-3-wrap-up.md: per mod, version, installed or not, checked live or not, measured result; the open list ranked; and the placement session's resume prompt (where each mod shows: status entry, band, pane, toast; the desktop footer truncates three status entries). Touch only your own paths, git add only them, commit, and don't push.
```
