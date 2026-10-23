# genericBuildTools

Claude Code mods and plugins that make usage visible, keep the prompt lean, keep subagents on the right model and cut the round trips that waste calls. Built for one machine and one day job (an enterprise seat with monthly limits); every piece is generic.

**Where it stands (10-23-26):** twelve plugins built and tested, eleven installed at user scope (phases 1-3; suite, the check pane, awaits install). They draw in the terminal and the desktop app; the terminal is checked, the desktop only in part. **Next: desktop parity**, so every plugin is as useful in the desktop's Code tab as in the CLI: [docs/desktop-parity-10-23-26.md](docs/desktop-parity-10-23-26.md).

![Three status entries under the prompt after an Explore dispatch: tiering-guard's subagent mix, lean-gate's count, usage-meter's cost line](docs/screenshots/suite-terminal.svg)

<sub>A terminal session, rendered from the Terminal panel's text with `scripts/screenshots/term-to-svg.mjs`.</sub>

![The desktop app: usage-meter's band above the prompt, the three status entries in the footer and their popover](docs/screenshots/desktop-status.png)

<sub>The desktop app: usage-meter's band above the prompt, the status entries in the footer, all three in its popover.</sub>

## The suite

Desktop: ✓ seen there · ◐ partly seen · ○ not seen yet. Details per plugin in the parity doc, section 2.

| | Plugin | Version | What it does | Where it shows | On with lean-gate | Desktop |
|---|---|---|---|---|---|---|
| <img src="mods/usage-meter/.claude-plugin/icon.png" width="28"> | [usage-meter](mods/usage-meter) | 1.4.0 | Every model call in a local ledger: cost, context, limits, cache; keeps a big idle cache warm, prices a rebuild before it happens, a turn receipt, an optional budget stop, `/meter ask` | Status entry, band, `/meter` and `/meter waste` panes, asks, `/meter-report` | yes | ◐ |
| <img src="mods/lean-gate/.claude-plugin/icon.png" width="28"> | [lean-gate](mods/lean-gate) | 1.3.0 | Keeps MCP servers, skills, hook contexts, agents and mods out of the prompt until turned on; defers heavy built-ins, trims descriptions on request | Band, status entry, `/lean` pane | itself | ◐ |
| <img src="mods/tiering-guard/.claude-plugin/icon.png" width="28"> | [tiering-guard](mods/tiering-guard) | 1.3.0 | Routes a subagent with no model by its task, staggers parallel spawns for the cache, blocks Fable where wanted, asks before xhigh and max | Status entry, effort dialog, agent description | yes | ◐ |
| | [handoff](mods/handoff) | 0.2.0 | Writes the session's handoff from the cache at the handover line, then starts fresh with the resume prompt; compaction spans kept for a `recall` tool | Pane, a button on usage-meter's band, toasts | yes | ○ |
| <img src="mods/radar/.claude-plugin/icon.png" width="28"> | [radar](mods/radar) | 0.2.0 | Watches git, the PR and CI at no model tokens; tells the model only what changed, wakes an idle session when CI finishes | Status entry, notes to the model, wake-up turns, `/radar` | yes | ○ |
| | [papercut](mods/papercut) | 1.0.0 | Retries an Edit that missed on whitespace; refuses commands that would fail on Windows (too long, open quote, git outside a repo, PowerShell 7 syntax); breaks error loops | Notes on tool results only | yes | hooks only |
| | [shadow-undo](mods/shadow-undo) | 0.2.0 | Snapshots the work tree on a hidden ref before shell and agent writes; `/snapback` restores | `/snapback` pane and question | yes | ○ |
| | [coach](mods/coach) | 0.1.0 | One-line hints on the tool result where waste starts (sleep loops, slice reads, lone edits, repeat `git status`) | Notes on tool results only | yes | hooks only |
| | [inbox-batcher](mods/inbox-batcher) | 0.2.0 | In a session marked manager, holds peer messages while idle and delivers digests | Band, status entry, digest turns | yes (acts only in managers) | ○ |
| <img src="mods/suite/.claude-plugin/icon.png" width="28"> | [suite](mods/suite) | 0.1.0 | The check sitting: a pane that brings up every surface above on demand (each mod's `demo`) and records OK or Wrong per surface, terminal and desktop apart | `/suite` pane | no: `/lean on suite all` | ○ |
| <img src="plugins/lean-sessions/.claude-plugin/icon.png" width="28"> | [lean-sessions](plugins/lean-sessions) | 0.1.1 | Skills for a manager and its lanes: briefs, one message per stop, handoff templates | Skills (`/lean-manager` ...) | no: `/lean on lean-sessions` | ○ |
| | [sdd-kit](plugins/sdd-kit) | 0.2.1 | Subagent-driven development as Workflow scripts: `sdd-task`, `sdd-wave`, `branch-review`, installed per repo from a profile | Workflows | no | ✓ |

The first ten are mods (hooks modules) and need Claude Code 2.1.308 or later; lean-sessions and sdd-kit are classic plugins. Not built, by choice: a repo map (use the TypeScript and C# LSP plugins), watch mode, a first-prompt router.

## Install

From a shell:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install usage-meter@generic-build-tools --scope user
claude plugin install lean-gate@generic-build-tools --scope user
claude plugin install tiering-guard@generic-build-tools --scope user
```

The rest the same way: `suite`, `handoff`, `radar`, `papercut`, `shadow-undo`, `coach`, `inbox-batcher`, `lean-sessions`, `sdd-kit`. lean-gate hides every new mod until you turn it on: `/lean on <name> all`.

Each is read from its folder here: edit it and run `/reload-plugins` in a session. At work, follow [docs/work-setup.md](docs/work-setup.md).

## A first session

1. **Before you type**: lean-gate's band says what it keeps out (`16 extensions off, about 8.2k tokens a call kept out`; in the desktop from the second prompt). Manage opens `/lean`.
2. **After the first answer**: usage-meter's status entry shows context, cost per call, the session, the month, limits and the cache. `/meter backfill` once imports your past sessions. In the desktop the footer cuts the entries short: open its popover to read them all.
3. **When a subagent runs**: tiering-guard's entry shows the mix (`agents haiku 1 · 1 defaulted`); an xhigh dispatch asks first.
4. **When something needs you**: usage-meter's band warns of a handover-size context (**Hand off** with the handoff mod), an expiring cache on a big context (**Keep warm**), a rate limit past 80% or a month over budget.
5. **After a push**: radar's entry shows the PR and CI; the session can end its turn and radar wakes it when CI finishes.
6. **When a shell command went wrong**: `/snapback` shows what going back changes, then restores.

## Developing

- Load the plugin-authoring skill before touching a mod. The installed mods are live in every session on this machine: change a scratch copy, run its checks, then copy it in.
- Checks per mod: `claude plugin test mods\<name>`, `claude plugin validate mods\<name>`, `scripts\typecheck-mod.ps1 mods\<name>`.
- A change is done when it is checked in the terminal **and** the desktop (the desktop by the user's eyes: computer use cannot look at the Claude app).
- Measure before claiming a saving: `node scripts/analysis/waste-census.mjs`, against the baseline in [docs/ideas-10-23-26.md](docs/ideas-10-23-26.md) section 2.
- Icons: `node scripts/icons/make-icons.mjs`. Screenshots: capture the terminal's text, tag colours, `node scripts/screenshots/term-to-svg.mjs <capture.txt> <out.svg> --title "..."`.
- Where things stand: the newest file in [docs/handoffs](docs/handoffs). Where it is going: [docs/desktop-parity-10-23-26.md](docs/desktop-parity-10-23-26.md).
