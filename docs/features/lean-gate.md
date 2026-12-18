<img src="assets/lean-gate/banner.svg" alt="lean-gate, core level">

[Tare](../../README.md) › [docs](../README.md) › core › lean-gate · [next: tiering guard →](tiering-guard.md)

**MCP servers, skills, agents and other plugins stay out of the prompt until you turn them on.**

| Level | Default | Option | Command |
|---|---|---|---|
| **core** | on at core and above | `leanGate`: `auto` · `on` · `off` | `/lean` |

<img src="assets/lean-gate/demo.svg" alt="lean-gate's segment of the status entry says how many extensions are off and how many tokens a call are kept out; the /lean pane lists each group by size with On here and On everywhere buttons." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Status line | Its part of Tare's one status entry: `9 off · 6.1k kept` |
| `/meter` pane, kept cold | What lean-gate keeps out of every call, priced: `lean-gate · 6.1k tok a call · ≈ $3.80` |
| Toast, once | What it hid: `lean-gate hid Gmail (MCP), Slack (MCP), caveman (plugin) and 2 more: off until you turn it on.` |
| `/lean` pane | Each group, biggest first, with state, size and four buttons, from `On here` to `Off everywhere`. |
| `/lean audit` pane | Each instruction file loaded into every request, biggest first, with its findings beneath and a total. |
| A refused call | The model learns how to ask: `lean-gate switched Gmail (MCP) off for this session.` |

## What it saves

Measured on the first request of a headless session in this repository (Haiku 5.5, Claude Code 2.1.308, with [`check-live.ps1`](../../tare/scripts/lean-gate/check-live.ps1) from `tare/scripts/lean-gate/`):

| Setup | Input tokens |
|---|---|
| No gate | 53.0k |
| Gate on | 38.9k |
| Gate on, Artifact deferred | 27.1k |

Trimming five built-in descriptions on top: 39,337 to 36,878 input tokens (-2.46k, -6.2%), the same on both runs each way ([`check-trims.ps1`](../../tare/scripts/lean-gate/check-trims.ps1), same folder). What it saves you depends on what you have installed; `/lean list` shows each group's size.

## Turn it on

It comes with Tare; there is nothing separate to install. It is in the core level, the default, so it is on from the first session. Set `leanGate` to `off` to drop it, or to `on` to keep it whatever the level.

## Commands

| Command | Does |
|---|---|
| `/lean` | Opens the pane. |
| `/lean on <group> [all]` | On in this repo, or everywhere with `all`. |
| `/lean off <group> [all]` | Off in this repo (even where it is on everywhere), or everywhere. |
| `/lean defer <tool> [all]` | Moves a built-in tool behind ToolSearch, from the next session. |
| `/lean front <tool> [all]` | Puts a built-in or MCP tool in front from a session's start, from the next session. |
| `/lean trim [<tool>] [all]` | Swaps in a shorter description for Artifact, PowerShell, Agent, Workflow, ScheduleWakeup, or all five. |
| `/lean untrim [<tool>] [all]` | Puts the engine's text back. |
| `/lean list` | Every group, its state, its key and size. |
| `/lean audit` | Audits the instruction files (below). Reads them, changes none, costs no tokens. |
| `/lean demo audit` | Opens the audit pane with sample files marked `(demo)`; `/lean demo off` clears it. |

A group can be named by part of its key or label (`/lean on gmail`); `skill:<name>` and `agent:<name>` turn on one item.

<details><summary><b>Settings</b></summary>

One option in `/config`, under tare:

| Option | Default | What it does |
|---|---|---|
| `leanGate` | `auto` | `auto` follows the level (on from core); `on` or `off` whatever the level |

Every other choice is a `/lean` command, kept in Tare's store as `on` and `off` lists, each everywhere and per repo root. A repo's word beats the global one, which beats the default.

| Default | Applies to |
|---|---|
| On | Built-in tools (until you defer one) |
| Off | Everything you installed or connected: MCP servers and connectors, plugin and claude.ai skills, plugin hook context, plugin agents and your own, other mods |
| Untouched | Built-in skills and agents; managed and bundled extensions; the desktop app's own servers (`ccd_*`, browser, terminal, computer use); Tare itself |

Tare's own features are not groups here: the level and each feature's option decide them. lean-gate never lists or gates Tare's own hooks module, skills, agent types or tools.

</details>

<details><summary><b>How it works</b></summary>

