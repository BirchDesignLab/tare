<img src="assets/fleet-skills/banner.svg" alt="fleet-skills, fleet level">

[Tare](../../README.md) › [docs](../README.md) › fleet › fleet-skills · [next: sdd →](sdd.md)

**Five skills for running a manager and its lane sessions with small contexts and one message per stop.**

| Level | Default | Option | Command |
|---|---|---|---|
| **fleet** | on at fleet and above | `fleetSkills`: `auto` · `on` · `off` | none (skills: `tare:lean-manager` and four more) |

<img src="assets/fleet-skills/demo.svg" alt="A lane stops and sends its manager one structured message with the branch, the head sha from git, one ask and numbered options; the manager answers with a number." width="100%">

## What you see

| Skill | What it gives |
|---|---|
| `tare:lean-manager` | Roles, usage checks and handover lines, private to the manager: `inline build lane: hand over near 35%` |
| `tare:lean-lane-brief` | A lane's start brief, what it carries and leaves out: `Continue shop-api: lane-a, CSV export for orders.` |
| `tare:lean-planner-brief` | A planner's brief and what a lane-ready plan holds: `Plan shop-api: CSV export for orders.` |
| `tare:lean-lane-message` | One structured message per lane stop, shas from git: `ASK: ruling needed` then `OPTIONS: 1. ...` |
| `tare:lean-handoff` | Handoff and STATUS templates, and where each record lives: `docs/handoffs/11-30-26-lane-a.md` |

Plain text: the skills add no hooks. They are in the skill listing only at the fleet level, or with `fleetSkills` set to `on`.

## What it saves

Not measured yet. [usage-meter](usage-meter.md)'s ledger records context size and cost per call for every session; comparing manager and lane sessions run with these skills against ones run without would measure it.

## Turn it on

It comes with Tare; there is nothing separate to install. The fleet level includes it: `/tare level fleet`, or set the `fleetSkills` option to `on`.

## Commands

None. Each skill can also be called by name, such as `/tare:lean-manager`.

<details><summary><b>Settings</b></summary>

None beyond `fleetSkills`. The thresholds live in the `tare:lean-manager` skill text.

</details>

<details><summary><b>How it works</b></summary>

The levers are smaller contexts (hand over near 300k tokens and keep state in files), fewer calls per wake (one message per stop) and a cheaper router (a Sonnet manager that sends a real ruling to a one-shot Opus subagent).

- **`tare:lean-manager`.** Roles: a planner writes plans, a lane implements one, the manager briefs lanes, rules on their questions, approves pushes and tracks every lane; the developer merges every PR. One lane needs no manager; two or more get one. The manager alone reads context and the 5-hour and weekly windows, with `get_usage` on each lane's session id, never a lane's own claim. It checks at each lane message, before approving a push, before a new job and before a workflow launch. Its thresholds, soft and private:

  | What | Line |
  |---|---|
  | Inline build lane | hand over near 35% of context |
  | Lane mostly running workflows | near 50% |
  | Manager and checker | near 50% |
  | Fable session | run to the work's end; hand over only past 85% |
  | Warn a lane | around 40%: plan the handover point |
  | 5-hour window | past 85-90%: no new jobs or workflows |
  | Weekly window | past 80-90%: same |

  Handover happens at a task or wave boundary, never mid-task. Every sha comes from `git rev-parse` in the same command that uses it.
- **`tare:lean-lane-brief`.** A short template sent as the lane's first message: where state lives, the exact scope, what done means, the branch, distinct ports or scratch names for parallel lanes, the manager's session id. It leaves out context percentages, usage numbers, handover lines and pasted rulings.
- **`tare:lean-planner-brief`.** The planner's brief, and a lane-ready plan: ordered, self-contained tasks with exact paths and commands, independent tasks marked, a Rulings section at the end, open questions recorded as decisions for the developer.
- **`tare:lean-lane-message`.** One message per stop: `LANE`, `BRANCH`, `HEAD`, `STATE`, one `ASK` (push request, ruling needed, finished, blocked), numbered `OPTIONS` with a recommendation, `EVIDENCE` as a path. BRANCH and HEAD come from git in the same command. [inbox-batcher](inbox-batcher.md) checks this format before a lane's message leaves.
- **`tare:lean-handoff`.** A handoff is one new dated file, never appended to; `STATUS.md` links the latest handoff per track and holds nothing that grows. A table says where each record goes: ADRs, decision issues, ruling comments, the plan's Rulings section, handoffs, scratch. A lane in a git worktree writes its handoff to the app's shared notes folder (the app refuses its writes into the main checkout), and the manager copies it in with `node tare/scripts/collect-handoffs.mjs --from <notes> --to <handoffs>`, which never overwrites a different file of the same name.

**Off below fleet.** A plugin's skills load whatever its hooks do, so Tare hides these five while `fleetSkills` is off: they leave the skill listing, and a Skill call to one is refused with a note telling the model to ask you for `/tare level fleet`. With lean-gate on, its own skill filter does this; with lean-gate off, Tare's entry module does.

</details>

<details><summary><b>Limits</b></summary>

- These are instructions; the model follows them or not. The thresholds are working defaults, soft by design.
- `tare:lean-manager` relies on the session tools `get_usage`, `send_message`, `list_sessions` and `list_events`. Where a session lacks them, the manager cannot read a lane's context or message it.
- The paths in the templates (`docs/handoffs/`, `docs/decisions/`, `STATUS.md`) are conventions; adapt them to your repository.
- The five descriptions add about 1k characters to the skill listing in every session where they are on. While the feature is off (below the fleet level on `auto`, or set to `off`), they cost nothing, except on a Team or Enterprise seat or with managed settings, where Claude Code's guard passes the listing filter by and they stay listed (a Skill call to one is still refused; [why](../../README.md#on-a-team-or-enterprise-seat)).
- Desktop app: the skill listing has not been checked there yet; [`/tare check`](check-and-doctor.md) has a row for it.

</details>

---
<sub>← <a href="board.md">board</a> &nbsp;·&nbsp; <b>fleet</b>: <a href="inbox-batcher.md">inbox-batcher</a> · <a href="board.md">board</a> · <b>fleet-skills</b> · <a href="sdd.md">sdd</a> &nbsp;·&nbsp; <a href="sdd.md">sdd</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
