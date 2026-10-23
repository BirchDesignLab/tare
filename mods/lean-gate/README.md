# lean-gate

A Claude Code mod with a hard off switch for extensions. MCP servers and connectors, plugin and claude.ai skills, a plugin's own hook context, plugin agents and your own, and other mods stay out of the prompt and are refused until you turn them on, in one repo or everywhere; something on everywhere can be turned off in one repo. Built-in skills and agents, and the desktop app's own servers (`ccd_*`, browser, terminal, computer use), are never touched; a heavy built-in tool (Artifact's description is 21.6k characters) stays in front unless you defer it.

Measured 10-23-26 with `scripts/probes/run-prompt-probe.ps1` (headless, genericBuildTools, Haiku 5.5): the first request went from 52.9k to 41.4k input tokens. The skill listing went from 29.9k characters to 7.8k, the deferred-tool names from 5.4k to 1.8k, the MCP instructions from 2.8k to none. v1, measured the same way (`mods/lean-gate/scripts/check-live.ps1`): 53.0k with no gate, 38.9k with the gate (caveman's and superpowers' hook contexts, 6.9k characters, now left out too), 27.1k with Artifact deferred as well.

What off means:

- **MCP server**: its tools wait behind ToolSearch and leave the deferred-tools list, its instructions leave the prompt, and a call is refused with the line to turn it on.
- **Skill**: it leaves the skill listing and the model's Skill call is refused. A `/name` you type yourself still runs.
- **Agent type**: neither listed nor dispatched.
- **Mod**: never loads (only mods that load after lean-gate are judged).
- **A classic plugin's hook context** (its SessionStart text, a per-prompt reminder): left out of the prompt from a session's start. lean-gate knows whose hook wrote a text from the installed plugins' own hook configs (`~/.claude/plugins/installed_plugins.json`, then each plugin's `hooks/hooks.json` or the `hooks` in its `plugin.json`): the one plugin hooked on that event that the text names, else the only one hooked on it where no settings hook is. A text it cannot place is left alone, since it may be your own settings hook. The hook itself still runs. Turned on mid-session, the model is told the held text beside your next prompt.
- **Deferred built-in tool**: waits behind ToolSearch (its name stays in the deferred-tools list, the model loads it by name). Opt in with `/lean defer <tool>` (this repo) or `/lean defer <tool> all`; `/lean front <tool> [all]` undoes it. It takes effect from the next session: changing the tool list mid-session rewrites the whole prompt cache. The engine names only the tools it deferred itself, so lean-gate adds the deferred built-ins to each loop's first deferred-tools notice (checked live: the model loaded Artifact through ToolSearch). `/lean list` names the built-ins at 5,000 characters or more.

Where it shows:

- **Band above the prompt when a session opens**, before the first prompt: what is off and about how many tokens a call it keeps out (last session's figure until this session's first request), with Manage and Hide. It goes at the first prompt. Checked in a terminal: `lean-gate: 11 extensions off. Manage Hide`.
- **Status entry** (the engine puts the plugin's name in front): `⚠ lean-gate: 11 off · ~11.5k tok kept out`, beside usage-meter's and above the caveman line.
- **`/lean`**: a pane with each group and On here, On everywhere, Off here, Off everywhere (Front and Defer for a built-in tool). Also `/lean on <group>` (this repo), `/lean on <group> all` (everywhere), `/lean off <group>` (this repo, even where it is on everywhere), `/lean off <group> all`, `/lean list`. A group can be named by part of its key or label (`/lean on gmail`); `skill:<name>` and `agent:<name>` turn on one item.

Turning something on mid-session keeps the prompt cache: the model is told beside your next prompt, and loads the tools through ToolSearch. A mod changes after `/reload-plugins`. A ToolSearch load late in a long session is not free on its own, gate or no gate: loading 30 tool schemas at 450k context rewrote 394k cached tokens (about $2 on Opus 5.5), so turn on early what a session will need.

**Joining a running session** (an install, or an enable mid-session): lean-gate refuses what is off from then on, but leaves the listings already sent as they are and moves no tool, since rewriting them costs a full prompt-cache rebuild (measured: one full miss of 311k tokens, about $1.58, when v0.1 deferred three Claude Docs tools in a running session). The model is told once, beside the next prompt, what is off; the prompt itself is trimmed from the next session. The status entry says `prompt trimmed from next session` meanwhile. Which way a session runs is kept per session, so a reload or a resume renders the listings as the session began. Hook contexts and built-in tools are touched only in a conversation lean-gate shaped from its first prompt, so loading v1 into a running session changes nothing it already sent.

**A reload changes no prompt**: `/reload-plugins` makes the engine ask again for what the conversation holds. lean-gate keeps every answer it gave in the session's state (`$.state`: the answers by what was asked, the held texts, the changes not yet told), and answers each ask as it did before, even after you turned something on or off; only what comes after follows the list as it stands. A `/clear` starts afresh.

The on-list lives in the mod's store (`on`: everywhere and per repo root, and `off`: everywhere and per repo root). On by default: usage-meter and tiering-guard (a guard that off would defeat). A store made before a default was added gets it turned on everywhere once, at the next load, unless it is off somewhere on purpose; the store's `defaults` number records that, so turning it off later sticks. lean-sessions, sdd-kit and the rest stay off until turned on.

Not covered: a classic plugin's hooks still run (only their text is gated): turn the plugin off in `/plugin` to stop them. MCP servers still connect; only their tokens and calls are gated. The desktop app's servers are known by name. The desktop names claude.ai connectors by an id (`mcp:1a59c906-...`): lean-gate labels one from its instructions (`Claude Docs (MCP)`) or its first tools (`MCP ba367d0a (d1_database_create, ...)`).

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install lean-gate@generic-build-tools --scope user
```

The mod is then read from `mods/lean-gate/` itself: edit it there and run `/reload-plugins` in a session. It needs a Claude Code new enough for hooks modules (2.1.308 worked; 2.1.285 does not load them).
