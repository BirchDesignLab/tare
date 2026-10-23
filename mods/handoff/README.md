# handoff

**Hand off at the line, written from the cache.** `/handoff` (or **Hand off** on usage-meter's handover row) asks one `$.model.fork` over the session's own cached transcript to write the session's handoff in the repo's own format, saves it to `docs/handoffs/<MM-DD-YY>-<slug>.md`, and opens it in a pane for review. **Start fresh** there runs `/clear` and puts the handoff's resume prompt in the box. Two more doors: compactions keep the span they drop in a file, searchable with a `recall` tool, and a resume into a cold cache says what the rebuild costs and offers the handoff instead.

Why: in our transcripts (`docs/ideas-10-23-26.md` section 2) calls at 300k+ context cost about twice those at 100-200k, $5.4k of $10.4k main-thread spend. Handing off sooner is the lever; writing the handoff by hand takes a turn of its own. Unproven as a saving until the census says so (below).

## What you see

| Where | What |
|---|---|
| **Band above the prompt** | Nothing of its own. usage-meter's handover row (`Context 300k is past the 150k handover line ...`) gets **Hand off** beside Hide while this mod is loaded: one band, one alert. |
| **Pane** (`Handoff`) | While writing: `Writing the handoff from the cache...`. Then the file's path, how it was written (`written from the cache (read 289k, wrote 13k) · 5k out · about $0.26 · 41 s · claude-opus-5-5`), **Start fresh**, **Write again** (rewrites the same file), Close, and the handoff itself. |
| **Toasts** | `saved docs/handoffs/10-23-26-cache-pack.md: review it in the pane.`; on a resume past the cache's TTL over 150k: `resumed cold at 300k: the first prompt writes it again, about $2.40. /handoff writes a handoff from the transcript instead, no rebuild, and starts fresh from it.` |
| **Asks** | usage-meter's cold-send ask (a prompt into a cold cache over 200k) gains **Hand off instead**: the prompt goes back in the box and `/handoff transcript` runs. |
| **Tool** | `mcp__handoff__recall` (query, limit), registered only once a compaction has saved a span (or on resume of a session that has one), so it costs nothing before. |

## Commands

| Command | Does |
|---|---|
| `/handoff` | Writes the handoff: by fork while the cache is warm and this process has run a main turn, else from the transcript. Answers at once; the pane opens when the file is saved. |
| `/handoff transcript` | From the condensed transcript, whatever the cache. |
| `/handoff open` | Opens the pane on this session's last handoff again. |
| `/handoff demo <id>` | Fires one surface with sample data, labelled `(demo)`, through the real drawing code: `pane` (the pane as after a save; Start fresh fills the box with the sample resume prompt but skips `/clear`, Write again only toasts), `toast-saved`, `toast-cold`. Writes no file, calls no model. `/handoff demo off` clears the sample; `/handoff demo` lists the ids. |

## How it works

- **The fork path** (warm): `$.model.fork` re-sends the main thread's last request with one more user message (the format, the newest handoff in the folder as a sample, "call no tools, reply with the file alone"). The API serves the transcript from the prompt cache; nothing is added to the conversation. The reply's first line `<!-- file: MM-DD-YY-slug -->` names the file; `{{HANDOFF}}` in the resume prompt becomes the saved path. A taken name gets `-2`.
- **The transcript path** (cold, or a resumed process before its first turn: a fork has nothing to share then): `$.session.messages()` condensed (texts whole, each tool call one line, each result cut to 600 characters, the opening fifth and the latest messages kept within 360k characters) to one `$.model.complete` on the session's model (`transcriptModel` to change it). On a cold 300k session that is about 90k tokens of input at the input rate, against a 300k cache write at twice it.
- **Start fresh**: `$.command.run('/clear')`, then `$.prompt.fill` with the fenced block under the last "Resume prompt" heading. The old transcript stays on disk; `/resume` brings it back. You read the prompt and press Enter.
- **File-backed compaction**: a `session.compact` hook adds the handoff's sections to the summarizer's instructions, then saves the summary and the replaced span (results up to 8,000 characters each) to `<Claude config dir>/handoff/compactions/<session id>/<time>.md`, outside every repo. `recall` scores each saved message by the query's words (every word present and the whole phrase weigh more) and returns the best passages, oldest first, 1,500 characters each.

## Measured

Check 3 of `docs/ideas-10-23-26.md` (`scripts/probes/handoff-fork/RESULTS.md`): the polish session cut just before it wrote its handoff at 300k, resumed, and forked. The fork took 41 s, read 289k from the cache, wrote 13k, output 4,551 tokens: about $0.26, against about $0.18 for the hand-written Write call (plus the turn's three earlier calls). Same facts as the hand-written one; more exact on commit state; it missed a "Conventions" section, which the prompt now asks for.

Live, the mod itself (10-23-26): the transcript path on the same resumed 300k session condensed it to 53k tokens and wrote the handoff on Sonnet 5.5 in 36 s for about $0.17, where the first prompt would have rewritten the cache for about $2.40. The fork path ran end to end under `claude -p` (stream-json, a turn then `/handoff`), and a `/compact` saved its span and summary, ending with the recall line; `recall` answered on the resumed session. Samples in `scripts/probes/handoff-fork/`.

## Settings

| Setting | Default | What |
|---|---|---|
| `handoffDir` | `docs/handoffs` | Relative to the session's project root, or absolute. Its newest file is the sample |
| `transcriptModel` | empty | Model for the transcript path; empty is the session's |
| `recall` | `true` | File-backed compaction and the recall tool |
| `coldOfferTokens` | `150000` | A cold resume over this says what the rebuild costs; 0 turns it off |
| `cacheTtl` | `auto` | `auto` reads `CLAUDE_CODE_PROMPT_CACHE_TTL` and `promptCacheTtl`, else 1h |

## Install

From this repo's folder marketplace (`generic-build-tools`):

```
claude plugin install handoff@generic-build-tools
```

lean-gate hides a new mod's tools and commands until it is let in: `/lean on handoff all`.

## Limits

- The fork path needs this process to have run a main turn since start or `/clear`, and a warm cache (the TTL less a minute since that turn): a resumed session hands off from the transcript until its first turn ends.
- The handoff is only as good as the session's own record: review it before Start fresh. A wrong fact in it is cheaper to fix in the file than in a new session.
- `Write again` overwrites the file; there is no Discard (the mod has no delete): remove an unwanted file by hand.
- The date in the file name comes from the model on the fork path (today's date in its context) and from the machine's clock on the transcript path.
- usage-meter 1.2.1 or later shows Hand off; without usage-meter, `/handoff` is the door.
