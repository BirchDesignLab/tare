<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/hero-dark.svg">
  <img src="assets/brand/hero-light.svg" alt="Tare, a plugin for Claude Code: see what every call costs, then spend less of it" width="100%">
</picture>

**See what every Claude Code call costs, then spend less of it.**

[![Claude Code 2.1.308 or later](https://img.shields.io/badge/Claude%20Code-2.1.308%2B-d97757)](#requirements)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Version 1.3.3](https://img.shields.io/badge/version-1.3.3-555)](CHANGELOG.md)

</div>

One plugin for Claude Code, three levels: **core** prices every call, keeps the prompt lean and lists your sessions, **flow** catches the slips that cost round trips, **fleet** runs a manager session and its lanes. No server, no telemetry.

```
claude plugin marketplace add BirchDesignLab/tare
claude plugin install tare@tare
```

Start a session and core is on. `/tare` says what is on, and why.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/demo/hero-cast-light.svg">
  <img src="assets/demo/hero-cast.svg" alt="Animated terminal: a Claude Code session with Tare, its one status entry updating with context, cost per call, the PR and the subagent mix as the session works" width="100%">
</picture>

## Three levels

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/levels-dark.svg">
  <img src="assets/brand/levels-light.svg" alt="Three stacked levels: core holds usage-meter, lean-gate and tiering-guard; flow adds radar, papercut, shadow-undo and handoff; fleet adds inbox-batcher, fleet-skills and sdd" width="100%">
</picture>

Each level holds the one before it. Change it with `/tare level flow`; tare reloads with the new level (if the change does not show, `/reload-plugins`). Every feature also has its own `auto`, `on` or `off` in the plugin's options, which wins over the level.

### core: see the spend

| | Feature | What you see |
|---|---|---|
| <img src="docs/features/assets/usage-meter/icon.svg" width="40" alt="usage-meter icon"> | **[usage-meter](docs/features/usage-meter.md)**<br>Every model call priced, in a local ledger; says when the 5h and 7d limits fill. | `44k ctx · $0.02/call · session $0.05 · Nov $4.10 · 5h 22% · cache 1h` |
| <img src="docs/features/assets/lean-gate/icon.svg" width="40" alt="lean-gate icon"> | **[lean-gate](docs/features/lean-gate.md)**<br>Other extensions stay out of the prompt until you let them in. `/lean audit` weighs your instruction files. | `16 off · ~8.2k tok kept out` |
| <img src="docs/features/assets/tiering-guard/icon.svg" width="40" alt="tiering-guard icon"> | **[tiering-guard](docs/features/tiering-guard.md)**<br>Subagents run on the model and effort you meant. | `find loader [lookup: haiku]` |
| | **[sessions](docs/features/sessions.md)**<br>Every session leaves a presence file; `/sessions` lists the live and the recent. | `demo · lane-a · ctx 120k · idle 1m · PR #12 CI failed 2` |

### flow: fewer wasted round trips

| | Feature | What you see |
|---|---|---|
| <img src="docs/features/assets/radar/icon.svg" width="40" alt="radar icon"> | **[radar](docs/features/radar.md)**<br>Watches git, the PR and CI at zero tokens; names a file another worktree's branch also changed. | `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 · 1 failed` |
| | **[turf](docs/features/turf.md)**<br>Says when another live session touched the file you edit, or a git command could take its work. | `turf: the session on lane-a touched src/a.ts 3m ago in this work tree: re-read it before building on it.` |
| | **[fanout](docs/features/fanout.md)**<br>Counts subagents and what their reports cost the context; warns before a fan-out floods it. | `fanout: 4 subagents out at ~9k each would take the context from ~120k to ~156k` |
| <img src="docs/features/assets/papercut/icon.svg" width="40" alt="papercut icon"> | **[papercut](docs/features/papercut.md)**<br>Rescues near-miss Edits, refuses shell slips, hints at waste. | `papercut: old_string differed from the file only in line endings; matched one place and applied it` |
| | **[checks](docs/features/checks.md)**<br>Runs the check you set after each edit, and your tests when a turn that edited ends. Inert until you set one. | ``checks: `npm test` failed (exit 1); follow-up turn 1 of 1 started (it costs tokens you did not type).`` |
| <img src="docs/features/assets/shadow-undo/icon.svg" width="40" alt="shadow-undo icon"> | **[shadow-undo](docs/features/shadow-undo.md)**<br>Undo for the shell and agent writes `/rewind` misses. | `#3 · 14:02 · Bash: npm run gen · 3 changed paths` |
| | **[condense](docs/features/condense.md)**<br>A long passing test, lint or build run reaches the model as its head and tail. Off until you set `condenseMode`. | `... 287 lines left out by tare condense; full output: ~/.claude/tare/condense/<session>/3.txt ...` |
| <img src="docs/features/assets/handoff/icon.svg" width="40" alt="handoff icon"> | **[handoff](docs/features/handoff.md)**<br>Writes the handoff from the cache, then starts fresh. `/rule` rulings survive compaction. | `written from the cache (read 212k, wrote 9k)` |

### fleet: run a manager and its lanes

| | Feature | What you see |
|---|---|---|
| <img src="docs/features/assets/inbox-batcher/icon.svg" width="40" alt="inbox-batcher icon"> | **[inbox-batcher](docs/features/inbox-batcher.md)**<br>Holds lane messages for an idle manager, then one digest. | `inbox 2 held · digest 7m` |
| | **[board](docs/features/board.md)**<br>An append-only board per repository: sessions post status, asks and rulings, and read them merged. | `[12m ago] ruling · manager (main): Append-only.` |
| <img src="docs/features/assets/fleet-skills/icon.svg" width="40" alt="fleet-skills icon"> | **[fleet-skills](docs/features/fleet-skills.md)**<br>Manager, lane and planner skills, with the message format. | `LANE · BRANCH · HEAD · ASK · OPTIONS` |
| <img src="docs/features/assets/sdd/icon.svg" width="40" alt="sdd icon"> | **[sdd](docs/features/sdd.md)**<br>Subagent-driven development as workflows, set up by `/sdd install`. | `sdd-task: implement → review → rule → fix → gate` |

Figures above are sample data. Each feature's page has its commands, options and limits.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/demo/levels-cast-light.svg">
  <img src="assets/demo/levels-cast.svg" alt="Animated terminal: /tare lists the core features as on, /tare level flow raises the level, and radar, papercut, shadow-undo and handoff come on" width="100%">
</picture>

## Without and with

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/demo/without-with-light.svg">
  <img src="assets/demo/without-with.svg" alt="Side by side: a Claude Code session without Tare, where cost and context are invisible, and the same session with it, where each call's cost, the context size and what the prompt carries are on screen" width="100%">
</picture>

## A first session

1. **Before you type**, the band above the prompt says what lean-gate keeps out; **Manage** opens `/lean`.
2. **After the first answer**, the status entry shows context, cost per call, the session, the month, limits and the cache; `/meter backfill` once imports past sessions.
3. **When a subagent runs**, the entry adds the model mix; a fan-out at xhigh or max asks first, with its price.
4. **When something needs you**, the band warns of a large context (**Hand off**), an expiring cache (**Keep warm**), a rate limit past 80% or a month over budget. One row at a time, the most urgent first.
5. **At flow**, radar adds the PR and CI to the entry and wakes the session that pushed when its CI finishes; `/snapback` undoes a shell command that went wrong.
6. **Any time**, `/tare` lists each feature, on or off and why; `/tare doctor` checks the setup.

## Measured

- **A smaller first request.** A headless session's first request, on the author's setup: 53.0k input tokens with no gate, 38.9k with lean-gate, 27.1k with the Artifact tool deferred too (Haiku 5.5; [lean-gate](docs/features/lean-gate.md)).
- **Shorter tool descriptions.** lean-gate's opt-in trims take a first request from 39,337 to 36,878 input tokens, -6.2% ([lean-gate](docs/features/lean-gate.md)).
- **A handoff without the rebuild.** At 300k context, the cache-written handoff read 289k tokens from the cache and wrote 13k, where a cold resume of the same session wrote 246k of cache again ([the probe's results](scripts/probes/handoff-fork/RESULTS.md)).

No overall saving is claimed: a before-and-after census of real sessions has not shown a clear win yet. usage-meter is there so you can measure your own.

## Requirements

- **Claude Code 2.1.308 or later.** `/tare doctor` says if yours is older.
- **git** for radar, turf, shadow-undo and the commit counts in `/meter-report`. **gh**, signed in, is optional: radar uses it for the PR and CI, `/meter-report` for PR counts.
- **Node** 24.22.1 or later (24.x) for `/meter backfill`, `/sdd install` and the repo scripts.
- **Platform.** Built and checked on Windows 11. The terminal is checked; the desktop app in part ([what each check covers](docs/desktop-check-steps.md)). macOS and Linux are not checked yet. papercut's Windows rules (command length, Python encoding, PowerShell 5.1 syntax) fire only on Windows.
- **What goes out.** Tare runs no server and sends no telemetry. Its model calls go through Claude Code and are priced in the ledger: tiering-guard's small Haiku router call, the cache ping when you press **Keep warm** (or on its own, if you set the keeper to auto), `/meter ask`, and handoff's writing call. Three features can start a turn you did not type: radar's wake-up when a PR or CI you have a stake in has news, inbox-batcher's digest in a manager session, and checks' follow-up turn when you set a done command and its tests fail. checks runs the commands you set, and nothing else. radar and `/meter-report` call `gh`; on an Azure DevOps repo radar calls `az`. Details in [SECURITY.md](SECURITY.md).

## On a Team or Enterprise seat

Claude Code loads a built-in guard (`cc-plugin-sec-default`) ahead of every mod you install when the session runs on a Team or Enterprise `/login`, or when the machine has managed settings or a `managed-mcp.json` file. Where it loads, a user-installed mod's hooks on some events never run: settings-hook events (`classic.*`), the system prompt (`prompt.compose`), the messages Claude Code adds for Claude (`prompt.attachment`), compaction (`session.compact`) and a few more, and the descriptions of the organization's own tools (`tool.describe`); the full list is under "Know which hooks of a user's mod don't run" in [Manage mods for your organization](https://code.claude.com/docs/en/plugins/mods/admin). Tare cannot tell from inside whether that is so; on Claude Code 2.1.299 or later, the **Errors** tab of `/plugin` notes it and names the hooks. `/tare doctor` points here. What stops there:

- **lean-gate**: the skill listing, the deferred-tools notice, MCP server instructions and classic plugins' hook context are no longer filtered, so an off group's skills, tool names, instructions and hook text still reach Claude (calls to its skills and MCP tools are still refused). It cannot defer or count the tools of the organization's managed MCP servers. Built-in tool deferral and trims, and other MCP servers, work as before.
- **fleet-skills**, while lean-gate is off: below the fleet level the fleet skills stay in the skill listing; a Skill call to one is still refused.
- **usage-meter**: a rebuild is never named `tools changed`, `system prompt changed` or `compaction` (it reads another cause or `unknown`), and carry is not reset after a compaction, so `/meter waste` counts it too high.
- **handoff**: compaction is Claude Code's own, with no handoff-shaped summary and no saved span for recall. The toast pricing a cold resume against a handoff does not show.

Everything else runs as usual. An administrator can let these hooks run by installing Tare as the organization's own mod, listed in `prependPlugins` with `sec-default@builtin` ([how](https://code.claude.com/docs/en/plugins/mods/admin#install-your-organizations-mods)). Where the organization sets `allowManagedModsOnly`, no hook of a Tare you installed yourself runs at all.

## Developing

Tare is one person's project, kept to a narrow scope. Issues with bug reports and ideas are welcome; for a change, please open an issue first. [CONTRIBUTING.md](CONTRIBUTING.md) says how that works and lists the checks a pull request runs. Forks are welcome too (MIT).

tare is read from `tare/`: edit it, then `/reload-plugins` in a session. A feature lives in `tare/hooks/features/<name>/`, its tests in `tare/tests/<name>/`; [how a feature is built](tare/hooks/features/README.md). Brand assets: `node scripts/brand/build-all.mjs`. Demo casts: `node scripts/screenshots/build-casts.mjs`.

## More

[Features](docs/README.md) · [The plugin's page](tare/README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · MIT [license](LICENSE)
