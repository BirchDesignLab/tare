# Handoff 10-23-26: phase 3, P3-1 the cache pack (usage-meter 1.2.0)

## State

- Branch `master`, no remote, not pushed. One commit: this session's paths (`mods/usage-meter`, `scripts/probes/fork-refresh/`, `scripts/probes/keeper-live/`, this handoff).
- usage-meter **1.2.0** in `mods/usage-meter`, read from the folder by the user-scope install: new sessions load it; sessions open before it keep 1.1.0 until `/reload-plugins` (green). Their switchboard rows read `keeper: none (before 1.2.0)` until then.
- Checks: `claude plugin test mods/usage-meter` 33 pass (20 old, 13 new in `tests/cache.test.tsx`); `claude plugin validate` passes for the mod and the marketplace; `scripts\typecheck-mod.ps1 mods\usage-meter` clean; `node mods/usage-meter/scripts/backfill.check.mjs` passes.

## The fork-refresh check (ideas section 6, check 1): passed

`scripts/probes/fork-refresh/`: a probe mod that forks at minute N after the first turn and submits a real prompt at minute M; `read-usage.mjs <session id>` prints each call's usage with its 1h/5m split.

| Run | What | Result |
|---|---|---|
| v1 (tiny context) | fork at 50 min, call at 70; control without fork | **Inconclusive**: both read 34.6k at 70 min. That prefix (system + tools) is shared by every session on the account, so other sessions keep it warm; the ~7k session tail was rewritten in both arms (and even within the TTL in a 2-minute smoke) |
| v2 (46k unique tokens: a random-syllable file read in turn 1) | fork at 50, call at 65; control; a 3-minute in-TTL baseline | **Pass.** Fork: read 88,414, wrote 4, output **4 tokens**. Call at 65 min after the fork: read 88,414, wrote 79, the same as the in-TTL baseline (read 88,477, wrote 79). Control at 65 min: read 34,557, **wrote 54,009** |

So a fork's cache read restarts the main thread's 1h entry, and the fork's own output stays tiny (no thinking). A fork does not go through `turn.step`: the keeper prices its own pings.

## What 1.2.0 adds

