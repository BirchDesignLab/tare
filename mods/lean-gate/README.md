# lean-gate

**A hard off switch for extensions.** MCP servers and connectors, plugin and claude.ai skills, a plugin's hook context, plugin agents and your own, and other mods stay out of the prompt and are refused until you turn them on, in one repo or everywhere; something on everywhere can be turned off in one repo. A heavy built-in tool (Artifact's description is 21.6k characters) can wait behind ToolSearch.

![/lean in a terminal: each group with its buttons, the band, the status entry](screenshots/pane-terminal.svg)

<sub>A terminal session, rendered from the Terminal panel's text with `scripts/screenshots/term-to-svg.mjs`.</sub>

Measured on the first request of a headless session in this repo (Haiku 5.5, `scripts/check-live.ps1`): **53.0k input tokens with no gate, 38.9k with the gate, 27.1k with Artifact deferred too.**

## What you see

| Where | What |
|---|---|
| **Band above the prompt** | When a session opens: `lean-gate: 16 extensions off, about 8.2k tokens a call kept out (last session). Manage Hide`. It goes at the second prompt (the desktop starts a session's engine only with the first). |
| **Status entry** | `16 off · ~8.2k tok kept out`; `prompt trimmed from next session` while lean-gate joined a session already running. |
| **`/lean` pane** | Each group, biggest first, with its state, what it holds and its size, and the buttons that apply: On here, On everywhere, Off here, Off everywhere (Defer here, Defer everywhere for a built-in tool). |

Before a session's first request the figures are the last session's in this repo, and say so.

## Commands

| Command | Does |
|---|---|
| `/lean` | Opens the pane. |
| `/lean on <group>` / `/lean on <group> all` | On in this repo / everywhere. |
| `/lean off <group>` / `/lean off <group> all` | Off in this repo (even where it is on everywhere) / everywhere. |
| `/lean defer <tool> [all]` / `/lean front <tool> [all]` | Moves a built-in tool behind ToolSearch, or back in front, from the next session. |
| `/lean list` | Every group, its state, its key and size. |

A group can be named by part of its key or label (`/lean on gmail`); `skill:<name>` and `agent:<name>` turn on one item.

## What off means

- **MCP server**: its tools wait behind ToolSearch and leave the deferred-tools list, its instructions leave the prompt, and a call is refused with the line to turn it on.
- **Skill**: it leaves the skill listing and the model's Skill call is refused. A `/name` you type yourself still runs.
- **Agent type**: neither listed nor dispatched.
- **Mod**: never loads (only mods that load after lean-gate are judged).
- **A classic plugin's hook context** (its SessionStart text, a per-prompt reminder): left out of the prompt from a session's start. lean-gate finds whose hook wrote a text from the installed plugins' own hook configs: the one plugin hooked on that event that the text names, else the only one hooked on it where no settings hook is. A text it cannot place is left alone, since it may be your own settings hook. The hook itself still runs.
- **Deferred built-in tool**: waits behind ToolSearch; its name stays in the deferred-tools list and the model loads it by name (checked live). It takes effect from the next session, since changing the tool list mid-session rewrites the whole prompt cache. `/lean list` names the built-ins of 5,000 characters or more.

Never touched: built-in skills and agents, and the desktop app's own servers (`ccd_*`, browser, terminal, computer use).

## Mid-session, reloads and cache

- **Turning something on mid-session keeps the prompt cache**: the model is told beside your next prompt, held texts included, and loads tools through ToolSearch. A mod changes after `/reload-plugins`. A ToolSearch load late in a long session is not free, gate or no gate (30 schemas at 450k context rewrote 394k cached tokens, about $2 on Opus 5.5): turn on early what a session will need.
- **Joining a running session** (an install, an enable): what is off is refused from then on, but the listings already sent stay as they are, since rewriting them costs a full cache rebuild (one measured miss: 311k tokens, about $1.58). The model is told once what is off; the prompt is trimmed from the next session.
- **A reload changes no prompt**: lean-gate keeps every answer it gave in the session's state and answers each ask after `/reload-plugins` as before. A `/clear` starts afresh.

## The on-list

Kept in the mod's store: `on` and `off`, each everywhere and per repo root. A repo's word beats the global one, which beats the default. On by default: usage-meter and tiering-guard (a guard that is off defeats itself). A store made before a default was added gets it on everywhere once, unless it is off somewhere on purpose. lean-sessions, sdd-kit and everything else stay off until turned on.

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install lean-gate@generic-build-tools --scope user
```

The mod is read from `mods/lean-gate/` itself: edit it there and run `/reload-plugins` in a session. It needs a Claude Code new enough for hooks modules (2.1.308 works; 2.1.285 does not load them). lean-gate fails closed on MCP and Skill calls: a broken copy blocks them in every session, so test before every change lands.

## Limits

- A classic plugin's hooks still run (only their text is gated): turn the plugin off in `/plugin` to stop them. MCP servers still connect; only their tokens and calls are gated.
- The desktop names claude.ai connectors by an id: lean-gate labels one from its instructions (`Claude Docs (MCP)`) or its first tools (`MCP ba367d0a (d1_database_create, ...)`).
- In a terminal the pane opens inline above the prompt, as tall as the screen spares; focus it and use the arrows to scroll the rest.
