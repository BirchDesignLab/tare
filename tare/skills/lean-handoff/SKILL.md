---
name: lean-handoff
description: Use when a session hands over (a lane at a logical stop, a manager near its line) or when STATUS needs a link. Gives the handoff and STATUS templates and where each kind of record lives.
---

# Handoff and STATUS

State lives in files so a fresh session starts small. A handoff is one new dated file, never appended to. Write rulings to their home first, then the handoff.

## Where records go

| Record | Home |
|---|---|
| Architecture or policy decision | ADR `docs/decisions/NNNN-*.md`, listed in its README |
| Decision waiting on the developer | an issue labeled `decision`; closes when ruled |
| Ruling on one issue | a comment starting "Ruling:" (who, when, what, why) |
| Ruling spanning a phase | "Rulings" section at the end of the plan |
| Handoff | `docs/handoffs/<MM-DD-YY>-<lane>.md`, committed with the lane's last change |
| Working scratch (ledgers, review files) | an ignored folder; promote anything later work depends on |

## Handoff template

```
# Handoff <MM-DD-YY>: <lane>, <one-line state>

## State
- Branch <git branch --show-current>, head <git rev-parse --short HEAD>; pushed: yes or no; PR: link or none.
- Done: ... Not done: ... Not verified: ...

## Rulings this depends on
- Links to where each is recorded.

## Next step
The single next action, with the commands.

## Resume prompt
A self-contained prompt for a fresh session: repo, lane, files to read first, scope, done means.
```

Branch and sha come from git in the same command; never from memory.

A handoff file is written once and never appended to. If today's file for this lane exists, the new one is `<MM-DD-YY>-<lane>-2.md`, then `-3`.

## STATUS template

`STATUS.md` links the latest handoff per track and holds nothing that grows.

```
# STATUS (updated <MM-DD-YY>)

| Track | State | Latest handoff |
|---|---|---|
| <track> | <one line> | [<file>](docs/handoffs/<file>) |

Waiting on the developer: issue links, or none
```

Edit the row; do not append history. History is the handoff files and git.

When `mcp__tare__board_post` is listed (Tare's board is on), many sessions post their state there instead: `kind: status` with the one-line state and the handoff path, `done` when the track ends. The board never loses a post to a concurrent write; `/board export STATUS.md` writes a readable copy. Keep STATUS.md only where the developer wants a committed file.

Several sessions share this file, each on its own branch. Edit only your own track's row, read the file again right before you edit it, and leave the other rows as you found them: a row you did not write is another session's record.
