# lean-gate

A Claude Code mod with a hard off switch for extensions. MCP servers and connectors, plugin and claude.ai skills, plugin agents and your own, and other mods stay out of the prompt and are refused until you turn them on, in one repo or everywhere. Built-in tools, skills and agents, and the desktop app's own servers (`ccd_*`, browser, terminal, computer use), are never touched.

Measured 10-23-26 with `scripts/probes/run-prompt-probe.ps1` (headless, genericBuildTools, Haiku 5.5): the first request went from 52.9k to 41.4k input tokens. The skill listing went from 29.9k characters to 7.8k, the deferred-tool names from 5.4k to 1.8k, the MCP instructions from 2.8k to none.

What off means:

- **MCP server**: its tools wait behind ToolSearch and leave the deferred-tools list, its instructions leave the prompt, and a call is refused with the line to turn it on.
- **Skill**: it leaves the skill listing and the model's Skill call is refused. A `/name` you type yourself still runs.
- **Agent type**: neither listed nor dispatched.
- **Mod**: never loads (only mods that load after lean-gate are judged).

Where it shows:

- **Band above the prompt when a session opens**, before the first prompt: what is off and about how many tokens a call it keeps out (last session's figure until this session's first request), with Manage and Hide. It goes at the first prompt.
- **Status entry**: `lean: 9 off · ~11.5k tok`.
- **`/lean`**: a pane with each group and On here, On everywhere, Off. Also `/lean on <group>` (this repo), `/lean on <group> all` (everywhere), `/lean off <group>`, `/lean list`. A group can be named by part of its key or label (`/lean on gmail`); `skill:<name>` and `agent:<name>` turn on one item.

Turning something on mid-session keeps the prompt cache: the model is told beside your next prompt, and loads the tools through ToolSearch. A mod changes after `/reload-plugins`.

The on-list lives in the mod's store (`on`: everywhere, and per repo root). On by default: usage-meter.

Not covered: a classic plugin's own hooks still run (its SessionStart context, say): turn the plugin off in `/plugin` for that. MCP servers still connect; only their tokens and calls are gated. The desktop app's servers are known by name.

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install lean-gate@generic-build-tools --scope user
```

The mod is then read from `mods/lean-gate/` itself: edit it there and run `/reload-plugins` in a session. It needs a Claude Code new enough for hooks modules (2.1.308 worked; 2.1.285 does not load them).
