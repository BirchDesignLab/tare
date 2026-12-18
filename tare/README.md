# tare

One plugin for Claude Code, three levels: a usage meter, guards against waste, and tools for running a fleet of sessions. No server, no telemetry. Version 1.6.0; needs Claude Code 2.1.331 or later.

The project's front page, with the measurements and the platform notes, is the [root README](../README.md).

## Install

```
claude plugin marketplace add BirchDesignLab/tare
claude plugin install tare@tare
```

Coming from the standalone plugins Tare replaced (usage-meter, lean-gate and the rest, installed from the old `generic-build-tools` marketplace)? Disable them before installing, so their settings are still in place for the one-time migration at the first session; `/tare doctor` lists any that are still installed.

## Levels

Each level holds the one before it. The default is core.

| Level | Adds | What they do |
|---|---|---|
| core | [usage-meter](../docs/features/usage-meter.md), [lean-gate](../docs/features/lean-gate.md), [tiering-guard](../docs/features/tiering-guard.md), [sessions](../docs/features/sessions.md), [look](../docs/features/look.md), [feedback](../docs/features/feedback.md) | cost, cache and limit forecast in the status entry; a hard off switch for other extensions, and an audit of your instruction files; subagents on the model and effort you meant; a presence file per session and `/sessions`; optional looks for the desktop and mobile apps (the default is the app's own) |
| flow | [radar](../docs/features/radar.md), [turf](../docs/features/turf.md), [fanout](../docs/features/fanout.md), [papercut](../docs/features/papercut.md), [checks](../docs/features/checks.md), [shadow-undo](../docs/features/shadow-undo.md), [condense](../docs/features/condense.md), [handoff](../docs/features/handoff.md) | git, PR and CI at zero tokens, and a line when another worktree's branch changed a file you edit; a note when another live session touched a file or a git command could take its work; subagent counts and report sizes; edit rescue, shell-slip guards and waste hints; your own check after each edit, and your tests when a turn ends (inert until set); snapshots before writes; long passing runs cut to head and tail (off until set); handoffs written from the cache, with `/rule` rulings kept through compaction |
| fleet | [inbox-batcher](../docs/features/inbox-batcher.md), [board](../docs/features/board.md), [fleet-skills](../docs/features/fleet-skills.md), [sdd](../docs/features/sdd.md) | one digest of lane messages for a manager; an append-only board of status, asks and rulings per repository; the manager, lane and planner skills; spec-driven development workflows |

All features share one status entry (the usage-meter's rate limits, radar's state and branch, the rest of usage-meter, inbox-batcher, tiering-guard, lean-gate, in that order; turf's `2 peers here` comes after them) and one band above the prompt. At rest the band is the context gauge on one scale, 0 to 400k with the 300k line marked (`214k of 300k · 86k to the line · ≈ 9 calls to the line`); when something needs you, one alarm row takes its place, the most urgent first. The cache clock and the next call's price sit beside the prompt. Each feature's page says what it shows where.

## Commands

| Command | What it does |
|---|---|
| `/tare` | the level, and each feature: on or off, and why |
| `/tare level <core\|flow\|fleet>` | changes the level; tare reloads with it |
| `/tare theme` | opens the Look pane: a card per look (Balance, Meniscus, Thermal, or none: the app's own look), with Try, then Keep or Back. Works in a terminal too |
| `/tare theme <balance\|meniscus\|thermal\|none>` | sets the look directly |
| `/tare check` | a pane that brings up each feature's surfaces on demand, to check by eye: OK or Wrong per surface ([steps](../docs/desktop-check-steps.md)) |
| `/tare check results` | writes those results to `~/.claude/tare/` and hands them to Claude with your next prompt |
| `/tare check clear` | starts the check over |
| `/tare doctor` | a plain-text self-check: engine version, features, gh, git, cache TTL, ledger folder, old plugins, price table ([more](../docs/features/check-and-doctor.md)) |

Each feature keeps its own command while it is on: `/meter` and `/meter-report` (usage-meter), `/lean` (lean-gate), `/gripe` (feedback), `/tiering` (tiering-guard), `/radar`, `/snapback` (shadow-undo), `/handoff` and `/rule`, `/inbox` (inbox-batcher), `/board`, `/sessions`, `/sdd`. `/lean audit` is lean-gate's. The board also gives the model two deferred tools, `mcp__tare__board_post` and `mcp__tare__board_read`. The fleet skills are `tare:lean-manager`, `tare:lean-lane-brief`, `tare:lean-lane-message`, `tare:lean-planner-brief` and `tare:lean-handoff`. tiering-guard registers the agent types `tare:haiku`, `tare:sonnet-low` to `tare:sonnet-high`, `tare:opus-low` to `tare:opus-xhigh`, and `tare:session`.

## Options

Under tare in `/config`, or `claude plugin configure tare`:

- **Level** (`level`): core, flow or fleet.
- **Per-feature override**, one per feature, named by its id: `usageMeter`, `leanGate`, `tieringGuard`, `sessions`, `look`, `feedback`, `radar`, `turf`, `fanout`, `papercut`, `checks`, `shadowUndo`, `condense`, `handoff`, `inboxBatcher`, `board`, `fleetSkills`, `sdd`. `auto` follows the level; `on` and `off` win over it.
- **Look** (`lookTheme`, shown as Look: Theme): `none` (the default: the app's own look), `balance`, `meniscus` or `thermal`. Tare asks once after install whether to switch, and never sets a look by itself. A look changes how Tare draws, never a number or an action.
- **Main-thread cache TTL** (`cacheTtl`): one setting for usage-meter and handoff. `auto` reads `CLAUDE_CODE_PROMPT_CACHE_TTL` or the `promptCacheTtl` setting, else what usage-meter learned.
- **Each feature's own options**, prefixed with its id (`radarGitSeconds`, `papercutHints`, `usageMeterMonthlyBudgetUsd`, ...). The rows of a feature that is off are hidden. Each feature's page lists its options and defaults.

## Layout

- `hooks/register.tsx`: the one hooks module; it calls each feature's `register` only when the feature is on.
- `hooks/features/<name>/`: one folder per feature. How to add or change one: [hooks/features/README.md](hooks/features/README.md).
- `hooks/tare.ts`, `levels.ts`, `check.ts`, `doctor.ts`: `/tare`, the levels, the check and the doctor.
- `skills/`: the fleet skills. `sdd/`: the sdd workflows, installed once for every repo by `/sdd install` (per repo with `/sdd install repo`).
- `tests/`: one folder per feature, plus the entry module's tests.

## License

MIT