**What off means**
- **MCP server**: its tools wait behind ToolSearch and leave the deferred-tools list, its instructions leave the prompt, and a call is refused with the line to turn it on.
- **Skill**: it leaves the skill listing and the model's Skill call is refused. A `/name` you type yourself still runs.
- **Agent type**: neither listed nor dispatched.
- **Mod**: never loads (see the load-order limit).
- **A classic plugin's hook context** (its SessionStart text, a per-prompt reminder): left out of the prompt from a session's start. lean-gate finds whose hook wrote a text from the installed plugins' hook configs: the one plugin hooked on that event that the text names, else the only one hooked on it where no settings hook is. A text it cannot place is left alone, since it may be your own settings hook. The hook itself still runs.
- **Deferred built-in tool**: waits behind ToolSearch; its name stays in the deferred-tools list and the model loads it by name. `/lean list` names the built-ins of 5,000 characters or more (Artifact's description is 21.4k characters).

**Tare's fleet skills.** Tare ships five skills for running lanes (`tare:lean-manager`, `tare:lean-handoff`, `tare:lean-lane-brief`, `tare:lean-lane-message`, `tare:lean-planner-brief`). While the fleet-skills feature is off (below the fleet level, unless its option says on), lean-gate takes them out of the skill listing and refuses a Skill call to one with a note naming `/tare level fleet`. With lean-gate off, Tare hides them the same way.

**Where it shows.** The band at rest is the context gauge and carries nothing from lean-gate. The status segment keeps the count and the tokens kept out for the whole session, and the Meter's kept-cold list prices them.

**The one-time toast.** The first time lean-gate hides a group it has not named before, it names up to three, with the command that turns one on everywhere. At most one toast a load; each group is named once.

**Mid-session, reloads and cache**
- Turning something on mid-session keeps the prompt cache: the model is told beside your next prompt, held texts included, and loads tools through ToolSearch. A mod changes after `/reload-plugins`.
- Joining a running session (an install, an enable): what is off is refused from then on, but the listings already sent stay, since rewriting them rebuilds the whole cache (one measured miss rewrote 311k tokens). The model is told once what is off; the status segment says `prompt trimmed from next session`.
- A reload changes no prompt: lean-gate keeps every answer it gave in the session's state and answers the same after `/reload-plugins`. A `/clear` starts afresh.
- Deferral, fronting and trims apply from a session's start only, since a changed tool list mid-session rewrites the cache.

**Tools loaded late.** A ToolSearch load late in a long session rewrites the prompt cache from the tool list on (30 schemas at 450k context rewrote 394k cached tokens). When the main thread loads a tool that way at 30k tokens of context or more, lean-gate says so once in a toast with `/lean front <tool> here`, and the band of the next sessions in this repo (for 14 days) names the tools loaded late until each is in front.

**Trimmed descriptions (opt in).** The engine's descriptions of a few built-in tools carry examples and say some rules twice. `/lean trim` swaps in a shorter text for each that keeps every rule the tool needs: the PowerShell 5.1 pitfalls, timeouts, git rules, when to spawn an agent and how to brief one, Workflow's opt-in rule, Artifact's publishing and update rules. What goes: Workflow's sample script, PowerShell's generic syntax notes, the long "when to use" essay in Agent, repeated sentences in Artifact and ScheduleWakeup.

| Tool | Engine (2.1.308), chars | Trimmed |
|---|---|---|
| Artifact | 21,387 | 18,718 (-12%) |
| PowerShell | 8,620 | 6,447 (-25%) |
| Workflow | 3,411 | 2,444 (-28%) |
| Agent | 3,227 | 2,497 (-23%) |
| ScheduleWakeup | 3,148 | 2,465 (-22%) |

Tool use with and without the trims, Haiku 5.5 (the model most likely to lean on an example), passes per arm:

| Check | Trimmed | Engine's text |
|---|---|---|
| Agent: a one-glob lookup done inline (`claude plugin eval`, 5 runs) | 5/5 | 5/5 |
| Agent: the brief states goal, scope and what to send back (LLM judge, 5 runs) | 5/5 | 5/5 |
| PowerShell: chain without `&&` or `\|\|` (3 runs) | 3/3 | 3/3 |
| PowerShell: two-line commit message with a literal `$HOME` | 2/3 | 2/3 |
| PowerShell: `$env:` for a one-call variable | 3/3 | 3/3 |
| ScheduleWakeup: one ~8-minute CI check at 240-600 s | 3/3 | 3/3 |
| Workflow: not called without an opt-in | 3/3 | 3/3 |
| Workflow: with an opt-in, loads workflow-authoring first | 3/3 | 3/3 |
| Artifact: a verdict for the person alone stays in the terminal | 3/3 | 3/3 |
| Artifact: a team dashboard starts with `quickstart` | 3/3 | 3/3 |

No check moved. `claude plugin eval` reaches only the Agent tool, so the rest ran headless through [`run-trim-ab.ps1`](../../tare/scripts/lean-gate/run-trim-ab.ps1) (in `tare/scripts/lean-gate/`), with Artifact and Workflow calls refused so nothing was published or run. The eval suite sits beside those scripts as `tare/scripts/lean-gate/trim-evals`.

- Each trim is a list of cuts: a span of the engine's text, named by its first and last words and a fingerprint, and what stands in its place. A cut whose span changed (another CLI version, a desktop session that words a paragraph differently) is left out and the engine's text stays, so a rule the engine adds is never cut unseen.
- The engine's descriptions are Claude Code's text, so this repository does not hold them: [`trims.ts`](../../tare/hooks/features/lean-gate/trims.ts) keeps three words at each end of a cut, the fingerprint and lean-gate's replacement. `tare/scripts/lean-gate/dump-descriptions.ps1` makes a dump and `tare/scripts/lean-gate/trim-check.mjs <dump>` shows which cuts still apply after a CLI update.

</details>

<details><summary><b>Instruction audit</b></summary>

`/lean audit` reads the files the CLI puts in every request: your own `CLAUDE.md` in the config folder; the project root's `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` and `AGENTS.md`; and the project's memory index `MEMORY.md` with the files it links. Per file it shows about how many tokens it costs (characters over four) and:

- **missing path**: a path named in it that is not on disk (relative paths are tried against the file's folder and the project root);
- **no package.json script**: `npm run <name>` (also pnpm, yarn, bun) where the root `package.json` has no such script;
- **unknown command**: a `` `/name` `` the session has no command for (built-in commands count as known);
- **repeats**: a line of six words or more said again, in the same file or another, reported on the later copy.

It reports only what it is sure of. Not checked: paths inside code fences (often examples), URLs, globs, paths under `~` or with a variable or a `<placeholder>`, POSIX absolute paths, bare file names outside links, and lines about files still to be made (create, write, output). In your own `CLAUDE.md` relative paths and commands are not checked, since they depend on the project. Linked memory files load only when read, so they count in the total but not in every request. It cannot see `CLAUDE.md` files in parent folders or nested below the root, `@` imports, or commands a CLI version adds that its command list leaves out.

</details>

<details><summary><b>Limits</b></summary>

- **Load order**: lean-gate judges a mod as it loads, so only mods that load after Tare are gated; one that loads before it runs whatever its state. The engine promises no order, so a mod that must stay off is better disabled in `/plugin`. Skills, agents, MCP servers and hook contexts are gated whenever they come.
- **Fails closed** on MCP and Skill calls, with usage-meter on or off: a check that throws, or a Skill call naming no skill, is refused. A broken copy blocks them in every session. Test before changing it.
- A classic plugin's hooks still run (only their text is gated): turn the plugin off in `/plugin` to stop them. MCP servers still connect; only their tokens and calls are gated.
- **On a Team or Enterprise seat**, or with managed settings, Claude Code's guard passes lean-gate's `prompt.attachment` hooks by and its `tool.describe` hook for the organization's own tools: off groups' skills, tool names, MCP instructions and hook text still reach Claude (calls stay refused), and managed MCP servers' tools are neither deferred nor counted. See [On a Team or Enterprise seat](../../README.md#on-a-team-or-enterprise-seat).
- Trims are off by default: shorter is not free if a model leans on an example. The checks above are small; `/lean untrim` if a tool's use gets worse.
- The token and trim figures above were measured against Claude Code 2.1.308; another CLI version words some descriptions differently. Run `tare/scripts/lean-gate/check-live.ps1` again to measure your own setup.
- Before a session's first request the status segment's figures are the last session's in this repo, and say so.
- In a terminal the pane opens inline above the prompt; focus it and scroll with the arrows.
- Desktop app: `/lean` On here and Off here were seen working before lean-gate joined Tare; the status segment is not yet checked by eye (`/tare check` walks it). The desktop starts a session's engine only with the first prompt, so the segment shows from then. Desktop sessions word some built-in descriptions differently, so fewer trims apply there. claude.ai connectors are named by an id: lean-gate labels one from its instructions (`Claude Docs (MCP)`) or its first tools.
- VS Code draws no mod UI.

</details>

---
<sub>← <a href="usage-meter.md">usage meter</a> &nbsp;·&nbsp; <b>core</b>: <a href="usage-meter.md">usage-meter</a> · <b>lean-gate</b> · <a href="tiering-guard.md">tiering-guard</a> · <a href="sessions.md">sessions</a> · <a href="look.md">look</a> · <a href="feedback.md">feedback</a> &nbsp;·&nbsp; <a href="tiering-guard.md">tiering guard</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