| Idea | What | Where |
|---|---|---|
| 1 cache-keeper | Pings (`$.model.fork`, "Reply with the single word: ok") 5 min before a 1h cache lapses (1 min before 5m), between turns only, over the `cacheAlertTokens` floor, when: background work runs (agents and workflow agents spawned and not completed, background shells, Monitor), the person is typing (`prompt.change`, cache lapsing within 5 min), Keep warm, or (1h only, `keeper: auto`) a usual hour learned from prompt counts per hour in `$.store` (default 7-23 until 50 prompts), at most `keeperGapPings` (2) per gap. 12 per gap while work runs or held; 24 per session per day. A ping that missed the cache, or `nothing-to-fork`, stops it for the gap. Pings are kind `keeper` in the ledger; `saves`/`saved` count real calls after a lapse the pings bridged | `hooks/cache.ts` `planPing`, `register.tsx` `keeperTick`, `ping` |
| 1 Keep warm / Let it go | On the cache band (Keep warm and Let it go, or Let it go when the keeper already plans a ping, or Stop keeping when held) and per row on the switchboard (Keep warm, Let go, Release). Holds are files `<ledger>/keeper/<session>.json` any session may write; the owner reads its file every tick and clears it at the person's next prompt | `setHold`, `holdOwn`, `holdAny` |
| 5 price tags | `command.run` hooks on `model` (not in a terminal: the engine asks there), `fast`, `effort` (not on a 5.5), `mcp`, `reload-plugins` ("may rewrite"): on a warm cache over the floor, `$.ui.ask` with the rebuild price: Run it now, After the next /clear (runs it from a `clear` hook), Not now | `priceTag` |
| 5 cold-send guard | `prompt.submit` from the person (origin `composer`, `bridge` or `sdk`): a cold cache over `coldSendTokens` (200k) asks Send, Compact first (`$.session.compact()`), Cancel (drop, prompt back in the box via `$.prompt.fill`) | `coldSend` |
| 5 miss causes | Every main call that writes over half of a 20k+ context: compaction, idle past TTL, model switch, effort change (not 5.5), tools changed, system prompt changed (hashes of `prompt.compose`'s `tools` and sections, taken only while a main step is out), resume, unknown. Priced as write minus warm read; a toast for an avoidable one at $0.50+; `waste.misses`, `waste.lastMiss` | `missOf`, `senseMain`, `withSense` |
| 6 switchboard | The pane's Live sessions: context, warm minutes or cold, next call now and cold, idle, the keeper's plan (or `keeper off (no process)` when the heartbeat is 10+ min old), what it waits on, spent; buttons per row. Each session writes `keeper.aliveAt` every 5 min | `format.ts` `switchRow`, `liveRow` |
| 8 `/meter waste` | Its own pane: idle rebuilds, in-TTL rebuilds by cause, keeper pings against rebuilds avoided, polls (main calls that asked for status reads and sleeps, census classes), tool errors (the calls that reacted), carry by tool (held result tokens read again on every later main call, dropped at a compaction), the sum and share; for this session and the month (1.2.0 ledgers only) | `wasteSections`, `tool.call` hook |

New settings: `keeper` (auto, by hand, off), `keeperGapPings` (2), `coldSendTokens` (200000), `priceTags` (true). README updated (what you see, how it counts, settings, limits).

## Checked live (terminal, this machine)

- A fresh 1.2.0 session: ledger carries `waste` (a `git status` counted as a poll with its call's cost; Read and the poll held as carry) and `keeper`.
- `/meter`: the keeper row (`keeper: no ping: context under the floor`), the switchboard with three live sessions, next-call prices, Keep warm / Let go on this session's row, older sessions as `keeper: none (before 1.2.0)`.
- `/meter waste`: both sections render.
- Status entry `cache 5m kept` while the keeper plans a ping.
- Keeper ping, live (`scripts/probes/keeper-live/run.ps1`: `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`, floor 20k, a background `sleep 420`): the transcript shows 5m writes (the variable works). The keeper pinged 4m16s after the last call (reason `work running`): read 43,329, wrote 0, output 4, **$0.0044**. The next real call (the shell's notification, 7 min after the last call, past the 5m TTL) read all 43,329 and wrote 374. Ledger: `keeper.pings 1, saves 1, saved $0.105`, `byKind.keeper` one call. Session `b89ea029-724a-472b-8eac-89aa73968fba`.
- **Not checked by eye**: the desktop (the band's buttons, the switchboard buttons, the asks); a real price-tag ask and a cold-send ask in a session (unit-tested: the cold-send Cancel path, with `AskUserQuestion` answered in the test).

## Measured

Census baseline before 1.2.0 (`node scripts/analysis/waste-census.mjs --since 2026-10-01`): 365 main threads, $9,995. Rebuilds after idle gaps 1-12h: 319, $826; inside the TTL by cause: prefix changed 141 ($507), model switch 19 ($49), ToolSearch load 11 ($13). Keepalive simulation at 1 ping per gap, contexts 100k+: 704 pings $86, saved $320, net **$234** (October). Polls (status and sleep calls) $1,104 of calls; tool errors 1,714, $237. **No saving is claimed**: rerun the census over the weeks after 1.2.0 and compare idle-gap rebuilds and `/meter waste`'s keeper line.

## Learned

- The system + tools prefix (~34.6k here) is shared across every session of the account: a "cache read" of it after an hour idle says nothing about the session's own cache. Test cache behaviour on a context unique to the session.
- `--add-dir` and `--allowedTools` take every word after them: put the prompt first (`claude "<prompt>" --add-dir X`), or the prompt is silently swallowed and the session sits at an empty box.
- Transcripts carry the engine's own miss reason per call: `message.diagnostics.cache_miss_reason` (`{ type: "previous_message_not_found" }` on the control's rebuild). Use it in the sentinel's causes (P3-6 or the polish pass).
- `$.ui.ask` in a test: answer `tool.call` on `AskUserQuestion` with `{ result: { questions, answers: { [question]: label } } }`. `$.prompt.submit` in a test takes the full input (`origin`, `wait`). `prompt.fill` hooks answer `{ isFilled }`.
- `TurnStepResult.toolUses` names each tool use of a step (`name`, `input`): polls can be attributed at the step.
- A heredoc in Git Bash that holds backticks and quotes failed twice here (`unexpected EOF while looking for matching`): the census's top Bash error (64). Python edit scripts written with the Write tool, or a `<<'PYEOF'` heredoc without backticks, worked. Papercut guard (P3-7) material.
- On a tiny context, the second turn rewrote ~5.6k of the first message even within the TTL, while lean-gate's band count changed between turns (21, then 25 off). Worth a look in P3-8 (lean-gate): a held text changing between turns rewrites the cache.

## Open

1. Desktop eye check with the user: the cache band's Keep warm / Let it go, the switchboard's buttons, a price-tag ask (`/effort` on a non-5.5 model, or `/fast`), a cold-send ask (a 200k+ session idle past 1h).
2. `/reload-plugins` in the sessions open before 1.2.0.
3. Measure: the census before and after (above) once a week or two of 1.2.0 history exists.
4. Polish pass on the new rows (a long switchboard row wraps; the buttons sit mid-row in a narrow terminal).
5. usage-meter's estimate against the engine (24% on one session) is still open from the polish handoff.

## P3-2 resume prompt

```
Continue genericBuildTools: phase 3 session P3-2, handoff autopilot (idea 2), a new mod in mods/handoff. Read docs/handoffs/10-23-26-cache-pack.md (state, what the fork check proved, learned), docs/handoffs/10-23-26-polish.md (conventions), docs/ideas-10-23-26.md sections 2, 5 (idea 2) and 6 (check 3), and docs/handoffs/10-23-26-ideas.md (phase 3). Load the plugin-authoring skill first. First run check 3: a $.model.fork handoff at 300k against a hand-written one for the same session (test it on a context unique to the session; the shared system + tools prefix is warm from other sessions). Then build: Hand off on usage-meter's handover band (coordinate with usage-meter: one band, no duplicate alert), the fork-written handoff in this repo's format saved to docs/handoffs/, a review pane, a fresh start with the resume prompt prefilled ($.prompt.fill); then file-backed compaction with a recall tool, then the cold-resume offer. Write it in a scratch copy, test, validate, type-check, then add the marketplace entry and install at user scope with my go-ahead. Follow the polish handoff's conventions. Measure with scripts/analysis/waste-census.mjs before claiming a saving. End with docs/handoffs/<MM-DD-YY>-handoff-autopilot.md holding the P3-3 resume prompt (radar, per docs/handoffs/10-23-26-ideas.md), and commit your paths. Don't push.
```
