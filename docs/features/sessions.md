<img src="assets/sessions/banner.svg" alt="sessions, core level">

[Tare](../../README.md) › [docs](../README.md) › core › sessions · [next: look →](look.md)

**Every session leaves a small presence file; `/sessions` lists the live ones and how to resume the recent ones.**

| Level | Default | Option | Command |
|---|---|---|---|
| **core** | on at core and above | `sessions`: `auto` · `on` · `off` | `/sessions` |

## What you see

| Surface | What it shows |
|---|---|
| `/sessions` pane, Live | Every live session on the machine, most urgent first (past the 300k line, then a cache about to go cold, then the rest), each row saying where its cache stands, `demo · lane-a · ctx 268k · cools in 7m · idle 1m · PR #12 CI failed 2` (`past the line`, `cache 52m` or `cache cold` on the others), its last answer below when prompt text is kept, and its actions: **Keep warm · $** and **Let it cool** on a cooling row, **Open** on the other sessions, and **Hand off · $** on this session's own row only, and only past the line or while its cache cools. **Open** copies the line that resumes that session and says it is open in another window: it never types into your prompt box, because another session cannot be handed off from here and resuming a live one by mistake is unsafe |
| `/sessions` pane, Recent | Sessions that ended or went quiet, newest first (12 at most), each with the line that resumes it, `cd C:/git/demo; claude --resume <id>`, and the handoff it saved, if any |

A session is live while it has not ended and its file was written in the last five minutes (a two-minute heartbeat keeps it so). The pane reads the files when it opens; **Refresh** reads them again.

## What it saves

Not measured yet. The pane answers "what is running, and where was I" with no model call; a manager session asking the app for its session list, usage and events spends tokens on each answer. Comparing a manager's spend on those calls before and after would measure it.

## Turn it on

It comes with Tare; there is nothing separate to install. The core level includes it. Set the `sessions` option to `off` to stop the presence file and the command.

## Commands

| Command | Does |
|---|---|
| `/sessions` | Reads the presence files and opens the pane (as text where no pane is placed) |
| `/sessions demo pane` | Draws the pane with sample sessions; nothing is read or written. `demo off` clears it |

If something other than Tare already lists `/sessions`, the command is `/lanes`.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while sessions is on.

| Option | Default | What it does |
|---|---|---|
| `sessionsPrompts` | off | Keep the first prompt (80 characters, the row's label), the last prompt and the last answer in the presence file, in plain text. Off: none is stored, and the row is named by its folder and branch |
| `sessionsSayChars` | `160` | With prompt text kept, how much of the last prompt and answer is kept |

</details>

<details><summary><b>How it works</b></summary>

- One file per session: `<config>/tare/sessions/<YYYY-MM>/<session id>.json`, the month (UTC) the process started. A session writes only its own file; readers merge everyone's, this month and last, the newest per session id.
- The file holds the session id, start and last-seen times, the folder, the work tree (`git rev-parse --show-toplevel`, one per worktree), the repo's main root, the branch, the turn state (running or idle, since when), context tokens from the engine's measure, and fields other Tare features publish (radar's PR and CI, a saved handoff's path). Prompt text only with `sessionsPrompts` on.
- Written at once at session start and at its end; changes in between (a prompt you type, a turn starting or ending, a new context size, a published field) go in one write 15 seconds after the first; turf's touch alone is written at once. The branch and tree are read again at each turn's start.
- Other features read the files through `shared/peers.ts` (`readPeers`, kept 20 seconds; a caller can ask for fresher with `maxAgeMs`, as turf does before a write); a feature puts its own fields in this session's file with `publish`.

</details>

<details><summary><b>Limits</b></summary>

- Nothing is pruned: a file per session stays under the config folder. Readers look at two months only.
- A session killed without its end event stays live for up to five minutes, then shows in Recent as last seen.
- The rows cannot show the app's own session title: a mod cannot read it. Whether `claude --resume` brings a desktop session back into the app's list is not checked.
- With prompt text off (the default), sessions in one folder on one branch look alike; the resume line tells them apart.
- Desktop app: the pane has not been checked there yet. `/sessions demo pane` draws it with sample data for that check, or use [`/tare check`](check-and-doctor.md).

</details>

---
<sub>← <a href="tiering-guard.md">tiering guard</a> &nbsp;·&nbsp; <b>core</b>: <a href="usage-meter.md">usage-meter</a> · <a href="lean-gate.md">lean-gate</a> · <a href="tiering-guard.md">tiering-guard</a> · <b>sessions</b> · <a href="look.md">look</a> · <a href="feedback.md">feedback</a> &nbsp;·&nbsp; <a href="look.md">look</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
