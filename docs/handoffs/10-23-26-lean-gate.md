# Handoff 10-23-26 (2): mods installed from the repo, lean-gate v0.1 built

## State

- Branch `master`, no remote. This session's commits: `f9ff7d6` (usage-meter into `mods/`, the marketplace file, the previous handoff), `73478d8` (prompt-probe, `scripts/typecheck-mod.ps1`), `bf458de` (lean-gate), `0d2dfed` (usage-meter shows last-known rate limits at session open), `450c1be` (command output without a doubled prefix), `d25bbfd` (this handoff), then the commit with lean-gate's late-join mode, the instructions parse, id labels, the status text and `scripts/probes/transcript-attachments.mjs`.
- Marketplace `generic-build-tools` is the folder `C:\git\genericBuildTools`, declared in user settings. **usage-meter and lean-gate are installed at user scope** (lean-gate at 01:10, with the user's go-ahead) and read from `mods/<name>/` itself (`claude plugin list` says `Read from:`). An edit reaches a running session through `/reload-plugins`; idle sessions took the install within seconds, a busy one at its turn's end.
- `/lean list` checked in a real (headless) session: 13 groups off before any request (3 claude.ai connectors, 8 plugins, claude.ai and own skills). lean-gate's store: `~/.claude/plugins/store/lean-gate_generic-build-tools-*.json` (an inline `--plugin-dir` load gets a store of its own).
- Computer use cannot look at the Claude app itself (refused by design): the desktop band and status entries need the user's eyes.
- The old dev-mods copy of usage-meter (session 69ff8ff1) went to the Recycle Bin, not deleted.
- Checks: usage-meter 13 tests pass, lean-gate 14, both validate; type-check all three mods with `scripts/typecheck-mod.ps1 <folder>`.
- The user trusted this repo for terminal sessions (01:5x; a mouse click does nothing in that menu: Down, then Enter). Trust is the user's to give; never write it to `~/.claude.json` for them. Tab `lean-gate check` still holds an idle Haiku session; the user typed in it, so only the user closes it.

## Verified live (10-23-26)

1. **A new session writes its ledger**: headless 2.1.308 run `a14e3be6`, 1 call, engine figures in.
2. **Idle desktop sessions load a user-scope install within seconds**: three zero-call ledgers appeared at the moment of `claude plugin install`. A session in the middle of a turn did not, until its turn ended.
3. **PATH `claude` is 2.1.285 and does not load hooks modules**: its session ran and wrote no ledger. The desktop's CLI (2.1.308) does. A terminal needs `claude update` (to 2.1.308 or later) or the desktop's `claude.exe`.
4. **An installed folder-marketplace mod gets no `.claude-plugin/types/`**: hence `scripts/typecheck-mod.ps1`, which falls back to the `claude-code.d.ts` the plugin-authoring skill writes.
5. **lean-gate in a real session** (`run-prompt-probe.ps1 -PluginDir mods\lean-gate`): first request 52,890 to 41,415 input tokens. Skill listing 29.9k to 7.8k characters, deferred-tool names 5.4k to 1.8k, MCP instructions 2.8k to none, agent listing 3.9k to 2.7k; the four plugin agents not offered; Claude Docs' three front tools moved behind ToolSearch.
6. **Terminal, checked in `C:\git\queryModule`** (a folder the user trusted before; this repo's trust prompt is unanswered): an interactive 2.1.308 session shows, before any prompt, `lean-gate: 11 extensions off. Manage Hide` with the engine's `[-]` above the prompt, and below it `⚠ lean-gate: 11 off`, `⚠ usage-meter: session $0.00 · Oct $10.2 · 5h 33% · 7d 7%` (the last-known limits at open), then the caveman `[CAVEMAN]` line. The engine puts `⚠ <plugin>:` in front of each mod's status entry. In this repo, once trusted: `lean-gate: 11 extensions off, about 6.0k tokens a call kept out (last session).` and `⚠ lean-gate: 11 off · ~6.0k tok kept out`, the figure from the desktop session's snapshot.
8. **The desktop app starts a session's Claude Code process only with its first message** (`%LOCALAPPDATA%\Claude\Logs\main.log`: `LocalSessions.start` and `session spawn ... 7 plugin(s) go to Claude Code over stdin` at 00:21:09, the second the first prompt went; a draft session before that has only a short `temporary query` process for the composer and an MCP prewarm). So nothing a mod draws can show in the desktop before the first prompt: the user saw nothing there, and the band, which hid at the first prompt, could never show. Since `turnsSeen` it stays until the second prompt. **Checked 10-23-26 in a desktop session (user's eyes, during its first turn): the desktop draws lean-gate's band above the prompt box, both status entries below it, and lists `/lean` and `/meter` in its `/` menu.** `/lean` and `/meter` open their panes there too (`$.ui.open` works). The band hides after the second prompt, as designed.
7. **Desktop, this session**: lean-gate took effect at this turn's start (the caveman agents left the agent listing at 01:19:51; the Claude Docs connector's front tools moved behind ToolSearch). Its first figures went to the store (`last:C:/git/genericBuildTools`): claude.ai skills 11.3k characters, own skills 4.0k, product-management 2.3k, Claude Docs 2.3k, caveman 2.0k, superpowers 1.9k. The band and pane themselves have not been seen in the desktop yet.

