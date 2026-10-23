# Handoff 10-23-26: usage-meter mod v0.1 built and verified

## State

- The repo exists (branch `master`, commit `3d9543a`, no remote). This handoff is not committed.
- **usage-meter v0.1 is built and running as a dev mod of session 69ff8ff1.** Its source is only at `C:\Users\thesk\.claude\dev-mods\69ff8ff1-4c67-46e5-9fae-1d256d31ae8d\usage-meter\`, outside the repo. That folder belongs to the session: copy the mod out (next step 1) before archiving or deleting the session.
- Checks: `claude plugin test` 12 pass, type-check clean, `claude plugin validate` passes (warnings: no `author`; the directory profile wants a LICENSE).
- Live ledger: `~/.claude/usage-meter/2026-10/69ff8ff1-4c67-46e5-9fae-1d256d31ae8d.json` and `.calls.json`.

Design: [claude-code-integration-10-22-26.md](../claude-code-integration-10-22-26.md) section 4. The mod's README says what it does for a user.

## The mod's files

| File | What it holds |
|---|---|
| `.claude-plugin/plugin.json` | Manifest, `types`, `userConfig`: monthlyBudgetUsd, handoverTokens (150k), alertPercent (80), cacheTtl (auto/5m/1h), cacheAlertTokens (100k), priceOverrides (JSON), ledgerDir, reportDir |
| `hooks/register.tsx` | Hooks: `turn.step` (every request), `agent.spawn` (tags subagent/workflow/teammate/fork), `session.measure`, `session.start/end`, `turn.start/complete`, `/meter` and `/meter-report`, `ui.render` for the band (`AbovePrompt`) and the pane. Timers: ledger flush 15 s, alert tick 20 s, month re-read 5 min |
| `hooks/pricing.ts` | The session-costs.mjs price table, overrides, call cost, cold-cache rebuild cost |
| `hooks/ledger.ts` | Pure aggregation: steps, agent re-tagging, engine figures, month view, day keys by time-zone offset, pace |
| `hooks/format.ts` | Status text, pane sections |
| `hooks/report.ts` | Month report (Markdown and CSV), `git log --shortstat` parsing |
| `types/index.d.ts` | `$.state` contract: ledger, alerts, dismissed, month |
| `tests/meter.test.tsx` | 11 unit tests and one hooked turn.step through to the written ledger |

Not in v0.1: `/meter backfill` (import transcripts), PR counts via `gh`, a calibration of the estimate against the engine's cost, subagent cache TTL from settings.

## Verified live (10-23-26)

1. **Workflow agents' requests reach `turn.step`.** `agent.spawn` carries `e.workflow.runId`. A one-agent probe workflow's call was tagged `workflow`, type `workflow-subagent`, run `wf_9f47be26-440`. `$.agent.list()` does not list workflow agents; `agent.spawn` does. Calls an agent makes before its spawn answers are moved to its kind.
2. **Status entry beside the caveman `statusLine`: not checked.** It needs eyes, in the desktop app and in a terminal.
3. **Rate limits:** the personal Max seat reports `five_hour` and `seven_day`, no `spend_limit`. At work, read the ledger's `engine.rateLimitKinds` or the `/meter` rate-limit row.
4. **No append in `$.fs`:** one summary file and one calls file per session; the summary is rewritten every 15 s when changed, the calls file every 60 s, both at session end.
5. `session.measure` arrives after each main turn: the engine's session cost, context tokens, window and percent, rate limits.
6. Day keys follow the machine's local date.

## Learned about the mod API (engine 2.1.308)

- The validator refuses a module that passes `$` to a function declared anywhere but the module's top level (a function declaration or a `const` bound to one) or an import. Closures inside `register` fail at load. Keep module state in top-level `let`s.
- `$.fs` hands its hooks paths with the platform's separators (`C:\Users\...`), whatever the caller wrote.
- Work that outlives a hook goes on `$.clock.after(0, ...)`.
- An observing `agent.spawn` hook gets `.catch(($, e, next) => next(e))`, so a failure never blocks a spawn.
- The test kit has no `toBeCloseTo`. Drain a `turn.step` stream with `stream.next()` until `done`; `stream.result` came back undefined after a `for await`.
- Use the desktop's CLI for `plugin validate` and `plugin test`: `C:\Users\thesk\AppData\Roaming\Claude\claude-code\2.1.308\c17a819afb40\claude.exe` (the PATH `claude` is 2.1.285, older than this API).
- Type-check: `node C:\git\queryModule\node_modules\typescript\bin\tsc -p <mod folder>` (TypeScript 7.0.2) once the engine has laid `.claude-plugin/types/`.

## Measured on the way

- **A workflow agent's first call writes about 57k tokens to the cache before any work** (the probe only replied "OK": 57,011 written on Haiku 5.5). That is about $0.007 per agent on Haiku 5.5 and $0.29 on Opus 5.5 at the 5m write rate. Evidence for `tiering-guard` and for fewer, larger workflow agents.
- This session reached 362k context, about $0.09 per call on Opus 5.5 at list price, which is why step 3 moved to a fresh session.

## Next steps

1. **Move the mod into the repo and install it from a local marketplace.**
   - Copy the dev-mod folder to `C:\git\genericBuildTools\mods\usage-meter\`, leaving out `.claude-plugin/types/` (the engine writes it). Add a `.gitignore` for that folder.
   - Add `author` and `license` (or a LICENSE file) to the mod.
   - Add `C:\git\genericBuildTools\.claude-plugin\marketplace.json`: `{ "name": "generic-build-tools", "owner": { "name": "THobbs23" }, "plugins": [{ "name": "usage-meter", "source": "./mods/usage-meter" }] }`.
   - From a terminal: `claude plugin marketplace add C:\git\genericBuildTools`, then `claude plugin install usage-meter@generic-build-tools --scope user`. A folder marketplace with a relative source is read from the folder itself, so edits reach a session through `/reload-plugins`.
   - Run validate and test with the 2.1.308 CLI, start a new session, and check that a ledger appears for it.
   - Then delete the dev-mods copy. Two loaded copies would both write the same session's ledger.
   - Commit the mod, the marketplace file and this handoff.
2. Check the status entry next to the caveman line, in the desktop app and in a terminal.
3. At work: copy the mod folder in (config can be copied, not committed), add it as a folder marketplace, check the policy keys (`strictKnownMarketplaces`, `allowManagedHooksOnly`, mods allowed at all), confirm `rateLimitKinds`, set `monthlyBudgetUsd`.
4. usage-meter v0.2: `/meter backfill` from transcripts (reuse the session-costs.mjs split), PR counts via `gh` in the report, a per-session engine-versus-estimate line in the pane, the subagent cache TTL from settings.
5. Then the 10-22 list: the `tiering-guard` mod, the generic SDD kit, the `lean-sessions` skills.

## Resume prompt

```
Continue genericBuildTools from docs/handoffs/10-23-26-usage-meter.md. Read that file first. Do next step 1 (move usage-meter into mods/, local marketplace install, commit), then step 2.
```
