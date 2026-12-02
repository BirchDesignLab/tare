<picture><source media="(prefers-color-scheme: dark)" srcset="assets/board/banner-dark.svg"><img src="assets/board/banner-light.svg" alt="board, fleet level"></picture>

[Tare](../../README.md) › [docs](../README.md) › fleet › board · [next: fleet skills →](fleet-skills.md)

**One board per repository: each session posts status, asks and rulings to its own file, and every session reads them merged.**

| Level | Default | Option | Command |
|---|---|---|---|
| **fleet** | on at fleet and above | `board`: `auto` · `on` · `off` | `/board` |

A shared `STATUS.md` breaks when many sessions run at once: every writer rewrites the whole file, and the last write wins. The board is the replacement. Each session only ever adds to its own file, and readers merge them, so no post is lost.

## What you see

| Surface | What it shows |
|---|---|
| `/board` pane | This repository's posts from every session, newest first: `[12m ago] ruling · manager (main): Append-only.`, with a button per kind (status, ask, ruling, done, note) to show only that kind |
| Two tools for the model | `mcp__tare__board_post { kind, text }` and `mcp__tare__board_read { sinceMinutes?, kind?, limit }`. Both are deferred: listed by name only, so they cost little until a model loads them |
| A refused edit | Only with `boardFiles` set: an Edit or Write to a matching file is refused with one line telling the model to post to the board instead |

## What it saves

Not measured yet. A shared status file costs a Read of the whole file before each update and an Edit after it, in every session, and loses posts when two sessions write at once. A post costs one short tool call. Comparing the Read and Edit calls on the shared file before and after would measure it.

## Turn it on

It comes with Tare; there is nothing separate to install. The fleet level includes it. Set the `board` option to `off` to remove the tools and the command. Models use the board only when told to: the fleet skills (lean-manager, lean-handoff) say so.

## Commands

| Command | Does |
|---|---|
| `/board` | Reads the board and opens the pane (as text where no pane is placed) |
| `/board post [kind] <text>` | Posts as you. The kind is `note` unless the first word is a kind: `/board post ruling ship it Friday` |
| `/board export <path>` | Writes the board as Markdown for a person to read: a section per kind, rulings first, newest first. A relative path is from the session's folder |
| `/board demo pane` | Draws the pane with sample posts; nothing is read or written. `demo off` clears it |

If something other than Tare already lists `/board`, the command is `/tareboard`.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the row shows while board is on.

| Option | Default | What it does |
|---|---|---|
| `boardFiles` | empty | Globs, separated by commas, e.g. `STATUS.md`. Relative to the session's folder; a glob with no slash matches the file name in any folder. An Edit or Write to a match is refused, and the model is told to post instead. Empty: nothing is refused. Edits are never turned into posts |

</details>

<details><summary><b>How it works</b></summary>

- What is stored, in plain text: one file per session, `<config>/tare/board/<repo key>/<session id>.jsonl`. Each line is one post: the time, the session id, its label, its branch, the kind and the text (2,000 characters at most; longer text is cut). The label is the one the sessions feature keeps for the session when its prompt text is on, else the work tree's folder name. The branch is git's at the time of the post.
- The repo key is the repository's main root (`$.session.repo().root`) as a folder name, so a worktree and its main checkout share one board. Outside a repository it is the session's folder.
- A session writes only its own file. The engine offers no append to a mod, so a post rewrites that file whole from what the session already holds; posts made at once wait for each other.
- Reading lists the folder, parses every file and merges the posts by time. A line that does not parse (a torn last line from a write cut short, a hand edit) is skipped, never fatal.
- `board_read` returns the newest `limit` posts (20, at most 100) that pass the filters, oldest first. `sinceMinutes` keeps the last N minutes; `kind` keeps one kind.
- The tools are registered deferred at session start. A failure to read or write answers the tool call with one line and logs to the debug log. The refusal of a listed file is the only deliberate deny; anything that goes wrong while checking it lets the edit run.

</details>

<details><summary><b>Limits</b></summary>

- Nothing is pruned: each session's file keeps every post, and a post rewrites the file, so a session with thousands of posts writes a larger file each time.
- The board is per machine: it lives under the config folder, not in the repository.
- Whether `$.session.repo()` gives the main root in every worktree layout is not checked beyond git's own worktrees.
- A `boardFiles` glob is matched without case, and a shell command that writes the file (`echo >> STATUS.md`) is not refused.
- Desktop app: the pane has not been checked there yet. `/board demo pane` draws it with sample data for that check, or use [`/tare check`](check-and-doctor.md).

</details>

---
<sub>← <a href="inbox-batcher.md">inbox batcher</a> &nbsp;·&nbsp; <b>fleet</b>: <a href="inbox-batcher.md">inbox-batcher</a> · <b>board</b> · <a href="fleet-skills.md">fleet-skills</a> · <a href="sdd.md">sdd</a> &nbsp;·&nbsp; <a href="fleet-skills.md">fleet skills</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
