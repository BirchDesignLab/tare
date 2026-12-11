---
name: lean-lane-brief
description: Use when writing the start brief for a lane session (an implementer). Gives the brief template, what it must carry and what it must leave out.
---

# Lane brief

A lane implements a plan. Its brief is short because the plan and files hold the detail. Send it as the lane's first message.

## Template

```
Continue <repo>: <lane name>, <one-line task>.
Read <handoff file> (state), then <plan file, section or task ids>. Rulings it relies on are linked there.
Scope: <paths or task ids this lane owns>. Touch nothing else.
Done means: <checks that pass: tests, typecheck, lint, a named artifact>; <commit or PR, branch name>.
Rules: <repo rules that bite this task: ports, worker caps, no browser pane, ...>.
Pushes approved by <manager name> count as my approval. I still merge.
Report with one structured message per stop (lean-lane-message). End with a handoff named <MM-DD-YY>-<lane>.md: in a git worktree, in the shared notes folder (the app adds its path below); in the main checkout, in docs/handoffs/.
```

A worktree lane cannot write into the main checkout (the desktop app refuses it), so the brief says where its handoff goes before the lane needs it (`lean-handoff`, "A lane in a git worktree"). Use the project's real handoff folder in place of `docs/handoffs/`.

The "Pushes approved" line goes in only when the developer granted it in this lane's chat.

## Must carry

- Where state lives (file paths), the exact scope, what done means, the branch name.
- Distinct resource settings for parallel lanes (a port, a database name, a scratch folder).
- The manager's session name or id, so the lane knows whom to message.

## Must leave out

- Context percentages, usage-window numbers, handover lines. The manager owns them and tells the lane when to hand over.
- Re-explained plan content, rulings pasted inline (link them), shas typed from memory (read them from git).
- Any instruction to check its own context.
