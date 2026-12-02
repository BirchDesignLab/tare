# docs

**Every page of Tare's docs, in the order of the scale.** The front page is the [root README](../README.md); the plugin's own page, with every command and option, is [tare/README.md](../tare/README.md).

Each feature page opens on a plate: the scale below is the whole catalogue, and its needle marks the page. The numbers below are the plates'. They change when a feature is added, so no page quotes one in prose.

## Features

One page each: what it does, what you see, its command, options and limits.

### core: see the spend

| | Page | What it does |
|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/usage-meter/icon-dark.svg"><img src="features/assets/usage-meter/icon-light.svg" width="40" alt="usage-meter icon"></picture> | **[usage-meter](features/usage-meter.md)**<br>No. 01 | What every model call costs, on screen, with a price on anything that would rebuild the prompt cache. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/lean-gate/icon-dark.svg"><img src="features/assets/lean-gate/icon-light.svg" width="40" alt="lean-gate icon"></picture> | **[lean-gate](features/lean-gate.md)**<br>No. 02 | MCP servers, skills, agents and other plugins stay out of the prompt until you turn them on. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/tiering-guard/icon-dark.svg"><img src="features/assets/tiering-guard/icon-light.svg" width="40" alt="tiering-guard icon"></picture> | **[tiering-guard](features/tiering-guard.md)**<br>No. 03 | Every subagent runs on the model and effort you meant, not silently on your main model. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/sessions/icon-dark.svg"><img src="features/assets/sessions/icon-light.svg" width="40" alt="sessions icon"></picture> | **[sessions](features/sessions.md)**<br>No. 04 | Every session leaves a small presence file; /sessions lists the live ones and how to resume the recent ones. |

### flow: fewer wasted round trips

| | Page | What it does |
|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/radar/icon-dark.svg"><img src="features/assets/radar/icon-light.svg" width="40" alt="radar icon"></picture> | **[radar](features/radar.md)**<br>No. 05 | Git, the PR and CI, watched with no model tokens, so Claude ends its turn instead of polling. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/turf/icon-dark.svg"><img src="features/assets/turf/icon-light.svg" width="40" alt="turf icon"></picture> | **[turf](features/turf.md)**<br>No. 06 | Says when another live session in the same work tree touched the file you are about to change. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/fanout/icon-dark.svg"><img src="features/assets/fanout/icon-light.svg" width="40" alt="fanout icon"></picture> | **[fanout](features/fanout.md)**<br>No. 07 | Counts the main thread’s subagents and what their reports cost the context; warns before a fan-out floods it. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/papercut/icon-dark.svg"><img src="features/assets/papercut/icon-light.svg" width="40" alt="papercut icon"></picture> | **[papercut](features/papercut.md)**<br>No. 08 | Stops the shell and Edit slips that fail every time, and flags waste where it starts. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/checks/icon-dark.svg"><img src="features/assets/checks/icon-light.svg" width="40" alt="checks icon"></picture> | **[checks](features/checks.md)**<br>No. 09 | Runs the check you set after each edit, and your tests when a turn that edited is done. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/shadow-undo/icon-dark.svg"><img src="features/assets/shadow-undo/icon-light.svg" width="40" alt="shadow-undo icon"></picture> | **[shadow-undo](features/shadow-undo.md)**<br>No. 10 | Undo for what /rewind cannot reach: shell commands, formatters, code generators and subagents. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/condense/icon-dark.svg"><img src="features/assets/condense/icon-light.svg" width="40" alt="condense icon"></picture> | **[condense](features/condense.md)**<br>No. 11 | A long test, lint or build run that passed reaches the model as its first and last lines. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/handoff/icon-dark.svg"><img src="features/assets/handoff/icon-light.svg" width="40" alt="handoff icon"></picture> | **[handoff](features/handoff.md)**<br>No. 12 | Write the session’s handoff from the prompt cache, review it, and start fresh. |

### fleet: run a manager and its lanes

| | Page | What it does |
|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/inbox-batcher/icon-dark.svg"><img src="features/assets/inbox-batcher/icon-light.svg" width="40" alt="inbox-batcher icon"></picture> | **[inbox-batcher](features/inbox-batcher.md)**<br>No. 13 | Holds lane messages while a manager session is idle and delivers them as one digest. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/board/icon-dark.svg"><img src="features/assets/board/icon-light.svg" width="40" alt="board icon"></picture> | **[board](features/board.md)**<br>No. 14 | One board per repository: sessions post status, asks and rulings; every session reads them merged. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/fleet-skills/icon-dark.svg"><img src="features/assets/fleet-skills/icon-light.svg" width="40" alt="fleet-skills icon"></picture> | **[fleet-skills](features/fleet-skills.md)**<br>No. 15 | Five skills for running a manager and its lane sessions with small contexts and one message per stop. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/sdd/icon-dark.svg"><img src="features/assets/sdd/icon-light.svg" width="40" alt="sdd icon"></picture> | **[sdd](features/sdd.md)**<br>No. 16 | Subagent-driven development as three Workflow scripts: implement, review, rule and gate each task. |

### every level

| | Page | What it does |
|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/check-and-doctor/icon-dark.svg"><img src="features/assets/check-and-doctor/icon-light.svg" width="40" alt="check-and-doctor icon"></picture> | **[check-and-doctor](features/check-and-doctor.md)**<br>No. 00 | Two commands that come with every level: bring up each surface Tare draws, and check the setup. `/tare check`, `/tare doctor`. |

## Other pages

| File | What it is |
|---|---|
| [desktop-check-steps.md](desktop-check-steps.md) | What each row of the `/tare check` pane tests in the Claude desktop app, and when to mark it Wrong. |
| [../scripts/probes/handoff-fork/RESULTS.md](../scripts/probes/handoff-fork/RESULTS.md) | The measured run behind handoff's cache-written handoff. |

Repo-level pages live at the root: [README](../README.md), [CONTRIBUTING](../CONTRIBUTING.md), [SECURITY](../SECURITY.md), [CHANGELOG](../CHANGELOG.md).
