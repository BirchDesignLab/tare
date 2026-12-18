<img src="assets/handoff/banner.svg" alt="handoff, flow level">

[Tare](../../README.md) › [docs](../README.md) › flow › handoff · [next: inbox batcher →](inbox-batcher.md)

**Write the session's handoff from the prompt cache, review it, and start fresh with its resume prompt.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | on at flow and above | `handoff`: `auto` · `on` · `off` | `/handoff`, `/rule` |

<img src="assets/handoff/demo.svg" alt="Hand off is pressed on the over-the-line row, the Handoff pane fills with a handoff written from the cache, and Start fresh clears the session and puts the resume prompt in the prompt box." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Handoff pane | With Start fresh and Write again: `written from the cache (read 182k, wrote 9k) · 4k out · about $0.17 · 38 s` |
| Hand off button | On the band's over-the-line row, with its price. With the cache cooling too, the cold price sits beside it: `332k · cools in 3:39 · Hand off · $0.15 (cold $2.60)` |
| Toasts | When saved, or on a cold resume: `resumed cold at 310k: the first prompt writes it again, about $1.55.` |
| Hand off instead | `Hand off instead` in usage-meter's ask before a prompt into a cold cache; writes from the transcript. |
| Loop stop | Off by default. With `handoffLoopCompactions` set: a notification (a toast where none shows) when auto compactions repeat with little work between: `handoff: 3 automatic compactions in a row, each under 10 calls after the last, with no prompt from you: the turn is stopped. /handoff transcript writes a handoff from the transcript; start fresh from it.` |
| Rulings | `/rule Use pnpm, never npm.` records a ruling; the next compaction's summary and the next handoff carry a `## Rulings` section word for word, and the first tool result after a compaction gets one line: `handoff: the rulings the person recorded with /rule still stand (restated after the compaction): 1. Use pnpm, never npm.` |
| Recall tool | After a compaction, searches what it summarized away: `mcp__tare__recall` with `query: "port 8443 error"`. Registered deferred after a session's first compaction (it loads through ToolSearch), so the tool list in front, and the cache built on it, stays as it was; in front from the start of a resumed session that already has saved spans |

## What it saves

Measured once each, on a real session cut at 300k context ([`scripts/probes/handoff-fork/RESULTS.md`](../../scripts/probes/handoff-fork/RESULTS.md)):

| Path | Cache read | Cache write | Output | Time |
|---|---|---|---|---|
| Fork from the warm cache | 288,808 | 13,261 | 4,551 | 41 s |
| Resuming the same session cold, for comparison | 56,280 | 245,786 | 4 | |

From the transcript, the same resumed 300k session condensed to 53k tokens of input and the handoff came back on Sonnet 5.5 in 36 s, where the first prompt would have written the whole 300k cache again. Unproven as an overall saving: that needs handing off sooner to cut the calls made at large context, measured over a month of usage-meter ledgers.

## Turn it on

It comes with Tare; there is nothing separate to install. It is in the flow level: `/tare level flow` turns it on with the rest of that level, or set `handoff` to `on` to have it at any level. The Hand off button and Hand off instead need the usage meter on too; without it, `/handoff` is the way in.

## Commands

| Command | Does |
|---|---|
| `/handoff` | Writes the handoff: by fork while the cache is warm and this process has run a main turn, else from the transcript. |
| `/handoff transcript` | Writes it from the condensed transcript, whatever the cache. |
| `/handoff open` | Opens the pane on this session's last handoff again. |
| `/handoff demo <id>` | Fires `pane`, `toast-saved` or `toast-cold` with sample data marked `(demo)`; writes no file, calls no model. |
| `/handoff demo off` | Clears the sample. `/handoff demo` alone lists the ids. |
| `/rule <text>` | Records a ruling for this session (at most 30, each at most 300 characters; it says when one is cut or the list is full). `/ruling` if another plugin already has `/rule`. |
| `/rule list` | Shows them numbered (`/rule` alone does too). |
| `/rule drop <n>` | Removes ruling `n`. |

<details><summary><b>Settings</b></summary>

In `/config`, under tare. The rows show while handoff is on.

| Option | Default | What it does |
|---|---|---|
| `handoff` | `auto` | `auto` follows the level (on from flow); `on` or `off` whatever the level |
| `handoffDir` | `docs/handoffs` | Relative to the session's project root, or absolute. Its newest file is the sample of the format |
| `handoffTranscriptModel` | empty | Model for the transcript path; empty is the session's |
| `handoffRecall` | `true` | File-backed compaction and the recall tool |
| `handoffColdOfferTokens` | `300000` | A cold resume over this context says what the rebuild costs and offers `/handoff`; 0 turns it off |
| `handoffLoopCompactions` | `0` | This many automatic main-thread compactions in a row, each under `handoffLoopCalls` calls after the last, with no prompt typed between, end the turn and name `/handoff transcript`; 0 turns it off |
| `handoffLoopCalls` | `10` | Compactions fewer than this many tool calls apart count toward the loop |
| `cacheTtl` | `auto` | Shared with the usage meter. `auto` reads `CLAUDE_CODE_PROMPT_CACHE_TTL`, the `promptCacheTtl` setting, then what the usage meter learned, else 1h |

</details>

<details><summary><b>How it works</b></summary>

**The fork path** (warm cache): `$.model.fork` re-sends the main thread's last request with one more user message: the format, the newest handoff in the folder as a sample, and "call no tools, reply with the file alone". The API serves the transcript from the prompt cache; nothing is added to the conversation. The reply's first line `<!-- file: MM-DD-YY-slug -->` names the file, saved to `handoffDir`; `{{HANDOFF}}` in the resume prompt becomes the saved path. A taken name gets `-2`, `-3`.

