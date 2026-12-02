<img src="assets/inbox-batcher/banner.svg" alt="inbox-batcher, fleet level">

[Tare](../../README.md) › [docs](../README.md) › fleet › inbox-batcher · [next: board →](board.md)

**Holds lane messages while a manager session is idle and delivers them as one digest.**

| Level | Default | Option | Command |
|---|---|---|---|
| **fleet** | on at fleet and above | `inboxBatcher`: `auto` · `on` · `off` | `/inbox` |

<img src="assets/inbox-batcher/demo.svg" alt="In a manager session, three lane messages arrive as one digest turn; then two more wait in a row that takes the gauge's place, with a seven-minute countdown and Deliver now." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Band above the prompt | What waits, with **Deliver now**: `inbox-batcher: 2 messages held (lane-a, lane-b), digest in 7m.` |
| Status segment | In a manager only: `inbox 2 held · digest 7m`, or `inbox batching` when nothing waits |
| Digest turn | One turn for all held messages: `inbox-batcher digest: 3 peer messages held while this session was idle` |
| Note on a lane's message | A stop message missing parts of the format leaves with: `[inbox-batcher check: missing OPTIONS.]` |

The segment sits in Tare's one status entry, after usage-meter's and radar's. The band shares Tare's one band row, and this is the last of the alarm rows: the over-the-line, cooling and limit-forecast rows rank above it. While it shows, it takes the gauge's place.

Holding starts only in a session you mark: `/inbox on` in the session that manages lanes. Every other session keeps receiving messages as they arrive.

## What it saves

Not measured yet. Each held message is a turn that did not wake a full-context session; three messages in one digest are one wake instead of three. Counting the turns that peer messages started in manager sessions, with batching on and off, would measure it.

## Turn it on

It comes with Tare; there is nothing separate to install. The fleet level includes it: `/tare level fleet`, or set the `inboxBatcher` option to `on`. Turn it on in the manager and its lanes (a user-scope install covers both), then run `/inbox on` in the manager.

## Commands

| Command | Does |
|---|---|
| `/inbox on` | This session is a manager: hold peer messages while idle. Kept across a resume |
| `/inbox off` | Back to messages as they come; delivers what is held |
| `/inbox now` | Deliver what is held |
| `/inbox` | What is held, and the settings |
| `/inbox demo <id>` | Draw `band` or `status` with two sample messages; nothing is held or delivered. `demo off` clears it |

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while inbox-batcher is on.

| Option | Default | What it does |
|---|---|---|
| `inboxBatcherHoldMinutes` | `10` | Longest a message waits while idle: the digest goes when the oldest held one reaches it |
| `inboxBatcherMaxHeld` | `4` | The digest goes at once when this many wait |
| `inboxBatcherCheckSends` | on | Check a lane's stop message before it leaves |

</details>

<details><summary><b>How it works</b></summary>

**In the manager.**

- `session.receive` on peer messages (from another session, not a subagent): while the manager is idle, the message is consumed and kept in plugin state, which survives `/reload-plugins`, and in the plugin's store under the session id, which survives the process: a manager that exits, crashes or is resumed gets back what it held at its next start, and the digest goes on the next tick. Mid-turn, messages pass through untouched: they reach the running turn without a wake of their own.
- A 15-second tick delivers when the oldest held message reaches `inboxBatcherHoldMinutes`, through `$.prompt.submit`. A refused submit puts the messages back and shows a toast. Hold time that ran out during a turn delivers when the turn ends.
- An urgent message delivers at once, as does the `inboxBatcherMaxHeld`-th. Urgent means an `ASK:` line naming `blocked` or `urgent`, a capital `URGENT` or `BLOCKED` anywhere, or an `[urgent]` tag.
- The digest lists each message as it arrived, with the engine's `<cross-session-message from=...>` envelope kept so the model replies to each sender; urgent ones are marked `(URGENT)`.
- If you type while messages are held, they ride along with your prompt as context: the model reads them with no wake of their own.
- The manager mark lives in plugin state and, by session id, in the plugin's store (the newest 50), so `claude --resume` keeps it.

**In a lane** (any session not marked manager).

- `session.send` on the model's own messages from the main loop. A message with a `LANE:` or `ASK:` line is checked against the [`tare:lean-lane-message`](fleet-skills.md) format: BRANCH, HEAD, ASK present; numbered OPTIONS (not needed for `ASK: finished`); HEAD a full sha; BRANCH and HEAD agreeing with `git rev-parse HEAD --abbrev-ref HEAD`.
- The text is rewritten only when something is missing or wrong. The note names the gaps and, when BRANCH or HEAD is missing or wrong, adds git's real branch and head: `[inbox-batcher check: missing BRANCH; HEAD abc1234 is not a full sha. git: BRANCH main, HEAD <full sha>.]`
- The lane's model then reads a one-time hint about the format beside its next prompt.

</details>

<details><summary><b>Limits</b></summary>

- It acts only where it is on: the lane check runs in the lane's session, the hold in the manager's.
- A digest is still one full-context turn; the saving is the wakes it merges. Only idle time is batched: a message that arrives while a turn runs is not held, it reaches that turn as it comes.
- The band's countdown redraws when something changes (a new message, a delivery), not every minute; the status segment updates every 15 seconds.
- While a usage-meter alert holds the band row, the held-messages band waits behind it; `/inbox` and the status segment still show what is held.
- Messages from a Remote Control client or a scheduled trigger are never held, only other sessions'.
- What is held waits for that session to start again; nothing delivers it at exit (no turn runs then). A manager never resumed keeps it in the store. A process killed between taking a message and writing it to the store loses that one message.
- The lane check reads git in the session's working folder: a lane working in another worktree via `cd` may see its BRANCH and HEAD flagged.
- A sender that writes no LANE line is labelled by the envelope's `from-name`.
- Desktop app: the band and the status segment have not been checked there yet. `/inbox demo band` and `/inbox demo status` draw them with sample data for that check, or use [`/tare check`](check-and-doctor.md).

</details>

---
<sub>← <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <b>fleet</b>: <b>inbox-batcher</b> · <a href="board.md">board</a> · <a href="fleet-skills.md">fleet-skills</a> · <a href="sdd.md">sdd</a> &nbsp;·&nbsp; <a href="board.md">board</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
