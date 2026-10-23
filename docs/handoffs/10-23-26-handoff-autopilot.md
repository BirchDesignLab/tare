# Handoff 10-23-26: phase 3, P3-2 handoff autopilot (handoff 0.1.0, usage-meter 1.2.1)

## State

- Branch `master`, no remote, not pushed. Commit `bbacc26`: `mods/handoff` (new), `mods/usage-meter` (1.2.1), `scripts/probes/handoff-fork/`, the marketplace entry; then this handoff.
- **handoff 0.1.0 is not installed.** The marketplace lists it; install waits for the user's go-ahead in this session. After install, lean-gate hides it until `/lean on handoff all`.
- usage-meter **1.2.1** is read from its folder by the user-scope install: new sessions load it (a live terminal session already showed `Hand off Hide` on the handover row); open sessions keep 1.2.0 until `/reload-plugins`.
- Checks: `claude plugin test mods/handoff` 9 pass; `mods/usage-meter` 34 pass (33 old, 1 new); `claude plugin validate` passes for both and the marketplace; `scripts\typecheck-mod.ps1` clean for both; usage-meter's `backfill.check.mjs` passes. handoff has no icon yet (validate's one warning: `scripts/icons/make-icons.mjs` was outside this session's paths).
- `mods/lean-gate/scripts/describe-dump/` and `dump-descriptions.ps1` are another session's (P3-8), untouched.

## Check 3: fork handoff at 300k against the hand-written one (passed)

`scripts/probes/handoff-fork/RESULTS.md`. The polish session (`1e2e2252`) wrote its handoff at 300k; `truncate.mjs` copied its transcript up to just before that Write (new id `bd4896fb-b000-4db5-b474-2b6fd6f9a207`, left in `~/.claude/projects/C--git-genericBuildTools/` for re-tests). Resumed with one turn, then a probe fork.

