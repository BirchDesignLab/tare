# genericBuildTools

Claude Code mods and plugins that make usage visible, keep the prompt lean and keep subagents on the right model. Built for one machine and one day job (an enterprise seat with monthly limits); every piece is generic.

![Three status entries under the prompt after an Explore dispatch: tiering-guard's subagent mix, lean-gate's count, usage-meter's cost line](docs/screenshots/suite-terminal.svg)

<sub>A terminal session, rendered from the Terminal panel's text with `scripts/screenshots/term-to-svg.mjs`.</sub>

![The desktop app: usage-meter's band above the prompt, the three status entries in the footer and their popover](docs/screenshots/desktop-status.png)

<sub>The desktop app: usage-meter's band above the prompt, the status entries in the footer, all three in its popover.</sub>

## The suite

| | Plugin | What it does | Where it shows | On by default with lean-gate |
|---|---|---|---|---|
| <img src="mods/usage-meter/.claude-plugin/icon.png" width="28"> | [usage-meter](mods/usage-meter) | Records every model call in a local ledger; cost, context, limits and cache at a glance | Status entry, alerts band, `/meter` pane, `/meter-report` | yes |
| <img src="mods/lean-gate/.claude-plugin/icon.png" width="28"> | [lean-gate](mods/lean-gate) | Keeps MCP servers, skills, hook contexts, agents and mods out of the prompt until turned on | Band at session start, status entry, `/lean` pane | itself |
| <img src="mods/tiering-guard/.claude-plugin/icon.png" width="28"> | [tiering-guard](mods/tiering-guard) | Gives a subagent with no model its type's default, blocks Fable where wanted, asks before xhigh and max | Status entry, effort dialog | yes |
| <img src="plugins/lean-sessions/.claude-plugin/icon.png" width="28"> | [lean-sessions](plugins/lean-sessions) | Skills for a manager and its lanes: briefs, one message per stop, handoff templates | Skills (`/lean-manager` ...) | no: `/lean on lean-sessions` |
| | [sdd-kit](plugins/sdd-kit) | Subagent-driven development as Workflow scripts: `sdd-task`, `sdd-wave`, `branch-review` | Workflows | no |

usage-meter, lean-gate and tiering-guard are mods (hooks modules); they need a Claude Code new enough to load them (2.1.308 works). lean-sessions and sdd-kit are classic plugins.

## Install

From a shell:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install usage-meter@generic-build-tools --scope user
claude plugin install lean-gate@generic-build-tools --scope user
claude plugin install tiering-guard@generic-build-tools --scope user
claude plugin install lean-sessions@generic-build-tools --scope user
```

Each is read from its folder here: edit it and run `/reload-plugins` in a session. At work, follow [docs/work-setup.md](docs/work-setup.md) (policy keys to check, the budget, lean-gate's on-list and tiering-guard's table for work).

## A first session

1. **Before you type**: lean-gate's band says what it keeps out (`16 extensions off, about 8.2k tokens a call kept out`). Manage opens `/lean`.
2. **After the first answer**: usage-meter's status entry shows context, cost per call, the session and the month. `/meter backfill` once imports your past sessions, so the month is whole.
3. **When a subagent runs**: tiering-guard's entry shows the mix (`agents haiku 1 · 1 defaulted`); an xhigh dispatch asks first.
4. **When something needs you**: usage-meter's band warns of a handover-size context, an expiring cache on a big context, a rate limit past 80% or a month over budget.

## Developing

- Load the plugin-authoring skill before touching a mod. The installed mods are live in every session on this machine: change a scratch copy, run its checks, then copy it in.
- Checks per mod: `claude plugin test mods\<name>`, `claude plugin validate mods\<name>`, `scripts\typecheck-mod.ps1 mods\<name>`.
- Icons: `node scripts/icons/make-icons.mjs`. Screenshots: capture the terminal's text, tag colours, `node scripts/screenshots/term-to-svg.mjs <capture.txt> <out.svg> --title "..."`.
- Where things stand: the newest file in [docs/handoffs](docs/handoffs); the plan: [docs/ideas-10-23-26.md](docs/ideas-10-23-26.md).
