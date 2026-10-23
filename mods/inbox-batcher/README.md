# inbox-batcher

**Digests of lane messages for an idle manager.** In a manager session (you mark it with `/inbox on`), a peer message that arrives while the session is idle is held instead of waking a turn. One digest goes every 10 minutes, at once when a message is marked urgent or blocked, or when 4 wait. On the lane side, a stop message that misses parts of the lean-lane-message format (LANE, BRANCH, HEAD, ASK, OPTIONS) leaves with a note naming the gaps and git's real branch and head.

Why: managers were 4% of all spend ($585) at a 288k average context, and each lane message woke a full-context turn ($0.09-0.13). Three messages per digest saves two wakes: about $100-150 over our history, more with more lanes (`docs/ideas-10-23-26.md`, idea 13; `docs/discovery-10-22-26.md` sections 1-2).

Off by default: ordinary sessions, and the coordinating session that starts builds, keep receiving messages as they arrive.

## What you see

| Where | What |
|---|---|
| **Band above the prompt** | In a manager with something held: `inbox-batcher: 2 messages held (lane-a, lane-b), digest in 7m.` with **Deliver now**. |
| **Status entry** | In a manager: `inbox batching`, or `inbox 2 held · digest 7m`. Nothing elsewhere. |
| **A turn of its own** | The digest: `inbox-batcher digest: N peer messages held while this session was idle (oldest 9m ago).`, then each message as it arrived (the engine's `<cross-session-message from=...>` envelope kept, so the model replies to each `from`), urgent ones marked `(URGENT)`. |
| **Beside your own prompt** | If you type while messages are held, they ride with your prompt (the model reads them, no wake of their own). |
| **On a lane's message** (any session not marked manager) | A message with a `LANE:` or `ASK:` line that lacks BRANCH, HEAD, ASK or numbered OPTIONS (OPTIONS not needed for `ASK: finished`), or whose BRANCH or HEAD disagree with git or is a short sha, gets `[inbox-batcher check: missing BRANCH, OPTIONS; HEAD abc1234 is not a full sha. git: BRANCH master, HEAD <full sha>.]` appended; the lane's model reads a one-time hint about the format beside its next prompt. |

Urgent means: an `ASK:` line naming `blocked` or `urgent`, a capital `URGENT` or `BLOCKED` anywhere, or an `[urgent]` tag.

## Commands

| Command | Does |
|---|---|
| `/inbox on` | This session is a manager: hold peer messages while idle. Kept across a resume. |
| `/inbox off` | Back to messages as they come; delivers what is held. |
| `/inbox now` | Deliver what is held. |
| `/inbox` | What is held and the settings. |
| `/inbox demo <id>` | Fires one surface with sample data (two held messages from lane-a and lane-b, digest in 7m), through the real drawing code: `band` (the band above the prompt; Deliver now only clears it and toasts), `status` (the status entry `inbox 2 held · digest 7m`). Nothing is held, delivered or marked. `/inbox demo off` clears both and restores the real status; `/inbox demo` lists the ids. |

## How it works

- `session.receive` on peer messages (origin `peer` or `peer-send-message`, not a subagent's): while a manager is idle, answers `{ consumed }` and keeps the message in `$.state` (survives `/reload-plugins`). Mid-turn, messages pass through untouched: they reach the running turn without a wake.
- A 15-second `$.clock.every` tick delivers when the oldest held message reaches the hold time, through `$.prompt.submit`. A refused submit puts the messages back and toasts.
- `prompt.submit`: any other prompt (yours, a plugin's) carries what is held as context.
- `session.send` on the model's own sends from the main loop: `git rev-parse HEAD --abbrev-ref HEAD`, then the check; the text is rewritten only when something is missing or wrong.
- The manager mark is in `$.state` and, by session id, in `$.store` (`managers`, newest 50), so `claude --resume` keeps it.

## Settings

| Setting | Default | |
|---|---|---|
| `holdMinutes` | 10 | Longest a message waits while idle: the digest goes when the oldest held one reaches it. |
| `maxHeld` | 4 | The digest goes at once when this many wait. |
| `checkSends` | on | Check lanes' stop messages before they leave. |

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install inbox-batcher@generic-build-tools --scope user
```

lean-gate keeps a new mod off until it is turned on: `/lean on inbox-batcher all`. Then `/inbox on` in the manager session.

## Limits

- The batcher acts only where it is loaded: the lane check runs in the lane's session, the hold in the manager's. Install it at user scope so both have it.
- A digest is still one full-context turn; the saving is the wakes it merges. Messages held across the hold time while a long turn runs go at that turn's end.
- The band's countdown redraws when something changes (a new message, a delivery), not every minute; the status entry ticks every 15 s.
- Messages from a Remote Control client or a scheduled trigger are never held, only peers'.
- The lane check reads git in the session's working folder: a lane working in another worktree via `cd` may see its BRANCH and HEAD flagged.
- A sender that writes no LANE line is labelled by the envelope's `from-name`.
