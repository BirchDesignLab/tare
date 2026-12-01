# Changelog

- radar: only the session with a stake gets a turn of its own. A session gains a stake by pushing, by creating, marking ready or reopening a PR, by committing (that commit's CI), or with the new `/radar watch` (`/radar watch off` drops it). The stake lasts `radarStakeHours` (4 by default). Every other open session of the project hears the news beside its next prompt or on its next tool result, with no turn started and no notification, so N open sessions no longer mean N wake-ups and N notifications. A PR merged or closed never starts a turn; it ends the stake (and a merge or close this session did itself is not reported back to it). Even with a stake there is no wake-up after `radarWakeIdleMinutes` (60) since your last prompt or while the context is over `radarWakeContextK` thousand tokens (150). A wake-up turn no longer counts as your activity for the away and idle clocks. The one-time note waits until the session has a stake. A prompt that carries an event line no longer also gets a "repo now" line saying the same. `/radar` shows the stake. The version moves to 1.1.0 for the changed default. With no stake, at most the six newest events wait for the next prompt.
All notable changes to this repository. From 1.0.0 there is one plugin, `tare`, versioned in `tare/.claude-plugin/plugin.json`. Entries before it list the versions of the twelve separate plugins it replaced. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Docs and code comments describe the one plugin; CONTRIBUTING.md is rewritten and `tare/hooks/features/README.md` is now "How a feature is built". The handoff-fork and fork-refresh probe scripts default to the current folder's Claude Code project folder.
- Removed the catalog's `isPorted` field and `/tare`'s "not ported yet" note: every feature has had its hooks module since 1.0.0, so neither could show.
- The analysis scripts and the context-bands probe read prices from `scripts/pricing/prices.json` through `scripts/pricing/load.mjs`; each carried its own copy of the table, and the probe's had fallen behind (no Sonnet 5 or Haiku 5.5 rows).

### Fixed

- papercut: the waste hints no longer see an Edit rescue's own retry. They counted it as a second Edit in the same response, so a rescued Edit never counted towards the lone-edit hint and ended the streak; it now counts as the one Edit the model made, as the page said. A test pins it.
- Prices: Fable 5.2 and Mythos 5.2 have their own row. They were priced as Fable 5, so the usage meter, the handoff offer and the tiering guard's fan-out estimate read too high on them. The table was checked against the pricing page on 11-30-26, and the `fable` alias now means Fable 5.2.
- usage-meter: the monthly report names the date the price table was taken instead of a fixed one.
- lean-gate: `/lean on`, `off`, `defer`, `front` and `trim` change the stored list as it stands, not the copy the session loaded at its start. A session open since before another session's `/lean` change wrote its old list back and undid it for every later session.
- handoff: the recall tool is registered deferred after a session's first compaction. Registered in front, it changed the tool list mid-session, so the cached system and tools prefix was written again once in every session that compacted.
- usage-meter: a Keep warm gets its 12 pings once. They were counted per idle gap, and any main-thread call ended the gap, so a turn nobody typed (a radar wake-up, an inbox digest) handed a session nobody came back to another 12, up to the daily cap, every day.

## [1.0.0] 2026-11-30: Tare 1.0.0, one plugin, three levels

The twelve plugins become one, `tare`, installed with `claude plugin install tare@tare`. Its features switch on in three cumulative levels: **core** (usage-meter, lean-gate, tiering-guard), **flow** (+ radar, papercut, shadow-undo, handoff) and **fleet** (+ inbox-batcher, fleet-skills, sdd).

### Added

- The `level` option (core by default) and one `auto`, `on` or `off` override per feature (`usageMeter`, `leanGate`, `tieringGuard`, `radar`, `papercut`, `shadowUndo`, `handoff`, `inboxBatcher`, `fleetSkills`, `sdd`). Option rows of a feature that is off are hidden from `/config`.
- `/tare` (the level and each feature, on or off and why) and `/tare level <core|flow|fleet>`.
- `/tare doctor`: a plain-text self-check of the engine version, the features, gh, git, the cache TTL, the ledger folder, old plugins still installed and the price table.
- A one-time migration at the first session: lean-gate's on/off list (minus entries naming the old sibling plugins), its defaults version and session modes, and usage-meter's learned cache TTL and usual hours are copied from the old plugins' store files. It never overwrites a value of tare's and leaves the old files as they were. The welcome toast names what came over.
- `scripts/build/manifest.mjs`: generates the plugin's options, the feature catalog, the entry module's generated blocks and the type contract from the feature folders; `--check` fails on drift.
- `docs/features/`: one page per feature, and one for `/tare check` and `/tare doctor`.
- radar watches Azure DevOps repos too (`dev.azure.com`, `visualstudio.com`, both SSH forms) through `az` and its azure-devops extension (az login, az devops login or `AZURE_DEVOPS_EXT_PAT`): the PR, its build and status policies, votes, comments and pipeline runs, with the same status, notes, wake-ups and in-place answers; new option `radarProvider` (`auto`, `github`, `azure`, `off`), `RADAR_AZ` for a stand-in (`tare/scripts/radar/fake-az.mjs`), and `/tare doctor` reports az on such a repo. Built against Microsoft's documented output; not yet run against a live organization.

### Changed

- Every plugin is now a feature folder under `tare/hooks/features/`: usage-meter, lean-gate, tiering-guard, radar, shadow-undo, handoff and inbox-batcher keep their names; **coach** is folded into **papercut** (its hints are papercut's waste hints; the hint ledger stays in `<Claude config dir>/coach/`); **lean-sessions** is **fleet-skills**; **sdd-kit** is **sdd**.
- `/suite` is `/tare check` (`/tare check results`, `/tare check clear`); written results go to `<Claude config dir>/tare/`.
- tiering-guard's agent types are `tare:haiku` ... `tare:opus-xhigh` and `tare:session`, registered only while tiering-guard is on. `tiering-guard:*` names are still recognised as tiered.
- The lean-sessions skills are `tare:lean-manager`, `tare:lean-lane-brief`, `tare:lean-lane-message`, `tare:lean-planner-brief` and `tare:lean-handoff`, hidden while fleet-skills is off.
- sdd-kit's workflows ship inert under `tare/sdd/`; `/sdd install [profile]` installs them in a repo, `/sdd status` shows the install.
- handoff's recall tool is `mcp__tare__recall`.
- One status entry for the whole plugin: each feature adds a segment, in the order usage-meter, radar, inbox-batcher, tiering-guard, lean-gate, cut from the right past 240 characters.
- One band row above the prompt: the most urgent offer draws (usage-meter, then inbox-batcher, then lean-gate); dismissed, the next one draws.
- One cache TTL option, `cacheTtl`, read by usage-meter and handoff, in place of one in each.
- One welcome toast for the plugin, naming the features newly on.
- A feature's own options carry its id in front (`radarGitSeconds`, `usageMeterMonthlyBudgetUsd`). Option values set in the old plugins are not carried over.
- lean-gate gates no sibling any more: tare's features follow the level, and tare itself is always on.

### Removed

- The twelve separate plugins from the marketplace. Disable them before installing tare, so their stores are still in place when the migration reads them; uninstall them after.

## 2026-11-30: the twelve plugins, last separate release

Prepared for the public release as twelve plugins under marketplace id `tare`, and replaced by tare 1.0.0 the same day. Versions: usage-meter 1.5.0, lean-gate 1.4.0, tiering-guard 1.4.1, papercut 1.1.0, shadow-undo 0.2.1, handoff 0.2.1, coach 0.1.1, radar 0.2.1, inbox-batcher 0.2.1, suite 0.1.1, lean-sessions 0.1.2, sdd-kit 0.2.2.

### Added

- MIT `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, this changelog, `docs/README.md`.
- `scripts/pricing/`: one price table (`prices.json`) and `sync.mjs`, which writes it into usage-meter, handoff and tiering-guard; `--check` fails on drift.
- shadow-undo: `maxFileMB` (default 5). An untracked file over the cap is left out of the snapshot, and the snapshot, its pane row and a snap back say so. `scripts/check.mjs` runs the git side against throwaway repositories.
- papercut: `powershellEdition` (`auto`, `5.1`, `7`). `auto` reads the edition from the PowerShell tool's description.
- tiering-guard: `hooks/prices.ts`, so a fan-out's price comes from the shared table; a model no row matches is priced as Opus 5.5 and marked `est.`.

### Changed

- usage-meter 1.5.0: the cache keeper is **by hand** by default. It pings only when you press **Keep warm**, so nothing is spent unasked; `keeper: auto` restores the automatic pings. A model with no price row is priced as Opus 5.5 and says so once in a toast. Mythos models are priced and counted as Fable.
- lean-gate 1.4.0: this marketplace's own mods and plugins are **on by default**, installed from either marketplace id; everything else stays off until turned on. A store from before 1.4 keeps each sibling as it stood. The trims no longer hold Claude Code's own description text: each cut is kept as a few anchor words and a fingerprint, and the checks against the full text run only where a local fixture exists.
- tiering-guard 1.4.1: `blockFable` refuses Mythos models too.
- papercut 1.1.0: the command-length and Python-encoding rules fire only on Windows; the PowerShell 5.1 rule only where the PowerShell tool is 5.1. Edit rescue in indentation-significant files (Python, YAML, Makefile, ...) applies a whitespace match only when the indentation shifts uniformly.
- handoff 0.2.1: prices from the shared table; the file name's date on the transcript path uses the engine's time zone.
- coach 0.1.1: the hint ledger's month folder follows the engine's time zone.
- radar 0.2.1, inbox-batcher 0.2.1, suite 0.1.1, lean-sessions 0.1.2, sdd-kit 0.2.2: READMEs and scripts use generic paths; READMEs describe lean-gate 1.4's defaults. radar's `live-wake.ps1` defaults to the current folder.
- `scripts/typecheck-mod.ps1` finds `tsc` from `-Tsc`, a local TypeScript, or `PATH`.
- Dated working notes left the repository. The root README is rewritten for a public reader.

### Removed

- lean-gate's committed test fixture of Claude Code's tool descriptions (now a local, gitignored file).
- Sample outputs of the handoff probe under `scripts/probes/handoff-fork/`.

## 2026-11-22

- tiering-guard 1.4.0: a model or effort the caller gives always stands; an effort of high or more with no model routes as judgment. New `tiering-guard:session` agent type for the session's own model, on purpose. xhigh and max ask only at a fan-out (`fanOutAsk`, default 10). The route is toasted at launch.

## 2026-10-22 to 2026-10-23: first builds

Built and checked in the terminal, the desktop app in part.

- **usage-meter** 1.0 to 1.4: the local ledger, status entry, band and `/meter` pane; backfill from past transcripts; `/meter-report`; the cache pack (keeper, price tags before cache-breaking commands, the switchboard of live sessions, `/meter waste`); turn receipts, the budget stop and `/meter ask`.
- **lean-gate** 1.0 to 1.3: extensions off until turned on, per repo or everywhere; deferral of heavy built-in tools; hook contexts; reload-safe answers; opt-in description trims; the late-load tip.
- **tiering-guard** 1.0 to 1.3: model defaults per agent type, the effort dialog, the Haiku router, the sibling stagger, the Workflow price check, tiered agent types.
- **radar** 0.1 to 0.2: the zero-token watcher for git, the PR and CI, with wake-up turns.
- **papercut** 1.0: Edit rescue, shell guards, the loop breaker.
- **shadow-undo** 0.1 to 0.2: snapshots before shell and agent writes, `/snapback`.
- **handoff** 0.1 to 0.2: handoffs written from the cache, the review pane, fresh start, file-backed compaction with `recall`.
- **coach** 0.1, **inbox-batcher** 0.1 to 0.2, **suite** 0.1 (the `/suite` check pane and a `demo` command in each mod).
- **lean-sessions** 0.1 and **sdd-kit** 0.1 to 0.2: manager and lane skills; `sdd-task`, `sdd-wave` and `branch-review` as Workflow scripts, installed per repo from a profile.