**The transcript path** (cold cache, or a resumed process before its first turn, when a fork has nothing to share): `$.session.messages()` condensed (texts whole, each tool call one line, each result cut to 600 characters, the opening fifth and the latest messages kept within 360k characters) to one `$.model.complete` on the session's model, or `handoffTranscriptModel`. The input is paid at the input rate, against a full cache write at twice it.

**The pane** says `Writing the handoff from the cache...` while it works, then shows the file's path, how it was written, the handoff itself, and **Start fresh**, **Write again** (rewrites the same file), Close.

**From usage-meter.** With both features on, **Hand off** on the meter's handover alert starts the same write as `/handoff`, and **Hand off instead** in its cold-cache ask starts `/handoff transcript` and puts your prompt back in the box.

**Start fresh** puts `/clear` in the prompt box and toasts `Press Enter to clear; the handoff prompt fills after.` (`Type /clear; ...` where the box cannot be filled); it runs nothing itself, because the engine would hold a queued `/clear` until your next message. Your Enter runs it. Once the session has started again from that clear, Start fresh fills the prompt box with the fenced block under the handoff's last "Resume prompt" heading. You read it and press Enter. The old transcript stays on disk; `/resume` brings it back.

**Cold resume**: a resume past the cache's TTL over `handoffColdOfferTokens` gets a toast with the rebuild's price and the offer of `/handoff`, which writes from the transcript with no rebuild.

**File-backed compaction**: a compaction's summary takes the handoff's sections, and the summary and the span it replaced (tool results up to 8,000 characters each) are saved to `<Claude config dir>/handoff/compactions/<session id>/<time>.md`, outside every repo. The recall tool, `mcp__tare__recall` (`query`, and `limit`: 5 when left out, at most 12), is registered only once a span is saved, or on resume of a session that has one, so it costs nothing before. It scores each saved message by the query's words (every word present and the whole phrase weigh more) and returns the best passages, oldest first, 1,500 characters each.

**Rulings**: decisions you record with `/rule`, so a compaction or a handoff does not summarize them away. They are kept per session in `<Claude config dir>/tare/rulings/<session id>.json` (runs of whitespace become one space; otherwise as typed). With any recorded, a compaction's instructions and both handoff writers' prompts end with a numbered `## Rulings` section to copy word for word; a handoff file that still leaves one out gets the section put in before `## Open` on save. The first main-thread tool result after a compaction carries one context line restating them. Only you run the command: there is no tool for the model to record its own. **A `/clear` keeps them**: the new conversation gets the list (copied to its own file) and its first tool result restates it, because a `/clear` is usually Start fresh continuing the same work, and a ruling dropped without a word is worse than one you drop yourself with `/rule drop`. A saved handoff is also published to the sessions pane (`path`, `at`) when the sessions feature is on.

**Compaction loop**: when the context refills as fast as it is summarized, the main thread compacts again within a few calls and keeps paying for the summary and the rebuild. Each automatic compaction of the main thread that comes fewer than `handoffLoopCalls` tool calls after the last one adds to a run; more calls start a new run, and a prompt you type, or a `/compact` of your own, ends it. Subagents' compactions and their calls do not count. At `handoffLoopCompactions` the main turn is ended (`$.turn.abort`), the run starts over, and a notification (a toast on the desktop, which has no surface for one) names `/handoff transcript`. Off by default: over a month of this machine's transcripts (`node scripts/analysis/compaction-loops.mjs --since <date>`), no session had even two automatic compactions under 10 calls apart.

</details>

<details><summary><b>Limits</b></summary>

- The fork path needs this process to have run a main turn since start or `/clear`, and a warm cache: a resumed session hands off from the transcript until its first turn ends.
- The handoff is only as good as the session's own record: review it before Start fresh. A wrong fact is cheaper to fix in the file than in a new session.
- Write again overwrites the file and there is no Discard: remove an unwanted file by hand.
- The date in the file name comes from the model on the fork path (today's date in its context) and from the machine's clock and time zone on the transcript path.
- Prices come from Tare's list prices; a model no row matches is priced as Opus 5.5 and its figure reads `est.`.
- **On a Team or Enterprise seat**, or with managed settings, Claude Code's guard passes handoff's `session.compact` and `classic.SessionStart` hooks by: compaction is Claude Code's own (no handoff-shaped summary, no span saved for recall) the cold-resume toast does not show, and the compaction-loop stop never fires (it counts only what that hook reports). `/handoff` itself works, and so do `/rule` and the `## Rulings` section in a handoff; only the compaction's copy of the rulings and the line after a compaction never show. See [On a Team or Enterprise seat](../../README.md#on-a-team-or-enterprise-seat).
- Desktop app: not yet checked by eye (the pane, Start fresh, Write again, the fork path); `/tare check` walks the pane and toasts with sample data. The app has its own hand-off to a new session, which overlaps.
- VS Code draws no mod UI.

</details>

---
<sub>← <a href="condense.md">condense</a> &nbsp;·&nbsp; <b>flow</b>: <a href="radar.md">radar</a> · <a href="turf.md">turf</a> · <a href="fanout.md">fanout</a> · <a href="papercut.md">papercut</a> · <a href="checks.md">checks</a> · <a href="shadow-undo.md">shadow-undo</a> · <a href="condense.md">condense</a> · <b>handoff</b> &nbsp;·&nbsp; <a href="inbox-batcher.md">inbox batcher</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
