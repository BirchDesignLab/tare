# docs

**Every page of Tare's docs, in the order of the scale.** The front page is the [root README](../README.md); the plugin's own page, with every command and option, is [tare/README.md](../tare/README.md).

Each feature page opens on a plate: the scale below is the whole catalogue, and its needle marks the page. The numbers below are the plates'. They change when a feature is added, so no page quotes one in prose.

## Features

One page each: what it does, what you see, its command, options and limits.

### core: see the spend

| | Page | What it does |
|---|---|---|
| <img src="features/assets/usage-meter/icon.svg" width="40" alt="usage-meter icon"> | **[usage-meter](features/usage-meter.md)**<br>No. 01 | What every model call costs, on screen, with a price on anything that would rebuild the prompt cache. |
| <img src="features/assets/lean-gate/icon.svg" width="40" alt="lean-gate icon"> | **[lean-gate](features/lean-gate.md)**<br>No. 02 | MCP servers, skills, agents and other plugins stay out of the prompt until you turn them on. |
| <img src="features/assets/tiering-guard/icon.svg" width="40" alt="tiering-guard icon"> | **[tiering-guard](features/tiering-guard.md)**<br>No. 03 | Every subagent runs on the model and effort you meant, not silently on your main model. |
| <img src="features/assets/sessions/icon.svg" width="40" alt="sessions icon"> | **[sessions](features/sessions.md)**<br>No. 04 | Every session leaves a small presence file; /sessions lists the live ones and how to resume the recent ones. |
| <img src="features/assets/look/icon.svg" width="40" alt="look icon"> | **[look](features/look.md)**<br>No. 05 | Optional looks for the desktop and mobile apps: Balance, Meniscus and Thermal draw the context and the cache behind the chat. The default is the app’s own look. |
| <img src="features/assets/feedback/icon.svg" width="40" alt="feedback icon"> | **[feedback](features/feedback.md)**<br>No. 06 | Writes what went wrong in a session as small local records, and /gripe notes a complaint; nothing leaves the machine. |

### flow: fewer wasted round trips

| | Page | What it does |
|---|---|---|
| <img src="features/assets/radar/icon.svg" width="40" alt="radar icon"> | **[radar](features/radar.md)**<br>No. 07 | Git, the PR and CI, watched with no model tokens, so Claude ends its turn instead of polling. |
| <img src="features/assets/turf/icon.svg" width="40" alt="turf icon"> | **[turf](features/turf.md)**<br>No. 08 | Says when another live session in the same work tree touched the file you are about to change. |
| <img src="features/assets/fanout/icon.svg" width="40" alt="fanout icon"> | **[fanout](features/fanout.md)**<br>No. 09 | Counts the main thread’s subagents and what their reports cost the context; warns before a fan-out floods it. |
| <img src="features/assets/papercut/icon.svg" width="40" alt="papercut icon"> | **[papercut](features/papercut.md)**<br>No. 10 | Stops the shell and Edit slips that fail every time, and flags waste where it starts. |
| <img src="features/assets/checks/icon.svg" width="40" alt="checks icon"> | **[checks](features/checks.md)**<br>No. 11 | Runs the check you set after each edit, and your tests when a turn that edited is done. |
| <img src="features/assets/shadow-undo/icon.svg" width="40" alt="shadow-undo icon"> | **[shadow-undo](features/shadow-undo.md)**<br>No. 12 | Undo for what /rewind cannot reach: shell commands, formatters, code generators and subagents. |
| <img src="features/assets/condense/icon.svg" width="40" alt="condense icon"> | **[condense](features/condense.md)**<br>No. 13 | A long test, lint or build run that passed reaches the model as its first and last lines. |
| <img src="features/assets/handoff/icon.svg" width="40" alt="handoff icon"> | **[handoff](features/handoff.md)**<br>No. 14 | Write the session’s handoff from the prompt cache, review it, and start fresh. |

### fleet: run a manager and its lanes

| | Page | What it does |
|---|---|---|
| <img src="features/assets/inbox-batcher/icon.svg" width="40" alt="inbox-batcher icon"> | **[inbox-batcher](features/inbox-batcher.md)**<br>No. 15 | Holds lane messages while a manager session is idle and delivers them as one digest. |
| <img src="features/assets/board/icon.svg" width="40" alt="board icon"> | **[board](features/board.md)**<br>No. 16 | One board per repository: sessions post status, asks and rulings; every session reads them merged. |
| <img src="features/assets/fleet-skills/icon.svg" width="40" alt="fleet-skills icon"> | **[fleet-skills](features/fleet-skills.md)**<br>No. 17 | Five skills for running a manager and its lane sessions with small contexts and one message per stop. |
| <img src="features/assets/sdd/icon.svg" width="40" alt="sdd icon"> | **[sdd](features/sdd.md)**<br>No. 18 | Spec-driven development as three Workflow scripts: implement, review, rule and gate each task. |

### every level

| | Page | What it does |
|---|---|---|
| <img src="features/assets/check-and-doctor/icon.svg" width="40" alt="check-and-doctor icon"> | **[check-and-doctor](features/check-and-doctor.md)**<br>No. 00 | Two commands that come with every level: bring up each surface Tare draws, and check the setup. `/tare check`, `/tare doctor`. |

## Other pages

| File | What it is |
|---|---|
| [desktop-check-steps.md](desktop-check-steps.md) | What each row of the `/tare check` pane tests in the Claude desktop app, and when to mark it Wrong. |
| [feedback-format.md](feedback-format.md) | The signal records tare and Centimanus write, and the digest that turns them into issues and checks the fixes. |
| [../scripts/probes/handoff-fork/RESULTS.md](../scripts/probes/handoff-fork/RESULTS.md) | The measured run behind handoff's cache-written handoff. |

Repo-level pages live at the root: [README](../README.md), [CONTRIBUTING](../CONTRIBUTING.md), [SECURITY](../SECURITY.md), [CHANGELOG](../CHANGELOG.md).
