# tiering-guard

**Keeps subagents on the model and effort you meant.** An untiered fleet runs every subagent on the main model (built-in Explore included), which can burn a month of usage in minutes.

![The effort dialog in a terminal: Use high first, then Run at xhigh, Refuse](screenshots/effort-dialog-terminal.svg)

<sub>A terminal session, rendered from the Terminal panel's text with `scripts/screenshots/term-to-svg.mjs`.</sub>

<img src="screenshots/effort-dialog-desktop.png" alt="The same dialog in the desktop app" width="480">

<sub>The same dialog in the desktop app.</sub>

## What you see

| Where | What |
|---|---|
| **Status entry** | The session's subagent mix: `agents haiku 3 · sonnet 1 · 2 routed · 1 defaulted · 1 refused`. *Routed* is a dispatch with no model the router classified; *defaulted* one that got its type's default. |
| **Agent's description** | A routed dispatch says how it was classified: `find loader [lookup: haiku]`, `review the diff [judgment: sonnet medium, read-only cap]`. |
| **Effort dialog** | A dispatch or Workflow launch at effort xhigh or max asks first, with the fan-out's price (`3 agents × ~46k cold prefix ≈ $0.69 on opus`): **Use high** (the first pick, so Enter is the cheap answer), **Run at xhigh**, or **Refuse**. |
| **Agent types** | `tiering-guard:haiku`, `sonnet-low`, `sonnet-medium`, `sonnet-high`, `opus-low`, `opus-medium`, `opus-high`, `opus-xhigh`: each sets its own model and effort, so no repo needs `.claude/agents`. |

The first session after install says once, in a toast, what the guard does.

## Commands

| Command | Does |
|---|---|
| `/tiering` | Answers this session's subagent mix (the status entry's text) and the active settings. |
| `/tiering demo dialog` | Shows the effort dialog now (Use high, Run at xhigh, Refuse) with a sample price, `3 agents × ~46k cold prefix ≈ $0.69 on opus`, labelled `(demo)`. Nothing is dispatched or counted; the pick is toasted as `demo: would ...`. |
| `/tiering demo off` | Clears demo state. `/tiering demo` alone lists the ids. |

## What it does

- **A dispatch with no model is routed by its task**: Haiku classifies the description and the head of the prompt as lookup, research, mechanical edit or judgment, and `routeModels` maps that to model and effort (built in: haiku; sonnet medium; sonnet low; opus medium). Explore, Plan and claude-code-guide only read, so they stay at sonnet or below. The effort is set on each of the agent's requests; an effort the Agent call gave itself stands. A classification that fails or names no kind falls back to the type table.
- **Otherwise it gets its type's default** from a table (Explore, claude-code-guide, statusline-setup: haiku; Plan, general-purpose and every other type: sonnet), or is refused, by the `noModel` setting. Workflow agents and teammates get the table, not the router. A forked or resumed agent is left alone.
- **Siblings are staggered**: subagents spawned together with the same parent, type and model share a ~46k prompt prefix (system prompt and tools) that each would write cold. The first starts at once; the others wait until its first reply streams (the prefix is cached by then), at most 7 s, and read the prefix from cache.
- **Fable refused** when `blockFable` is on (on at work, off at home): by name, by `inherit`, by a fork of a Fable session.
- **xhigh and max ask first** (`highEffort`: ask, allow, refuse), with the fan-out's cold-prefix price. A Workflow launch whose script asks for xhigh or max asks too (Use high rewrites the script's efforts), and one naming Fable is refused under `blockFable`. With nobody to ask (`claude -p`) it refuses.
- **Fails open**: a guard that breaks lets the dispatch through unguarded rather than stop every subagent.

## Settings

In `/plugin`, tiering-guard's configuration, or under `pluginConfigs["tiering-guard"]` in settings:

| Key | Default | Meaning |
|---|---|---|
| `noModel` | `default` | `default`: the table's model; `refuse`: refuse the dispatch; `allow`: let the engine decide (often the main model) |
| `typeModels` | empty | JSON merged over the table, e.g. `{"Explore":"sonnet","my:agent":"keep"}`. `keep` leaves the type's own definition to decide; `*` is every other type |
| `blockFable` | `false` | Refuse Fable for subagents |
| `highEffort` | `ask` | `ask`, `allow` or `refuse` effort xhigh and max |
| `router` | `true` | Route a dispatch with no model by a classification of its task; off, the type table alone |
| `routeModels` | empty | JSON merged over the routes, e.g. `{"judgment":"sonnet high","research":"haiku"}` |
| `stagger` | `true` | Hold siblings until the first has written the shared prefix |

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install tiering-guard@generic-build-tools --scope user
```

lean-gate turns tiering-guard on by default (its mod and its agent types), so nothing more is needed with it.

## Limits

- A type under `keep` with no model of its own inherits the main model; `blockFable` cannot see that in advance.
- A workflow agent's effort is not visible to the guard: the Workflow check reads the script's text (`effort: 'xhigh'`), so an effort computed at run time, or a named workflow, passes unasked. The agent count in its price is the script's `agent(` call sites, a floor.
- The router costs one Haiku call per routed dispatch (well under a cent) and about a second before the spawn.
- The stagger helps only siblings sharing type and model; a leader that never streams holds its followers the full 7 s.
- The status entry counts dispatches, not tokens: usage-meter has the cost.
