# tiering-guard

Keeps subagents on the model and effort you meant. An untiered fleet runs every subagent on the main model (built-in Explore included), which can burn a month of usage in minutes.

What it does:

- **A dispatch with no model gets its type's default** from a table (Explore, claude-code-guide, statusline-setup: haiku; Plan, general-purpose and every other type: sonnet), or is refused, by the `noModel` setting. Workflow agents and teammates count too. A forked or resumed agent is left alone.
- **Fable refused** when `blockFable` is on (on at work, off at home): by name, by `inherit`, by a fork of a Fable session.
- **xhigh and max ask first**: Run it, Use high, or Refuse (`highEffort`: ask, allow, refuse). With nobody to ask (`claude -p`) it refuses.
- **Tiered agent types** ship in `agents/`: `tiering-guard:haiku`, `sonnet-low|medium|high`, `opus-low|medium|high|xhigh`. Each sets its own model and effort, so no repo needs `.claude/agents`.
- **Status entry**: the session's subagent mix, `agents haiku 3 · sonnet 1 · 2 defaulted · 1 refused`.

## Settings

| Key | Default | Meaning |
|---|---|---|
| `noModel` | `default` | `default`: table model; `refuse`: refuse; `allow`: let the engine decide |
| `typeModels` | empty | JSON merged over the built-in table, e.g. `{"Explore":"sonnet","my:agent":"keep"}`. `keep` leaves the type's own definition to decide; `*` is every other type |
| `blockFable` | `false` | Refuse Fable for subagents |
| `highEffort` | `ask` | `ask`, `allow` or `refuse` effort xhigh and max |

Set them in the plugin's config menu, or under `pluginConfigs["tiering-guard"]` in settings.

## Install

From the folder marketplace in this repo:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install tiering-guard@generic-build-tools --scope user
```

If lean-gate runs, turn tiering-guard on there: `/lean on tiering-guard all` (lean-gate keeps unknown mods and plugin agents off).

## Limits

- A type with no model in the table under `keep` inherits the main model; blockFable cannot see that in advance.
- A workflow agent's effort is not visible to the guard: only Agent tool calls ask before xhigh or max.
- Its status entry counts spawns, not tokens; usage-meter has the cost.
