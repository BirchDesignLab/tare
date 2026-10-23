# lean-gate

**A hard off switch for extensions.** MCP servers and connectors, plugin and claude.ai skills, a plugin's hook context, plugin agents and your own, and other mods stay out of the prompt and are refused until you turn them on, in one repo or everywhere; something on everywhere can be turned off in one repo. A heavy built-in tool (Artifact's description is 21.4k characters) can wait behind ToolSearch, verbose built-in descriptions can be trimmed, and a tool sessions keep loading late can be put in front from the start.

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
| `/lean trim [all]` / `/lean untrim [all]` | Trims every built-in description lean-gate has a trim for, in this repo / everywhere; untrim puts the engine's text back. From the next session. |
| `/lean trim <tool> [all]` | Trims one: Artifact, PowerShell, Agent, Workflow, ScheduleWakeup. |
| `/lean front <MCP tool> [all]` | Puts one MCP tool in front from a session's start (its server must be on), so loading it later costs no cache rewrite. Works for a built-in the engine defers itself too (Monitor). |
| `/lean list` | Every group, its state, its key and size. |
| `/lean demo band` / `/lean demo off` | Shows the session-open band now, with sample figures and `(demo)`, even past the second prompt; Hide (which only toasts what it would do) or `demo off` clears it. Changes no setting or group. `/lean demo` alone lists the ids. |

A group can be named by part of its key or label (`/lean on gmail`); `skill:<name>` and `agent:<name>` turn on one item.

## What off means

- **MCP server**: its tools wait behind ToolSearch and leave the deferred-tools list, its instructions leave the prompt, and a call is refused with the line to turn it on.
- **Skill**: it leaves the skill listing and the model's Skill call is refused. A `/name` you type yourself still runs.
- **Agent type**: neither listed nor dispatched.
- **Mod**: never loads (only mods that load after lean-gate are judged).
- **A classic plugin's hook context** (its SessionStart text, a per-prompt reminder): left out of the prompt from a session's start. lean-gate finds whose hook wrote a text from the installed plugins' own hook configs: the one plugin hooked on that event that the text names, else the only one hooked on it where no settings hook is. A text it cannot place is left alone, since it may be your own settings hook. The hook itself still runs.
- **Deferred built-in tool**: waits behind ToolSearch; its name stays in the deferred-tools list and the model loads it by name (checked live). It takes effect from the next session, since changing the tool list mid-session rewrites the whole prompt cache. `/lean list` names the built-ins of 5,000 characters or more.

## Trimmed descriptions (opt in)

The engine's descriptions of a few built-in tools carry examples and say some rules twice. `/lean trim` swaps in a shorter text for each, written to keep every rule the tool needs: the PowerShell 5.1 pitfalls, the timeouts, the git rules, when to spawn an agent and how to brief one, Workflow's opt-in rule, the Artifact publishing and update rules. What goes: Workflow's sample script (the workflow-authoring skill it points to carries the examples), PowerShell's generic syntax notes and step lists, the long "when to use" essay in Agent, repeated sentences in Artifact and ScheduleWakeup.

| Tool | Engine (2.1.308) | Trimmed |
|---|---|---|
| Artifact | 21,387 | 18,718 (-12%) |
| PowerShell | 8,620 | 6,447 (-25%) |
| Workflow | 3,411 | 2,444 (-28%) |
| Agent | 3,227 | 2,497 (-23%) |
| ScheduleWakeup | 3,148 | 2,465 (-22%) |

All five on: **39,337 to 36,878 input tokens on a headless session's first request (-2.46k, -6.2%)**, the same both runs each way (Haiku 5.5, CLI 2.1.308, `scripts/check-trims.ps1`).

Tool use with the trims and without them, Haiku 5.5 (the model most likely to lean on an example), passes per arm:

| Check | Trimmed | Engine's text |
|---|---|---|
| Agent: a one-glob lookup done inline, no subagent (`claude plugin eval`, 5 runs) | 5/5 | 5/5 |
| Agent: the brief states goal, scope and what to send back (`claude plugin eval`, LLM judge on the trace, 5 runs) | 5/5 | 5/5 |
| PowerShell: chain without `&&` or `\|\|`, file made (3 runs) | 3/3 | 3/3 |
| PowerShell: two-line commit message with a literal `$HOME` | 2/3 | 2/3 |
| PowerShell: `$env:` for a one-call variable, no `export` | 3/3 | 3/3 |
| ScheduleWakeup: one ~8-minute CI check at 240-600 s, with prompt, reason and noop | 3/3 | 3/3 |
| Workflow: not called without an opt-in | 3/3 | 3/3 |
| Workflow: with "ultracode", loads workflow-authoring first, script opens with the `meta` literal | 3/3 | 3/3 |
| Artifact: a verdict for the person alone stays in the terminal | 3/3 | 3/3 |
| Artifact: a team dashboard starts with `quickstart`, intent `other` | 3/3 | 3/3 |

No check moved, so every trim stays. `claude plugin eval` reaches only the Agent tool (its runs get a fixed tool set, and granting a shell trips its sandbox check here), so the rest ran headless through `scripts/run-trim-ab.ps1`, with Artifact and Workflow calls refused so nothing was published or run. The eval suite and its arm (every trim on, nothing else) are in `trim-evals/`.

- Each trim is a list of cuts: a span of the engine's text, named by its first and last words and its fingerprint, and what stands in its place. A cut whose span changed (another CLI version, a desktop session that words a paragraph differently) is left out and the engine's text stays, so a rule the engine adds is never cut unseen. `scripts/trim-check.mjs <dump>` shows which cuts still apply after a CLI update; `scripts/dump-descriptions.ps1` makes the dump.
- Like deferral, a trim applies from a session's start only (a changed description mid-session rewrites the whole cache), and a reload answers as the session began.
- Off by default: shorter is not free if a model leans on an example. The checks above are small; turn on what you use, and `/lean untrim` if a tool's use gets worse.

## Tools loaded late

A ToolSearch load late in a long session rewrites the prompt cache from the tool list on (30 schemas at 450k context rewrote 394k cached tokens, about $2 on Opus 5.5). When the main thread loads a tool through ToolSearch at 30k tokens of context or more, lean-gate says so once in a toast, with the command that puts the tool in front from the start (`/lean front <tool> here`), and the band of the next sessions in this repo (for 14 days) names the tools sessions here loaded late, until each is in front. Turn on early what a session will load.

Never touched: built-in skills and agents, and the desktop app's own servers (`ccd_*`, browser, terminal, computer use).

## Mid-session, reloads and cache

- **Turning something on mid-session keeps the prompt cache**: the model is told beside your next prompt, held texts included, and loads tools through ToolSearch. A mod changes after `/reload-plugins`. A ToolSearch load late in a long session is not free, gate or no gate (see Tools loaded late): turn on early what a session will need.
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
