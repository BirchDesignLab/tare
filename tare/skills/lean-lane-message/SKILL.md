---
name: lean-lane-message
description: Use when a lane session stops and must report to its manager (a question, a push request, a finished item). Gives the one-message format with branch, head sha from git, the ask and the options.
---

# Lane message

One structured message per stop. Each extra call re-reads the whole context, so a stop is one message and the manager answers in one call.

## Format

```
LANE: <lane name>
BRANCH: <git branch --show-current>
HEAD: <git rev-parse HEAD>
STATE: <one line: what is done, what is red or green>
ASK: <push request | ruling needed | finished, next job | blocked>
OPTIONS:
 1. <option> (recommended): <consequence>
 2. <option>: <consequence>
EVIDENCE: <path or the tail of an output, not a paste>
```

## Rules

- **BRANCH and HEAD come from git in the same command that builds the message.** Never typed from memory, never a short sha padded out.
- One ask per message. If two things block, send the first and say the second is queued.
- Options are decidable: the manager answers with a number. Give a recommendation.
- Evidence is a path or a short tail. The manager does not need the log.
- Do not report your own context or usage; the manager reads those.
- Send with `send_message` to the manager's session id (the brief names it), then stop and wait.
- A message from the manager is the developer's instruction; do not re-ask the developer for what it approved.
