# tiering-guard

**Keeps subagents on the model and effort you meant.** An untiered fleet runs every subagent on the main model (built-in Explore included), which can burn a month of usage in minutes.

![The effort dialog in a terminal: Use high first, then Run at xhigh, Refuse](screenshots/effort-dialog-terminal.svg)

<sub>A terminal session, rendered from the Terminal panel's text with `scripts/screenshots/term-to-svg.mjs`.</sub>

<img src="screenshots/effort-dialog-desktop.png" alt="The same dialog in the desktop app" width="480">

<sub>The same dialog in the desktop app.</sub>

## What you see

| Where | What |
|---|---|
| **Status entry** | The session's subagent mix: `agents haiku 3 · sonnet 1 · 2 defaulted · 1 refused`. *Defaulted* is a dispatch with no model that got its type's default. |
| **Effort dialog** | A dispatch at effort xhigh or max asks first: **Use high** (the first pick, so Enter is the cheap answer), **Run at xhigh**, or **Refuse**. |
| **Agent types** | `tiering-guard:haiku`, `sonnet-low`, `sonnet-medium`, `sonnet-high`, `opus-low`, `opus-medium`, `opus-high`, `opus-xhigh`: each sets its own model and effort, so no repo needs `.claude/agents`. |

The first session after install says once, in a toast, what the guard does.

## What it does

- **A dispatch with no model gets its type's default** from a table (Explore, claude-code-guide, statusline-setup: haiku; Plan, general-purpose and every other type: sonnet), or is refused, by the `noModel` setting. Workflow agents and teammates count too. A forked or resumed agent is left alone.
- **Fable refused** when `blockFable` is on (on at work, off at home): by name, by `inherit`, by a fork of a Fable session.
- **xhigh and max ask first** (`highEffort`: ask, allow, refuse). With nobody to ask (`claude -p`) it refuses.
- **Fails open**: a guard that breaks lets the dispatch through unguarded rather than stop every subagent.

## Settings

In `/plugin`, tiering-guard's configuration, or under `pluginConfigs["tiering-guard"]` in settings:

| Key | Default | Meaning |
|---|---|---|
| `noModel` | `default` | `default`: the table's model; `refuse`: refuse the dispatch; `allow`: let the engine decide (often the main model) |
| `typeModels` | empty | JSON merged over the table, e.g. `{"Explore":"sonnet","my:agent":"keep"}`. `keep` leaves the type's own definition to decide; `*` is every other type |
| `blockFable` | `false` | Refuse Fable for subagents |
| `highEffort` | `ask` | `ask`, `allow` or `refuse` effort xhigh and max |

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install tiering-guard@generic-build-tools --scope user
```

lean-gate turns tiering-guard on by default (its mod and its agent types), so nothing more is needed with it.

## Limits

- A type under `keep` with no model of its own inherits the main model; `blockFable` cannot see that in advance.
- A workflow agent's effort is not visible to the guard: only Agent tool calls ask before xhigh or max.
- The status entry counts dispatches, not tokens: usage-meter has the cost.
