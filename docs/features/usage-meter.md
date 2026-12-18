<img src="assets/usage-meter/banner.svg" alt="usage-meter, core level">

[Tare](../../README.md) › [docs](../README.md) › core › usage-meter · [next: lean gate →](lean-gate.md)

**What every model call costs, on screen, with a price on anything that would rebuild the prompt cache.**

| Level | Default | Option | Command |
|---|---|---|---|
| **core** | on at core and above | `usageMeter`: `auto` · `on` · `off` | `/meter` |

<img src="assets/usage-meter/demo.svg" alt="The usage-meter segment of Tare's status entry counts up through a session, the band at rest is a gauge on a 0 to 400k scale with the 300k line, a big tool result carries its weight, the spinner adds its calls and price, and the turn ends with a one-line receipt." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Status line | Tare's one status entry, with the limits first and the rest after radar's: `5h 38%→15:40 · session $3.80 · Dec $41.20`. While the band says the context the entry leaves it out; under another row, or with no band, it leads the rest as `214k ctx`, past 300k `332k ctx ▲ line`. While the cell beside the prompt is drawn, `cache` and `/call` are left to it; where it cannot draw they follow `Dec $41.20` as `$0.11/call` and `cache 52m` |
| Band at rest, above the prompt | Context on one scale, 0 to 400k with the 300k line marked, and the same in words: `214k of 300k · 86k to the line · ≈ 9 calls to the line`. The desktop app draws the gauge; a terminal draws it in text |
| Band alarms | One row at a time, in place of the gauge. Past 300k with the cache cooling: `332k · cools in 3:39 · Hand off · $0.15 (cold $2.60) · Compact · Hide`. Cooling alone: `Cache cools in 3:39 (cold $2.10) · Keep warm · $0.09 · Hand off · $0.13 · Let it cool` |
| Beside the prompt | The cache clock and the next call's price: `cache 52m` and `next $0.11`; while it is drawn the status entry leaves out `cache` and `/call`, and keeps them where it cannot draw (narrow, a terminal without client views, nothing known yet). Within ten minutes of cold (two on a five-minute cache), or cold: `cache 3:39` and `cold $2.10` |
| Tool rows | A weight chip from 5k tokens up, `7.8k`: what the result adds to every later call. No price on a tool row |
| Right-click on a reply | **What did this cost?**, with the last turn's price under it: `Last turn: ≈ $0.31 · 9 calls · 205k read from cache`. It is the last turn's whichever reply you click, counts the main thread's calls only, and shows on replies only, not on a link, code or a message of yours. The ≈ price lives here and in the Meter |
| Spinner | Claude Code's own words, then the meter's suffix: `· 9 calls · $0.31 this turn` |
| Turn receipt (terminal only) | A dim line after each turn, never sent to the model: `usage-meter: 5 calls · $0.12 · 1 poll` |
| `/meter` pane | This session, the limits forecast, the month, each live session (`api · 120k ctx · cache 38m · next call $0.06 now, $0.30 cold`), what was kept cold this month (`about $12`: the tokens a feature keeps out, times the month's calls from every session and subagent, so a rough upper bound), and an hour-of-week map of when you spend, with its busiest hour in text |
| Asks | A price before a cache rewrite: `/mcp may rewrite 160k cached tokens, about $0.80. Run it now?` |

## What it saves

Not measured yet. A census of past transcripts before and after turning it on would measure it: [`node scripts/analysis/waste-census.mjs --since <date>`](../../scripts/analysis/waste-census.mjs), run from the repository root, counts idle rebuilds, polls, tool errors and carried tool results, each priced. `/meter waste` shows the meter's own count of the same kinds of waste, from its ledgers.

## Turn it on

It comes with Tare; there is nothing separate to install. It is in the core level, the default, so it is on from the first session. Set `usageMeter` to `off` to drop it, or to `on` to keep it whatever the level.

## Commands

| Command | Does |
|---|---|
| `/meter` | Opens the pane: this session, the live sessions (the switchboard), the month, what was kept cold this month, and when in the week you spend. |
| `/meter waste` | Opens the waste pane: rebuilds, keeper pings, polls, tool errors, carry, priced. |
| `/meter ask "<question>"` | Haiku answers from a summary of this and last month's ledgers, with its own price. |
| `/meter refresh` | Reads the other sessions' ledgers again. |
| `/meter backfill [YYYY-MM] [--force] [--dry-run] [--wait]` | Builds ledgers for past sessions from their transcripts with Tare's [backfill script](../../tare/scripts/backfill.mjs). Run once after install. |
| `/meter report [YYYY-MM]` or `/meter-report [YYYY-MM]` | Writes the month as Markdown and CSV. |
| `/meter demo <id>` | Fires one surface with sample figures marked `(demo)`; `off` clears, no id lists them. |

<details><summary><b>Settings</b></summary>

In `/config`, under tare. The rows show while the usage meter is on.

| Option | Default | What it does |
|---|---|---|
| `usageMeter` | `auto` | `auto` follows the level (on from core); `on` or `off` whatever the level |
| `usageMeterMonthlyBudgetUsd` | `0` | List-price budget for the month; 0 shows no budget and no pace alert |
| `usageMeterHandoverTokens` | `300000` | Main-thread context that raises the handover alert. The gauge, the `▲ line` in the status and the looks keep their fixed 300k line, so a changed value moves only the alert |
| `usageMeterAlertPercent` | `80` | A rate-limit window or spend limit at or above this raises an alert |
| `usageMeterForecast` | `true` | When the 5h and 7d limits fill at this pace: in the status, `/meter` and the limit alert. Off shows the limits as before |
| `cacheTtl` | `auto` | Shared with handoff. Main-thread cache TTL: `auto` reads the settings, then learns; or `5m`, `1h` |
| `usageMeterCacheAlertTokens` | `100000` | Warn about an expiring cache only above this context; also the floor for the keeper and price tags |
| `usageMeterKeeper` | `by hand` | `by hand` pings only on Keep warm; `auto` also pings on its own (see How it works); `off` never |
| `usageMeterKeeperGapPings` | `2` | Under `auto`, pings per idle gap at most in your usual hours with nothing running |
| `usageMeterColdSendTokens` | `300000` | A prompt into a cold cache over this context asks first; 0 turns it off |
| `usageMeterPriceTags` | `true` | Ask, with the price, before a command that rewrites a warm cache |
| `usageMeterReceipts` | `true` | One dim line after each turn |
| `usageMeterStopTurnUsd` | `0` | Budget stop: list-price spend since your last prompt that ends the turn; 0 is off |
| `usageMeterStopTurnCalls` | `0` | Budget stop: model calls since your last prompt (subagents count) that end the turn; 0 is off |
| `usageMeterPriceOverrides` | empty | JSON per million tokens, keyed by model regex: `{"opus-5-5":{"in":4,"out":20,"read":0.2}}` |
| `usageMeterLedgerDir` | empty | Where ledgers go; empty is `<Claude config dir>/usage-meter` |
| `usageMeterReportDir` | empty | Where reports go; empty is `<ledger folder>/reports`. Keep it outside every repo |

</details>

<details><summary><b>How it works</b></summary>

**Ledgers.** Every model call (main thread, subagents, workflow agents) lands in `<Claude config dir>/usage-meter/<YYYY-MM>/<session id>.json`, plus a `.calls.json` with one compact row per call. Each session writes only its own file, so concurrent sessions never collide. Nothing leaves the machine except the ledger summary `/meter ask` sends to Haiku.

**Spend** is the list-price equivalent, with the cost the engine reports kept beside it. A resumed session adds the engine's figure from its earlier processes (the engine counts each process from zero). A model no price row matches is priced as Opus 5.5; the first call on such a model says so once in a toast, so its figures read as estimates. `usageMeterPriceOverrides` sets a real price.

**The status segment** is the meter's part of Tare's one status entry, and it comes in two places: the rate limits (with the forecast's fill time, `5h 22%→15:40`, when there is one) lead the whole entry, shared by every session on the account and the last thing to cut; the rest (the average of the last five main calls, the session, the month against the budget when one is set, the cache's minutes left once the context is over 20k) follows radar's. The context is not in the entry while the band says it (the gauge, or the over-the-line alarm); under any other row, or no band, it is. Claude Code reports rate limits only on Pro, Max and Ultra plans, or behind a gateway spend limit; elsewhere the segment leaves them out and the `/meter` pane says why. Until a session's first measure, the segment shows the limits another session last saw.

**The band** rests as a gauge (`214k of 300k · 86k to the line · ≈ 9 calls to the line`; the calls are the headroom divided by the mean growth per call). When something needs action, one alarm row takes the gauge's place, with one toast per crossing, and Hide dismisses a row until it crosses again. The buttons are told apart by a ` · ` and use the same words in every look: **Hand off · $**, **Keep warm · $**, **Let it cool**, **Compact**. The band at rest is one row, the gauge and its words; a terminal adds a **Meter** button, and in the desktop app `/meter` or "What did this cost?" opens the pane.
- context past the handover line, with **Hand off · $** when the handoff feature is on (it runs handoff directly); with the cache cooling too, one combined row that shows the handoff's price beside the cold price;
- a big cache about to expire, with the rebuild cost or when the keeper pings, and **Keep warm · $** / **Let it cool**; with five minutes or less left it outranks the line;
- a rate limit at `usageMeterAlertPercent` or more, or one the forecast fills within 30 minutes (`5h limit at 66%, full about 15:40 at this pace, resets 17:00.`);
- the month on pace over budget.

What is not an alarm is not a row. A kept cache (**Keep warm**, or a ping the keeper has planned) shows in the status entry as `cache 52m kept` (beside the prompt, where the cache clock is drawn and the footer leaves `cache` out, the clock reads `kept 52m`) and in the Meter's keeper row, and a heavy main thread (Fable, effort xhigh or max) shows in the Meter's session section: neither takes the gauge's place.

Tare draws one band row at a time, in this order: over the line and cooling together, then cooling with five minutes or less left, then over the line, then cooling, then the limit forecast, then inbox-batcher's. While an alarm shows, the gauge row is not drawn, so the number does not show twice.

**Beside the prompt** the cache clock ticks by itself (it is a client, not a redraw) and the next call's price sits next to it; both switch to the cold price within ten minutes of cold (the cooling window is ten minutes of a one-hour cache and two of a five-minute one). **Tool rows** carry a weight chip from 5k up and no price: a row's share of one call's cost is an estimate that points at the wrong thing to act on, so the price lives behind **What did this cost?** in the right-click menu and in the Meter. **The spinner** keeps Claude Code's own words and the meter adds `· N calls · $X this turn` as its suffix. The **turn receipt** is a terminal line only.

**The forecast** (`usageMeterForecast`, on by default). Each session's ledger keeps a reading of the 5h and 7d windows at most every 5 minutes (the newest 24 each, from `session.measure`) and its spend in 5-minute buckets (the newest 12). The percent is the account's, so the readings of every live session's ledger merge into one set: more samples, never a sum. A window shows a fill time only when the last hour holds 3 readings over 10 minutes or more in the current window, the least-squares slope is rising, and the window fills before it resets; otherwise the limit shows as before. `/meter` adds a Limits forecast section: each window with its fill time and pace, or why there is none, and each live session's share of the last hour's spend (`last hour $4.00: api@main 75% · demo (this) 25%`). Off, no reading or bucket is written and every surface is as it was.

**The switchboard** in `/meter` lists every live session on this machine: context, the cache's minutes left or cold, the next call's price now and cold, idle time, the keeper's plan, with **Keep warm · $** and **Let it cool** per row. Holds are files in `<ledger folder>/keeper/<session id>.json`, so any session can set them; each session's keeper obeys its own and clears it at your next prompt there.

**The keeper** pings with `$.model.fork`: one tool-less question over the session's own transcript, answered with one word that never enters the conversation. The cache serves it, and the read restarts the cache's TTL clock. Each ping is priced in the ledger.
- `by hand` (default): pings only after **Keep warm**, five minutes before a 1h cache lapses (one minute before a 5m one), at most 12 pings per Keep warm. A turn you did not type (a plugin wake-up, a digest) does not reset that count; pressing Keep warm again does.
- `auto`: also pings, between turns and on contexts over `usageMeterCacheAlertTokens`, when something says you are coming back: background work this session started is still running, you are typing while the cache is within five minutes of lapsing on 1h or one minute on 5m (with more left, the prompt itself reads it), or (1h only) it is one of your usual hours, learned from when you prompt (at most `usageMeterKeeperGapPings` a gap).
- **A Keep warm that stopped can be pressed again.** A ping that fails or finds no cache stops that Keep warm, and the band shows `Keep warm stopped · the ping failed · Keep warm · $0.09 · Let it cool`: **Keep warm** is a new hold with one fresh try, **Let it cool** ends it. The auto policy stays stopped for the gap. Where the host has nothing to fork, the press toasts `Can't keep warm: nothing to fork until you send a message` and sends nothing; the row stays until your next call.
- **Keep warm says what it did.** The press toasts what happens next (`Keeping warm: a ping at 13:47 (~$0.09), up to 12.`, `pinging now`, or `Can't keep warm: <why>`), and each ping for it toasts its outcome: `Kept warm ($0.09).`, `Ping missed the cache.`, `Couldn't keep warm: nothing to fork (...)` or `<error>`, or `a turn is running` when the ping was due during a turn. Pings under `auto` toast only when they fail. The last ping's outcome is kept on the session and shown in the Meter's keeper row (`last ping 12:49 nothing to fork`), so the next tick does not erase it.
- Always: at most 24 pings a session a day; a ping that finds no cache, or fails, stops the keeper for that gap, typing pings included.

**Asks.** Before `/model` (not in a terminal, which asks itself), `/fast`, `/effort` (not on a 5.5 model), `/mcp` or `/reload-plugins` on a warm cache over the floor: Run it now, After the next /clear, or Not now. Before a prompt into a cold cache over `usageMeterColdSendTokens`: Send, Compact first, Hand off instead (when the handoff feature is on; it writes the handoff from the transcript), or Cancel. Compact first, Hand off instead and Cancel put the prompt back in the box; where the box cannot be refilled (the desktop app draws its own), the message that says it was held back carries the prompt instead. The band's Compact button depends on what the session is doing. With nothing running (no turn, no background agent or shell) it queues `/compact`, which the engine runs at once as if typed (a hook's veto stands); the toast says `Compacting…`, then `Compacted.` or `Compact refused: <why>`, and `Queued: /compact runs when the session is free.` if 5 seconds pass first. With background work running the engine holds a queued command until your next message, so the button puts `/compact` in the prompt box and says `Press Enter to compact (background work is running).` (`Type /compact to compact.` where the box cannot be filled, as the desktop app's cannot; `Type /compact to compact (your draft is kept).` when you have text in the box, which is not replaced); your Enter runs it. Compact first always fills the box, since a turn is about to run: the box cannot also hold your held prompt, so the message that holds it back carries it. Press Enter on `/compact`, then paste or retype the prompt.

**Rebuild causes.** A main call that writes most of a context over 20k again is a rebuild. Its cause is the first that fits: compaction, idle past the TTL, model switch, effort change, tools changed, system prompt changed, resume, else unknown. A rebuild inside the TTL that cost $0.50 or more gets a toast with its likely cause and price.

**Waste** counts polls (status reads and sleeps), tool errors, and carry (each kept tool result read again on every later call until a compaction), each priced. Backfilled ledgers have no waste record.

**Budget stop** (off by default). With `usageMeterStopTurnUsd` or `usageMeterStopTurnCalls` set, once the calls since your last prompt pass it, the running turn ends, a native notification (else a toast) and a transcript line say why, and every turn that starts without a prompt from you ends too, until you send one (a slash command you type counts).

**Cache writes** are priced at the TTL in force: for the main thread the shared `cacheTtl`, else `CLAUDE_CODE_PROMPT_CACHE_TTL` or the `promptCacheTtl` setting, else learned from idle gaps over 5 minutes (handoff reads the learned value too): a cache read after one means 1h; 5m takes two gaps in one session that each rewrote the cache with no other cause named (model, effort, tools, system prompt, compaction), since a single rewrite may be one of those or an eviction; for subagents and workflow agents `subagentPromptCacheTtl`, else 5m. A backfill prices each write from the transcript's own 1h/5m split.

**Backfill** runs `scripts/backfill.mjs` from the installed plugin over `<Claude config dir>/projects`. It needs Node 24.22.1 or later on PATH, runs in the background and toasts the totals (`--wait` answers with them, for `claude -p`). It leaves any ledger with calls alone; `--force` rebuilds only what an earlier backfill wrote; `--dry-run` writes nothing.

**`/meter report`** covers spend, tokens, average context, cache hit, subagent and workflow share, commits and lines from `git log`, PRs from `gh`, and spend per commit and per merged PR.

**Demo ids**: `band-handover`, `band-cache`, `band-limit`, `band-forecast`, `band-budget`, `ask-price`, `ask-cold`, `toast-rebuild`, `receipt`, `notify`. A demo changes nothing real: no ledger, hold or budget write, no ping, no command run.

</details>

<details><summary><b>Limits</b></summary>

- The estimate and the engine's figure can differ by a few percent per session. Quote the engine's figure where it exists.
- Fast mode is priced at the normal rate in the estimate: the usage a call reports does not say it ran in fast mode, which costs twice the normal rate on Fable 5.2, Mythos 5.2, Opus 5.5 and Opus 5. The engine's figure includes it, so with `/fast` on the two part further.
- Rebuild causes are likely, not certain: tools and system prompt are compared as hashes; a cause the engine keeps to itself reads `unknown`.
- **On a Team or Enterprise seat**, or with managed settings, Claude Code's guard passes the meter's `prompt.compose` and `session.compact` hooks by: no rebuild is named `tools changed`, `system prompt changed` or `compaction`, and carry is not reset after a compaction, so `/meter waste` counts it too high. See [On a Team or Enterprise seat](../../README.md#on-a-team-or-enterprise-seat).
- The keeper can ping only its own session, and only while its process runs. A resumed session has nothing to fork until its first turn.
- In a terminal on the 1h TTL, Claude Code's own idle compaction may act before the keeper; turn `idleCompaction` off to let the keeper hold the cache.
- The budget stop ends the main turn and its running tools; a background subagent or shell started earlier may keep spending (counted, not stopped). A reload restarts its count.
- A receipt counts calls made while the turn ran, so a background agent's calls land in whichever turn is running. Keeper pings and `/meter ask` are left out.
- The forecast exists only where Claude Code reports limits (Pro, Max and Ultra); elsewhere it shows nothing. The engine measures after calls, so a quiet account gathers readings only from sessions that are working; ledgers from before the forecast, or written with it off, add none. Its fill times are not yet checked against when windows actually filled. An alert raised by the forecast can come and go as the pace moves around 30 minutes.
- `/meter ask` sees only the ledgers, not transcripts: it answers what, when and where, not which prompt.
- A long status entry is cut from the right at 200 characters, where the VS Code panel cuts it too; the limits lead, then radar's state and branch, so they are the last to go. A narrow VS Code panel also stops at two rows.
- In a terminal the pane opens inline above the prompt; focus it (click, or ctrl+x tab) and scroll with the arrows.
- Desktop app: the status entry (in the footer's popover), the band and `/meter` were seen working there before the meter joined Tare; `/tare check` walks each surface again. `$.ui.notify` reaches no surface there, so the budget-stop notice falls back to a toast. A session has no process after an app restart until its first prompt (`keeper off (no process)`). The model picker is not a command, so it gets no price tag; the rebuild is still named afterwards.
- VS Code draws no mod UI.

</details>

---
<sub>← <a href="check-and-doctor.md">check and doctor</a> &nbsp;·&nbsp; <b>core</b>: <b>usage-meter</b> · <a href="lean-gate.md">lean-gate</a> · <a href="tiering-guard.md">tiering-guard</a> · <a href="sessions.md">sessions</a> · <a href="look.md">look</a> · <a href="feedback.md">feedback</a> &nbsp;·&nbsp; <a href="lean-gate.md">lean gate</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
