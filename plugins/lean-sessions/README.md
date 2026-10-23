# lean-sessions

Skills for running several Claude Code sessions without burning limits: a manager that alone watches context and usage, short lane and planner briefs, one structured message per lane stop, and handoff and STATUS templates. Plain text; no hooks, no mod runtime, so it works on any Claude Code that loads plugins.

Why: in the 10-22-26 spend analysis the manager was 17% of spend and every long-lived main thread at about 290k context cost far more. The levers are smaller contexts (hand over near 150k, state in files), fewer calls per wake (one message per stop) and cheaper routers (a Sonnet manager). See `docs/discovery-10-22-26.md` section 2.

| Skill | Use it for |
|---|---|
| `lean-manager` | The manager session: roles, tracking each lane with `get_usage`, the handover thresholds, the loop, the sha rule |
| `lean-lane-brief` | A lane's start brief: template, what to carry, what to leave out |
| `lean-planner-brief` | A planner's brief and what a lane-ready plan holds |
| `lean-lane-message` | The one structured message a lane sends per stop: branch, head sha from git, the ask, the options |
| `lean-handoff` | The handoff and STATUS templates and where each kind of record lives |

The thresholds (inline lane 35%, workflow lane and manager 50%, 5-hour 85-90%, weekly 80-90%) are the manager's own; lane and plan prompts never carry them. They come from queryModule's session rules and are soft.

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install lean-sessions@generic-build-tools --scope user
```

Five skill descriptions join the skill listing (about 1k characters). To keep them out of sessions that are not managers, leave the plugin off and turn it on per repo with lean-gate (`/lean on plugin:lean-sessions`).

Validate: `claude plugin validate plugins/lean-sessions`.
