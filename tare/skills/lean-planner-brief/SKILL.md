---
name: lean-planner-brief
description: Use when writing the brief for a planning session, or when a plan will be executed by lane sessions. Gives the planner brief and what a lane-ready plan contains.
---

# Planner brief

A planner writes plans; it does not implement. Its output is files a fresh lane can start from at about 100k tokens.

## Brief template

```
Plan <repo>: <goal in one line>.
Read <spec, handoff and ledger paths>. Audit the code a lane will touch before writing tasks.
Write <plan path> as tasks a lane can run in order. Each task: files touched, the failing test or check first, the commands, done means.
Mark which tasks are independent (separate lanes) and which share files (one lane only).
Record open questions as decisions waiting on the developer; do not guess them.
End with docs/handoffs/<MM-DD-YY>-<plan>.md holding the lane start briefs (lean-lane-brief).
```

## A lane-ready plan

- Tasks ordered and self-contained: no "see above", exact paths, exact commands.
- A "Rulings" section at the end for decisions that span the plan, written there before any lane relies on them.
- Parallel lanes: disjoint file sets, distinct ports or scratch names noted per task.
- No context percentages, no handover lines, no usage numbers. Plans are records and stay as written; the manager reads limits.
- A review level per task if the repo has gates.
