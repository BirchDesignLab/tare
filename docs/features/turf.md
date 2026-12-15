<img src="assets/turf/banner.svg" alt="turf, flow level">

[Tare](../../README.md) › [docs](../README.md) › flow › turf · [next: fanout →](fanout.md)

**Says when another live session in the same work tree touched the file you are about to change, or when a git command could take its work.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | on at flow and above; needs [sessions](sessions.md) | `turf`: `auto` · `on` · `off` | none |

## What you see

| Surface | What it shows |
|---|---|
| Path note | On the result of an Edit, Write, NotebookEdit or writing shell command: `turf: the session on lane-a touched src/a.ts 3m ago in this work tree: re-read it before building on it.` |
| Git note | On the result of `git stash` and its kin while a peer is live here: `turf: git stash takes every uncommitted change in this tree into the stash, the peer's too: the session on lane-a is live in this work tree. Check with it before relying on the result.` |
| Status segment | `2 peers here`: live sessions in this work tree, at each turn's start and each check |
| Ask | Only with `turfEdits` or `turfGit` set to `ask`: Skip / Change it anyway, or Don't run / Run (the safe choice first) |
| Toast | Once a session, when sessions is off: turf does nothing without it |

By default nothing is refused and nobody is asked: the call runs and its result carries one line, said once per path (or per git command family) per turn. A peer is named by its label when sessions keeps prompt text, else its branch.

## What it saves

Not measured yet. Two sessions editing one file in one checkout lose each other's changes, or build on a version that is gone; one `git stash` or `git reset --hard` takes a peer's whole uncommitted work. The number that would show it: `pub.turf.hits` in the presence files, per week (no script yet).

## Turn it on

It comes with Tare; there is nothing separate to install. The flow level includes it: `/tare level flow`, or set the `turf` option to `on`. It needs `sessions` on (core, on by default): sessions carries turf's record into the presence file.

## Commands

None.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while turf is on. `ask` can only be set in user settings (`~/.claude/settings.json`, `pluginConfigs.tare@tare.options`); project and local settings are ignored for plugin options. The desktop app currently answers the ask without showing it, so ask mode is not a guard there yet; the safe choice is listed first so an unseen answer refuses.

| Option | Default | What it does |
|---|---|---|
| `turfEdits` | `note` | A path a live peer in this tree touched recently. `note`: one line on the result. `ask`: you are asked first; with nobody to ask (`-p`, a background run) an edit is refused once and its retry this turn runs, a shell command is refused until it ends with `# turf-ok`. `off`: no check |
| `turfGit` | `note` | A git command that can take a peer's work while one is live here. `note`: one line on the result. `ask`: you are asked first; with nobody to ask it is refused, naming the peer, until it ends with `# turf-ok`. `off`: no check |
| `turfMinutes` | `15` | A peer's touch older than this is not news |

A shell command with `# turf-ok` in it is never checked.

</details>

<details><summary><b>How it works</b></summary>

- **The record.** After an Edit, Write or NotebookEdit that went through (not refused, no error), the path relative to this session's work tree (`git rev-parse --show-toplevel` of the folder the session runs in now) goes into `pub.turf = { touched: { <path>: <time> }, hits }` of this session's presence file, the newest 300 paths. Shell writes are checked, not recorded: a command does not say which files it changed.
- **The check.** Before the call, the live peers (`shared/peers.ts`, read fresh: at most a second old) whose work tree is this one. An edit's path in a peer's `touched` within `turfMinutes` is a hit. A shell command that is not read-only (shadow-undo's classifier) and names a peer's recent path as a whole word is one too. A shell command whose last `cd`, `pushd` or `Set-Location` before its first git word (links chained with `&&`, `;` or `||`, so one partway through a chain counts) goes to a folder outside this tree, or one that runs `git -C <folder outside>`, is not checked: it works in another repository, whose peers are not this tree's. A folder inside this tree that is a worktree of its own (nested under the main checkout, such as `sandbox/wt/<name>`) is checked against that worktree's peers, never this one's; so is an edit to a file there, which is not recorded as this tree's path. A peer is live while its presence was written within 5 minutes and it has not ended.
- **Git.** A command any piece of which is `git stash` (not `list` or `show`), `reset --hard`, `clean -f`, `checkout -- <path>` or `checkout .`, `restore`, `pull --rebase`, `rebase`, `add -A|.|-u`, `commit -a`, or a branch switch (`switch`, `checkout <branch>`), while a live peer works in this tree.
- **Order.** turf's hook sits outside papercut and shadow-undo, so a refused call leaves no snapshot. Subagents' calls are checked too.
- **Once.** A path's note, and each git family's, is said once per turn; the main thread's next turn starts over.

Every step fails open: a failure inside turf lets the call run unchecked, and the call's result reaches the model unchanged.

</details>

<details><summary><b>Limits</b></summary>

- A peer's touch is written to its presence file as it is recorded and shows here at this session's next write or risky git command (presence is read at most a second old there).
- Only sessions with Tare and sessions on are seen; an editor or a terminal outside Claude Code is not.
- Paths, not lines: two sessions editing different parts of one file are still named.
- Desktop app: a plugin's ask inside a tool call is answered without being shown (see `scripts/probes/turf-ask-stdio.mjs`), with the first option. turf lists the safe choice first (Skip, Don't run), so ask mode refuses there, but nobody is asked. The notes and segment show the same way.

</details>

---
<sub>← <a href="radar.md">radar</a> &nbsp;·&nbsp; <b>flow</b>: <a href="radar.md">radar</a> · <b>turf</b> · <a href="fanout.md">fanout</a> · <a href="papercut.md">papercut</a> · <a href="checks.md">checks</a> · <a href="shadow-undo.md">shadow-undo</a> · <a href="condense.md">condense</a> · <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <a href="fanout.md">fanout</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