## Measured with prompt-probe (headless, this repo, Haiku 5.5, no gate)

- First request 52.9k input tokens. Largest parts: `skill_listing` attachment 29.9k characters, the built-in Artifact tool's description 21.6k (in front, not deferred), PowerShell 8.6k, the caveman and superpowers SessionStart hook contexts 6.9k together, `deferred_tools_delta` 5.4k, `agent_listing_delta` 3.9k, `mcp_instructions_delta` 2.8k, the `memory` system section 2.1k.
- Skills by command source: builtin 60, user 36 (the Cloudflare set in `~/.claude/skills` and the claude.ai `anthropic-skills`), plugin: superpowers 15 (loaded though `enabledPlugins` says false), caveman 12, engineering 10, product-management 9, design 7, pdf-viewer 5.
- Providers: a claude.ai connector is `mcp:claude.ai <Name>` (tier user), its tools `mcp__claude_ai_<Name>__*` in the CLI; the desktop names connectors by UUID. A synced plugin's MCP is `pdf-viewer@synced`.

## Prompt-cache misses in this session (usage-meter's `.calls.json` rows and the transcript)

- **01:12:47, 394k tokens rewritten ($1.99 against about $0.12 a call)**: the request right after a ToolSearch load of 30 computer-use tool schemas (`api-request-shape` row). The cache held only the first 56k tokens, so a ToolSearch load late in a long session rewrites everything after the tool list. Not lean-gate: it was not loaded here yet. This is the engine's cost of any mid-session ToolSearch load, and the case for loading tools early (an idea for `lean-sessions` and a usage-meter alert).
- **01:20:07, a full miss (311k written, $1.58)**: the first request after lean-gate v0.1 joined this running session. It deferred Claude Docs' three front tools (the tool list changed: `api-request-shape`), and the engine dropped old thinking at the same moment (`thinking_drop`, context 455k to 311k). v0.1.1's late-join mode avoids this case.
- `scripts/probes/transcript-attachments.mjs <transcript> [type ...] [--rows --from=.. --to=..]` reads such moments back: the transcript keeps the engine's own attachments (structured: `addedNames`, `addedBlocks`, `needsAuthMcpServers`, ...), not a plugin's rewrite.

## lean-gate v0.1 (decided with the user: extensions only, global plus per-repo on-list, mid-session allowed, separate mod)

- Groups: `plugin:<name>` (its skills, agents, MCP), `mcp:<server as tool names spell it>`, `skills:user`, `skills:claude.ai`, `agents:user`, `agents:project`, `mod:<name>`; items `skill:<name>`, `agent:<name>`. Never gated: tiers other than `user`, built-in skills and agents, and the desktop's servers by name (`ccd_*`, Claude_Browser, claude-in-chrome, computer-use, terminal, visualize, scheduled-tasks, mcp-registry, plugin-authoring).
- Hooks: `tool.describe` (defers an off server's front tools, learns providers), `tool.call` on `mcp__*` and on Skill (refuses, failing closed), `agent.offer`, `plugin.register`, `prompt.attachment` rewriting `skill_listing`, `deferred_tools_delta` and `mcp_instructions_delta`, `prompt.submit` (announces groups turned on or off), `/lean`, the band (`AbovePrompt`, until the first prompt) and the pane.
- Turning on mid-session rewrites nothing cached: the model is told beside the next prompt and loads tools through ToolSearch. So there is no rebuild cost to show, unlike what was planned.
- Store: `on` (`{ global, repos }`, default on: usage-meter), `last:<repo root>` (figures for the band before the first request), `modes` (per session id: joined late or not, told or not; newest 200).
- Since the live checks: **late-join mode**: where lean-gate loads after a session's first prompt (`$.session.turns() > 0`, with no earlier view in the session's state), it refuses what is off but rewrites no listing and defers no tool, and tells the model once beside the next prompt; a `/clear` starts trimming again. A `## ` heading inside a server's instructions stays with that server (known servers come from tool names). The desktop's id-named connectors are labelled from their instructions or first tools. The status entry has no prefix of its own and no `~0 tok`.

## Learned about the mod API (engine 2.1.308)

