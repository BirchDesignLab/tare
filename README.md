<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/hero-dark.svg">
  <img src="assets/brand/hero-light.svg" alt="Tare, a plugin for Claude Code. Calls land on a zeroed scale (Balance), the level rises to the 300k line (Meniscus), and crossing it lights 'Hand off · $0.15' (Thermal). Then it settles on Balance at 214k, 86k to the line." width="100%">
</picture>

**See what every Claude Code call costs, then spend less of it.**

[![Claude Code 2.1.331 or later](https://img.shields.io/badge/Claude%20Code-2.1.331%2B-2b4f8e?labelColor=1d1b17)](#requirements)
[![MIT license](https://img.shields.io/badge/license-MIT-2b4f8e?labelColor=1d1b17)](LICENSE)
[![Version 1.6.0](https://img.shields.io/badge/version-1.6.0-2b4f8e?labelColor=1d1b17)](CHANGELOG.md)

</div>

One plugin for Claude Code, three levels: **core** prices every call, keeps the prompt lean and lists your sessions, **flow** catches the slips that cost round trips, **fleet** runs a manager session and its lanes. No server, no telemetry.

## Install

```
claude plugin marketplace add BirchDesignLab/tare
claude plugin install tare@tare
```

Start a session: core is on. `/tare` says what is on, and why.

## Read the status line

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/status-line-dark.svg">
  <img src="assets/brand/status-line-light.svg" alt="Tare's status entry, 214k ctx · $0.11/call · session $3.80 · Dec $41.20 · 5h 38%→15:40 · cache 52m, with its six parts numbered one to six" width="100%">
</picture>

1. **Context**, in tokens. Past 300k the entry adds `▲ line`, and the band offers **Hand off**.
2. **Per call**: the average of the last five main calls.
3. **Session**: what this session has cost, at list price.
4. **Month**: against your budget, when you set one.
5. **5h limit**, and when it fills at this pace. The 7-day window too.
6. **Cache**: minutes until it goes cold, once context passes 20k.

Above the prompt, the band at rest draws the same context on one scale, 0 to 400k with the 300k line marked: `214k of 300k · 86k to the line · ≈ 9 calls to the line`. Beside the prompt sit the cache clock and the next call's price, `cache 52m` and `next $0.11`; within ten minutes of cold they say `cold $2.60` instead.

## Three levels

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/levels-dark.svg">
  <img src="assets/brand/levels-light.svg" alt="Three levels as nested dimension lines: core spans 4 features, flow adds 8 to make 12, fleet adds 4 to make 16" width="100%">
</picture>

Each level holds the one before it. Change it with `/tare level flow`; tare reloads with the new level (if the change does not show, `/reload-plugins`). Every feature also has its own `auto`, `on` or `off` in the plugin's options, which wins over the level.

### core: see the spend

| | Feature | What you see |
|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/usage-meter/icon-dark.svg"><img src="docs/features/assets/usage-meter/icon-light.svg" width="40" alt="usage-meter icon"></picture> | **[usage-meter](docs/features/usage-meter.md)**<br>Every model call priced, in a local ledger; says when the 5h and 7d limits fill. | `214k ctx · $0.11/call · session $3.80 · Dec $41.20 · 5h 38%→15:40 · cache 52m` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/lean-gate/icon-dark.svg"><img src="docs/features/assets/lean-gate/icon-light.svg" width="40" alt="lean-gate icon"></picture> | **[lean-gate](docs/features/lean-gate.md)**<br>Other extensions stay out of the prompt until you let them in. `/lean audit` weighs your instruction files. | `9 off · ~6.1k tok kept out` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/tiering-guard/icon-dark.svg"><img src="docs/features/assets/tiering-guard/icon-light.svg" width="40" alt="tiering-guard icon"></picture> | **[tiering-guard](docs/features/tiering-guard.md)**<br>Subagents run on the model and effort you meant. | `find loader [lookup: haiku]` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/sessions/icon-dark.svg"><img src="docs/features/assets/sessions/icon-light.svg" width="40" alt="sessions icon"></picture> | **[sessions](docs/features/sessions.md)**<br>Every session leaves a presence file; `/sessions` lists the live and the recent, most urgent first. | `demo · lane-a · ctx 120k · idle 1m · PR #12 CI failed 2` |

### flow: fewer wasted round trips

| | Feature | What you see |
|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/radar/icon-dark.svg"><img src="docs/features/assets/radar/icon-light.svg" width="40" alt="radar icon"></picture> | **[radar](docs/features/radar.md)**<br>Watches git, the PR and CI at zero tokens; names a file another worktree's branch also changed. | `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 · 1 failed` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/turf/icon-dark.svg"><img src="docs/features/assets/turf/icon-light.svg" width="40" alt="turf icon"></picture> | **[turf](docs/features/turf.md)**<br>Says when another live session touched the file you edit, or a git command could take its work. | `turf: the session on lane-a touched src/a.ts 3m ago in this work tree: re-read it before building on it.` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/fanout/icon-dark.svg"><img src="docs/features/assets/fanout/icon-light.svg" width="40" alt="fanout icon"></picture> | **[fanout](docs/features/fanout.md)**<br>Counts subagents and what their reports cost the context; warns before a fan-out floods it. | `fanout: 4 subagents out at ~9k each would take the context from ~270k to ~306k` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/papercut/icon-dark.svg"><img src="docs/features/assets/papercut/icon-light.svg" width="40" alt="papercut icon"></picture> | **[papercut](docs/features/papercut.md)**<br>Rescues near-miss Edits, refuses shell slips, hints at waste. | `papercut: old_string differed from the file only in line endings; matched one place and applied it` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/checks/icon-dark.svg"><img src="docs/features/assets/checks/icon-light.svg" width="40" alt="checks icon"></picture> | **[checks](docs/features/checks.md)**<br>Runs the check you set after each edit, and your tests when a turn that edited ends. Inert until you set one. | ``checks: `npm test` failed (exit 1); follow-up turn 1 of 1 started (it costs tokens you did not type).`` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/shadow-undo/icon-dark.svg"><img src="docs/features/assets/shadow-undo/icon-light.svg" width="40" alt="shadow-undo icon"></picture> | **[shadow-undo](docs/features/shadow-undo.md)**<br>Undo for the shell and agent writes `/rewind` misses. | `#3 · 14:02 · Bash: npm run gen · 3 changed paths` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/condense/icon-dark.svg"><img src="docs/features/assets/condense/icon-light.svg" width="40" alt="condense icon"></picture> | **[condense](docs/features/condense.md)**<br>A long passing test, lint or build run reaches the model as its head and tail. Off until you set `condenseMode`. | `... 287 lines left out by tare condense; full output: ~/.claude/tare/condense/<session>/3.txt ...` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/handoff/icon-dark.svg"><img src="docs/features/assets/handoff/icon-light.svg" width="40" alt="handoff icon"></picture> | **[handoff](docs/features/handoff.md)**<br>Writes the handoff from the cache, then starts fresh. `/rule` rulings survive compaction. | `written from the cache (read 212k, wrote 9k)` |

### fleet: run a manager and its lanes

| | Feature | What you see |
|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/inbox-batcher/icon-dark.svg"><img src="docs/features/assets/inbox-batcher/icon-light.svg" width="40" alt="inbox-batcher icon"></picture> | **[inbox-batcher](docs/features/inbox-batcher.md)**<br>Holds lane messages for an idle manager, then one digest. | `inbox 2 held · digest 7m` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/board/icon-dark.svg"><img src="docs/features/assets/board/icon-light.svg" width="40" alt="board icon"></picture> | **[board](docs/features/board.md)**<br>An append-only board per repository: sessions post status, asks and rulings, and read them merged. | `[12m ago] ruling · manager (main): Append-only.` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/fleet-skills/icon-dark.svg"><img src="docs/features/assets/fleet-skills/icon-light.svg" width="40" alt="fleet-skills icon"></picture> | **[fleet-skills](docs/features/fleet-skills.md)**<br>Manager, lane and planner skills, with the message format. | `LANE · BRANCH · HEAD · ASK · OPTIONS` |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/features/assets/sdd/icon-dark.svg"><img src="docs/features/assets/sdd/icon-light.svg" width="40" alt="sdd icon"></picture> | **[sdd](docs/features/sdd.md)**<br>Subagent-driven development as workflows, set up by `/sdd install`. | `sdd-task: implement → review → rule → fix → gate` |

Figures above are sample data. Each feature's page has its commands, options and limits; [the catalogue](docs/README.md) lists them all, and [check and doctor](docs/features/check-and-doctor.md) covers the two commands that come with every level.

## Pick a look

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/looks-dark.svg">
  <img src="assets/brand/looks-light.svg" alt="Four looks to pick from: Balance, Meniscus, Thermal, and the app's own look" width="100%">
</picture>

The default is **the app's own look**: Tare's numbers and buttons are drawn plainly in whatever look your Claude Code already has. Tare also ships three of its own, **Balance**, **Meniscus** and **Thermal**. Each draws a backdrop that carries the same facts as the band: the context level against the 300k line, and whether the cache is warm, cooling or cold.

- `/tare theme` opens the Look pane: a card per look, with **Try**, then **Keep** or **Back**. `/tare theme balance` (or `meniscus`, `thermal`, `none`) sets one directly. It works in a terminal too.
- After you install, Tare asks once, in a single row of the band: "Tare has looks: Balance · Meniscus · Thermal · Keep the app's look". It never sets a look by itself, and it does not ask again once you answer or dismiss it.
- It is the plugin option `lookTheme` (`none`, `balance`, `meniscus`, `thermal`), shown as **Look: Theme** under tare in `/config`. `look` itself (`auto`, `on`, `off`) only switches the feature.
- Swapping moves no number and no button: the status line, the gauge, the prices and the actions are the same in every look.

## A first session

1. **Above the prompt**, the band is a gauge: where this session's context stands against the 300k line, how far is left, and about how many calls at the recent pace. **Beside the prompt**, the cache clock and the next call's price.
2. **After the first answer**, the status entry shows context, cost per call, the session, the month, limits and the cache. Run `/meter backfill` once to import past sessions.
3. **While Claude works**, a tool row carries a weight chip (tokens it added to the context) from 5k up, and the spinner adds `· 9 calls · $0.31 this turn` after its own words. No price sits on a tool row: right-click a reply and pick **What did this cost?** for that call's price.
4. **When a subagent runs**, the entry adds the model mix and its row shows the report's weight; a fan-out at xhigh or max asks first, with its price.
5. **When something needs you**, the band swaps the gauge for one alarm row, the most urgent first. Past 300k with the cache cooling, it is one row: `332k · cools in 3:39 · Hand off · $0.15 (cold $2.60)`. Cooling alone: `Cache cools in 3:39 (cold $2.10) · Keep warm · $0.09 · Hand off · $0.13 · Let it cool`. A rate limit past 80% and a month over budget have rows of their own.
6. **At flow**, radar adds the PR and CI to the entry and wakes the session that pushed when its CI finishes; `/snapback` undoes a shell command that went wrong.
7. **Any time**, `/tare` lists each feature, on or off and why; `/tare doctor` checks the setup; `/meter` opens the Meter: this session, the limits, the month, what was kept cold this month, and a map of the hours you spend most.

In a terminal the gauge is drawn in text, and a dim receipt line after each turn adds the calls and the price; the desktop app draws the gauge as a picture and has no receipt line.

## Measured

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/measured-dark.svg">
  <img src="assets/brand/measured-light.svg" alt="First request: 53.0k input tokens with no gate, 38.9k with lean-gate, 27.1k with the Artifact tool deferred too. A handoff at 300k context: a cold resume wrote 246k of cache, the cache-written handoff wrote 13k and read 289k from the cache" width="100%">
</picture>

- **A smaller first request.** A headless session's first request, on the author's setup: 53.0k input tokens with no gate, 38.9k with lean-gate, 27.1k with the Artifact tool deferred too (Haiku 5.5; [lean-gate](docs/features/lean-gate.md)).
- **Shorter tool descriptions.** lean-gate's opt-in trims take a first request from 39,337 to 36,878 input tokens, -6.2% ([lean-gate](docs/features/lean-gate.md)).
- **A handoff without the rebuild.** At 300k context, the cache-written handoff read 289k tokens from the cache and wrote 13k, where a cold resume of the same session wrote 246k of cache again ([the probe's results](scripts/probes/handoff-fork/RESULTS.md)).

> [!NOTE]
> No overall saving is claimed: a before-and-after census of real sessions has not shown a clear win yet. usage-meter is there so you can measure your own.

## Requirements

- **Claude Code 2.1.331 or later.** `/tare doctor` says if yours is older.
- **git** for radar, turf, shadow-undo and the commit counts in `/meter-report`. **gh**, signed in, is optional: radar uses it for the PR and CI, `/meter-report` for PR counts.
- **Node** 24.22.1 or later (24.x) for `/meter backfill`, `/sdd install` and the repo scripts.
- **Platform.** Built and checked on Windows 11. The terminal is checked; the desktop app in part ([what each check covers](docs/desktop-check-steps.md)). macOS and Linux are not checked yet. papercut's Windows rules (command length, Python encoding, PowerShell 5.1 syntax) fire only on Windows.
- **What goes out.** Tare runs no server and sends no telemetry. Its model calls go through Claude Code and are priced in the ledger: tiering-guard's small Haiku router call, the cache ping when you press **Keep warm** (or on its own, if you set the keeper to auto), `/meter ask`, and handoff's writing call. Three features can start a turn you did not type: radar's wake-up when a PR or CI you have a stake in has news, inbox-batcher's digest in a manager session, and checks' follow-up turn when you set a done command and its tests fail. checks runs the commands you set, and nothing else. radar and `/meter-report` call `gh`; on an Azure DevOps repo radar calls `az`. Details in [SECURITY.md](SECURITY.md).

## On a Team or Enterprise seat

> [!IMPORTANT]
> Claude Code's built-in guard skips some of a user-installed mod's hooks there. lean-gate, fleet-skills, usage-meter and handoff each lose part of what they do; everything else runs as usual. `/tare doctor` points here.

<details>
<summary><b>What stops, and how an administrator lets it run</b></summary>

<br>

Claude Code loads a built-in guard (`cc-plugin-sec-default`) ahead of every mod you install when the session runs on a Team or Enterprise `/login`, or when the machine has managed settings or a `managed-mcp.json` file. Where it loads, a user-installed mod's hooks on some events never run: settings-hook events (`classic.*`), the system prompt (`prompt.compose`), the messages Claude Code adds for Claude (`prompt.attachment`), compaction (`session.compact`) and a few more, and the descriptions of the organization's own tools (`tool.describe`); the full list is under "Know which hooks of a user's mod don't run" in [Manage mods for your organization](https://code.claude.com/docs/en/plugins/mods/admin). Tare cannot tell from inside whether that is so; on Claude Code 2.1.299 or later, the **Errors** tab of `/plugin` notes it and names the hooks. What stops there:

- **lean-gate**: the skill listing, the deferred-tools notice, MCP server instructions and classic plugins' hook context are no longer filtered, so an off group's skills, tool names, instructions and hook text still reach Claude (calls to its skills and MCP tools are still refused). It cannot defer or count the tools of the organization's managed MCP servers. Built-in tool deferral and trims, and other MCP servers, work as before.
- **fleet-skills**, while lean-gate is off: below the fleet level the fleet skills stay in the skill listing; a Skill call to one is still refused.
- **usage-meter**: a rebuild is never named `tools changed`, `system prompt changed` or `compaction` (it reads another cause or `unknown`), and carry is not reset after a compaction, so `/meter waste` counts it too high.
- **handoff**: compaction is Claude Code's own, with no handoff-shaped summary and no saved span for recall. The toast pricing a cold resume against a handoff does not show.

Everything else runs as usual. An administrator can let these hooks run by installing Tare as the organization's own mod, listed in `prependPlugins` with `sec-default@builtin` ([how](https://code.claude.com/docs/en/plugins/mods/admin#install-your-organizations-mods)). Where the organization sets `allowManagedModsOnly`, no hook of a Tare you installed yourself runs at all.

</details>

## Developing

Tare is one person's project, kept to a narrow scope. Issues with bug reports and ideas are welcome; for a change, please open an issue first. [CONTRIBUTING.md](CONTRIBUTING.md) says how that works and lists the checks a pull request runs. Forks are welcome too (MIT).

tare is read from `tare/`: edit it, then `/reload-plugins` in a session. A feature lives in `tare/hooks/features/<name>/`, its tests in `tare/tests/<name>/`; [how a feature is built](tare/hooks/features/README.md). Brand assets: `node scripts/brand/build-all.mjs`. Demo casts: `node scripts/screenshots/build-casts.mjs`.

## More

[Features](docs/README.md) · [The plugin's page](tare/README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · MIT [license](LICENSE)