| Call | Read | Wrote | Out | Cost |
|---|---|---|---|---|
| The resumed turn (the session's own context was cold) | 56k | 246k | 4 | ~$1.98 |
| Fork handoff, 41 s | 289k | 13k | 4,551 | ~$0.26 |
| Hand-written Write call, original session | 296k | 4k | 4,258 | ~$0.18 (+3 earlier calls of that turn) |

Same facts; the fork was more exact on commit state, missed a "Conventions" section (the prompt now asks for one).

## What was built

| Piece | What | Where |
|---|---|---|
| `/handoff` | Fork while warm (this process ran a main turn, last one within TTL less a minute), else transcript. Prompt: the repo's sections plus the newest file in `docs/handoffs/` as a sample; first line `<!-- file: MM-DD-YY-slug -->`; `{{HANDOFF}}` in the resume prompt becomes the saved path; taken names get `-2`. Answers at once, writes from a timer | `hooks/register.tsx` `writeHandoff`, `hooks/text.ts` `forkPrompt`, `parseReply` |
| Transcript path | `$.session.messages()` condensed (results cut to 600 chars, head fifth + latest within 360k chars) to one `$.model.complete` on the session's model (`transcriptModel`) | `viaTranscript`, `entriesOf`, `fit` |
| Review pane | Path, `written from the cache (read 289k, wrote 13k) · 5k out · about $0.26 · 41 s · model`, Start fresh, Write again (same file), Close, the Markdown | `ui.render` Pane `handoff` |
| Start fresh | `$.command.run('clear')` then `$.prompt.fill(resume prompt)` | `startFresh` |
| File-backed compaction | `session.compact` adds `COMPACT_GUIDE` to instructions; saves summary + span to `<config>/handoff/compactions/<session>/<time>.md`; registers `recall` then (or at start when spans exist), so it costs nothing before | `spanText`, `registerRecall` |
| `mcp__handoff__recall` | Word and phrase scoring over saved entries (summary skipped), top N passages of 1,500 chars, oldest first | `search` |
| Cold-resume offer | `classic.SessionStart` resume with `prompt_cache_likely_expired` over 150k: a toast with the engine's rebuild estimate and `/handoff` | `register.tsx` |
| usage-meter 1.2.1 | While `/handoff` is listed (`$.command.list`, cached a minute): the handover row gets **Hand off** + Hide (one band, no second alert); the cold-send ask gets **Hand off instead** (prompt back in the box, `/handoff transcript` runs) | `hasHandoff`, `ACTION_LABELS`, `coldSend` |
| Baseline | `context-bands.mjs`: main-thread calls and cost by context band per week; `baseline-10-23-26.txt` | `scripts/probes/handoff-fork/` |

## Checked live

- Fork path end to end under `claude -p --input-format stream-json` in a scratch repo (a turn, then `/handoff`): `live-fork-handoff.md`, name and path filled in, accurate.
- Transcript path and the pane in an interactive terminal (Terminal panel, `--plugin-dir`, resumed `bd4896fb`): 53k tokens in, 6k out, about $0.17 on Sonnet 5.5, 36 s; the pane drew path, via line, buttons and the handoff (`live-transcript-handoff.md`). Test files removed from `docs/handoffs/`.
- `/compact` under `-p`: span file saved, the summary ended with the recall line; `recall` answered on the resumed session.
- **Not checked**: Start fresh pressed for real (unit-tested: clear, then fill); the desktop (pane, Hand off button, the cold-send option); the cold-resume toast live (unit-tested); the fork path in the desktop app.

## Learned

- `$.ui.open` from a timer is "unasked": the terminal places it only at 144+ columns (110 once asked). Open the pane inside the command or press hook, then fill it from the timer.
- A fork after a resume needs one completed main turn (`nothing-to-fork` before). A cold resume therefore hands off from the transcript, which is the cheap path anyway (53k in vs a 300k rewrite).
- The engine hands hooks Windows paths with backslashes (`fs.list`, `fs.read`): normalise in test mocks.
- The test kit's `$.session.compact()` passes no `messages`: a hook that rewrites the input with `{ ...e, instructions }` fails there ("messages that are not a list"). Guard on `Array.isArray(e.messages)` and test the file text as a pure function.
- A tool a mod registers at run time is not in the laid MCP types: a `tool.call` matcher on its name does not type-check. Match by `String(e.tool)` in an unmatched hook with `.catch`.
- `$.tool.call` input for an MCP tool in a test: cast through `Parameters<typeof $.tool.call>[0]`.
- Git Bash turns `/compact` in `claude -p "/compact"` into a path: `MSYS_NO_PATHCONV=1`. The trust dialog blocks `claude` in a new folder from the Terminal panel; run in a trusted repo.
- The Bash tool ate backslashes in heredocs and Python strings again (`\\/`, `\\n`): edit such lines with the Edit tool.
- waste-census `--since` filters files by mtime, so it counts older rows of files touched since; `context-bands.mjs` filters rows.

## Measured

`node scripts/probes/handoff-fork/context-bands.mjs --since 2026-08-01` (baseline before handoff): 300k+ share of main-thread cost by week 43-83%; week of 10-19: 1,814 calls at 300k+, $232, 42.8%. **No saving claimed**: rerun after a few weeks of use and compare the 300k+ share and calls.

## Open

1. Install at user scope with the user's go-ahead (`claude plugin install handoff@generic-build-tools`), then `/lean on handoff all`, then `/reload-plugins` in open sessions (usage-meter 1.2.1).
2. Desktop eye check: `/handoff` in a warm session, the pane, Start fresh (box filled after /clear), Hand off on the band, Hand off instead in the cold-send ask.
3. An icon for handoff (add it to `scripts/icons/make-icons.mjs`).
4. Measure: `context-bands.mjs` before/after; usage-meter's ledger does not see forks (the handoff pane prices them).
5. Maybe: offer the handoff automatically at the handover line once per session (today the band offers, never forces).

## P3-6 resume prompt

```
Continue genericBuildTools: phase 3 session P3-6, the usage-meter extras (idea 8): turn receipts, budget stop, /meter ask. Read docs/handoffs/10-23-26-handoff-autopilot.md (state, learned), docs/handoffs/10-23-26-cache-pack.md (usage-meter 1.2.0, learned), docs/handoffs/10-23-26-polish.md (conventions), docs/ideas-10-23-26.md idea 8 and section 6 (check 4), then mods/usage-meter. Load the plugin-authoring skill first. Build in order: turn receipts (one dim line after each main turn via $.ui.log, e.g. "7 calls · $0.84 · 2 polls · 1 error", never sent to the model, a setting to turn it off), the budget stop (a turn past $X or N calls with no user input stops via $.turn.abort and notifies via $.ui.notify; settings, off by default), then /meter ask "<question>" (Haiku via $.model.complete over a ledger summary, answer in the command output). Keep usage-meter's one band: handoff 0.1.0 adds Hand off to the handover row through usage-meter 1.2.1, do not break it. usage-meter is live in every session: change a scratch copy, test, validate, type-check, then copy it in; bump to 1.3.0 (plugin.json and VERSION); /reload-plugins only when green. Other sessions may work in this checkout: touch only mods/usage-meter and your handoff, git add only your paths. Measure with scripts/analysis/waste-census.mjs before claiming a saving. End with docs/handoffs/<MM-DD-YY>-usage-meter-extras.md holding the P3-11 resume prompt (watch mode, idea 14, only if the user wants it; else the placement session), and commit your paths. Don't push.
```