- `tool.describe` cannot remove a tool, only rewrite its description or move it behind ToolSearch. `tool.call` carries no provider: keep a map from `tool.describe`.
- `agent.offer` answering `{ isOffered: false }` drops a type from the listing and refuses its dispatch.
- `prompt.attachment` rewrites the engine's listings; an answer holds per attachment for the process. Type names seen: `skill_listing`, `deferred_tools_delta`, `mcp_instructions_delta`, `agent_listing_delta`, `hook_success`, `hook_additional_context`, `environment`, `instructions`, `session_context`, `output_style_instructions`, `remote_session_change`.
- `prompt.submit` `context` is the cache-safe way to tell the model something mid-session.
- When a plugin joins a running session, the engine asks `prompt.attachment` and `tool.describe` again for what the conversation already holds: whatever the plugin answers differently changes the prompt from that point (a full miss when the tool list changes).
- `$.session.turns()` counts the prompts the user has sent this session; `$.state` survives a reload, so a value in it tells a reload from a first load.
- The desktop's `mcp_instructions_delta` names claude.ai connectors by id (`## 1a59c906-...`), and one server's instructions can hold `## ` headings of their own (Cloudflare's `## Your Cloudflare accounts`).
- A test registers each `$` call's hook once (`on("session.turns") registered twice` fails the load); vary an answer through a closure.
- `$.command.list()` gives every skill with its `source` and `plugin`.
- `plugin.register` judges only modules registered after the judge; an inline `--plugin-dir` mod registered before the installed ones.
- `AbovePrompt` is one instance: draw your row and embed `await next(e)` so a mod beneath still shows.
- The test kit raises events as `$.<noun>.<verb>(input)` with the full input: `command.run` needs `origin` and `presentation`, `prompt.submit` needs `origin` and `wait`.
- In Windows PowerShell 5.1, `git commit -F -` does not take a here-string, and `-m @'...'@` breaks on a message holding double quotes (5.1 splits native arguments there): write the message to a file and use `git commit -F <file>`.

## Next steps

1. **Done 10-23-26: both mods show in the desktop app** (see item 8; no code change needed). Was: make both mods visible in the desktop app (the user mostly works there). First ask the user what the desktop shows during and after the first turn of the session: lean-gate's band above the prompt box (`lean-gate: N extensions off ...`, Manage, Hide), the status entries (`lean-gate: N off`, usage-meter's line), anything else. Then find what the desktop draws: `AbovePrompt`, `$.ui.status`, `$.ui.toast`, `$.ui.notify` (native), a pane from `/lean` or `/meter` (`$.ui.open`), whether mod slash commands appear in the desktop's `/` menu; grep the types for the `desktop` element table and `session.attach`. Use the channels that work for usage-meter's numbers and lean-gate's summary, and test them in a fresh desktop session.
2. **Done 10-23-26: PATH `claude` updated to 2.1.308** (the user ran `claude update`), so a plain `claude` in a terminal loads the mods.
3. The user's plan after that: an idea session, a build for it, then heavy polish for the wow factor.
3. At work: copy the mods folder in (config can be copied, not committed), add it as a folder marketplace, check the policy keys (`strictKnownMarketplaces`, `allowManagedHooksOnly`, mods allowed at all), confirm `rateLimitKinds`, set `monthlyBudgetUsd`, decide lean-gate's on-list there.
4. lean-gate v0.2 ideas: optionally defer heavy built-ins (Artifact's 21.6k characters), a per-repo off-list, gating a classic plugin's hook context, keeping held texts across `/reload-plugins`.
5. usage-meter v0.2: `/meter backfill`, PR counts via `gh`, an engine-versus-estimate line, the subagent cache TTL; skip writing a ledger for a session with no calls.
6. Then the 10-22 list: `tiering-guard`, the generic SDD kit, the `lean-sessions` skills.

## Resume prompt

Next: the idea session (step 3). Recommended: Opus 5.5, effort high (research plus judgment; no build yet).

```
Continue genericBuildTools from docs/handoffs/10-23-26-lean-gate.md (read it first, plus docs/discovery-10-22-26.md, docs/workflow-improvements-10-22-26.md and docs/claude-code-integration-10-22-26.md). Both mods (usage-meter, lean-gate) now work in the terminal and the desktop app. This is the idea session; no building yet.

Goal: ideas for what to build next as Claude Code mods, CLI and desktop both in scope, judged on functionality and efficiency (fewer tokens, fewer wasted calls, less waiting, less friction for me).

1. Research what is out there: community Claude Code plugins, hooks, status lines and usage tools (ccusage and similar), token-saving and context tools, and what other coding agents (Cursor, Codex CLI, Aider, Cline and others) do well that Claude Code lacks. Note what each does and where it falls short.
2. Read our own leftovers: lean-gate v0.2 and usage-meter v0.2 ideas, the prompt-cache findings (mid-session ToolSearch rewrites), tiering-guard, the SDD kit, lean-sessions.
3. Give me three kinds of idea: iterate (make an existing tool or ours better), innovate (take an outside idea further using the mod API: tool.describe, tool.call, prompt.attachment, prompt.submit, agent.offer, panes, bands, status), and new (something nobody has).
4. For each idea: what it does, who it helps, the efficiency or functionality gain with a rough figure where you can, how hard it is with our API, and any risk. Rank them, then ask me to pick before anything gets built.

Write the result to docs/ideas-<date>.md and commit it. Don't push.
```
