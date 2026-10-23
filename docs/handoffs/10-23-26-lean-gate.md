# Handoff 10-23-26 (2): mods installed from the repo, lean-gate v0.1 built

## State

- Branch `master` at `0d2dfed`, no remote. This session's commits: `f9ff7d6` (usage-meter into `mods/`, the marketplace file, the previous handoff), `73478d8` (prompt-probe, `scripts/typecheck-mod.ps1`), `bf458de` (lean-gate), `0d2dfed` (usage-meter shows last-known rate limits at session open).
- Marketplace `generic-build-tools` is the folder `C:\git\genericBuildTools`, declared in user settings. **usage-meter and lean-gate are installed at user scope** (lean-gate at 01:10, with the user's go-ahead) and read from `mods/<name>/` itself (`claude plugin list` says `Read from:`). An edit reaches a running session through `/reload-plugins`; idle sessions took the install within seconds, a busy one at its turn's end.
- `/lean list` checked in a real (headless) session: 13 groups off before any request (3 claude.ai connectors, 8 plugins, claude.ai and own skills). lean-gate's store: `~/.claude/plugins/store/lean-gate_generic-build-tools-*.json` (an inline `--plugin-dir` load gets a store of its own).
- Computer use cannot look at the Claude app itself (refused by design): the desktop band and status entries need the user's eyes.
- The old dev-mods copy of usage-meter (session 69ff8ff1) went to the Recycle Bin, not deleted.
- Checks: usage-meter 13 tests pass, lean-gate 10, both validate; type-check all three mods with `scripts/typecheck-mod.ps1 <folder>`.

## Verified live (10-23-26)

1. **A new session writes its ledger**: headless 2.1.308 run `a14e3be6`, 1 call, engine figures in.
2. **Idle desktop sessions load a user-scope install within seconds**: three zero-call ledgers appeared at the moment of `claude plugin install`. A session in the middle of a turn did not, until its turn ended.
3. **PATH `claude` is 2.1.285 and does not load hooks modules**: its session ran and wrote no ledger. The desktop's CLI (2.1.308) does. A terminal needs `claude update` (to 2.1.308 or later) or the desktop's `claude.exe`.
4. **An installed folder-marketplace mod gets no `.claude-plugin/types/`**: hence `scripts/typecheck-mod.ps1`, which falls back to the `claude-code.d.ts` the plugin-authoring skill writes.
5. **lean-gate in a real session** (`run-prompt-probe.ps1 -PluginDir mods\lean-gate`): first request 52,890 to 41,415 input tokens. Skill listing 29.9k to 7.8k characters, deferred-tool names 5.4k to 1.8k, MCP instructions 2.8k to none, agent listing 3.9k to 2.7k; the four plugin agents not offered; Claude Docs' three front tools moved behind ToolSearch.
6. **Status entry beside the caveman line: still not checked** (next step 2). A terminal check waits on the folder-trust prompt of an interactive 2.1.308 session in this repo.

## Measured with prompt-probe (headless, this repo, Haiku 5.5, no gate)

- First request 52.9k input tokens. Largest parts: `skill_listing` attachment 29.9k characters, the built-in Artifact tool's description 21.6k (in front, not deferred), PowerShell 8.6k, the caveman and superpowers SessionStart hook contexts 6.9k together, `deferred_tools_delta` 5.4k, `agent_listing_delta` 3.9k, `mcp_instructions_delta` 2.8k, the `memory` system section 2.1k.
- Skills by command source: builtin 60, user 36 (the Cloudflare set in `~/.claude/skills` and the claude.ai `anthropic-skills`), plugin: superpowers 15 (loaded though `enabledPlugins` says false), caveman 12, engineering 10, product-management 9, design 7, pdf-viewer 5.
- Providers: a claude.ai connector is `mcp:claude.ai <Name>` (tier user), its tools `mcp__claude_ai_<Name>__*` in the CLI; the desktop names connectors by UUID. A synced plugin's MCP is `pdf-viewer@synced`.

## lean-gate v0.1 (decided with the user: extensions only, global plus per-repo on-list, mid-session allowed, separate mod)

- Groups: `plugin:<name>` (its skills, agents, MCP), `mcp:<server as tool names spell it>`, `skills:user`, `skills:claude.ai`, `agents:user`, `agents:project`, `mod:<name>`; items `skill:<name>`, `agent:<name>`. Never gated: tiers other than `user`, built-in skills and agents, and the desktop's servers by name (`ccd_*`, Claude_Browser, claude-in-chrome, computer-use, terminal, visualize, scheduled-tasks, mcp-registry, plugin-authoring).
- Hooks: `tool.describe` (defers an off server's front tools, learns providers), `tool.call` on `mcp__*` and on Skill (refuses, failing closed), `agent.offer`, `plugin.register`, `prompt.attachment` rewriting `skill_listing`, `deferred_tools_delta` and `mcp_instructions_delta`, `prompt.submit` (announces groups turned on or off), `/lean`, the band (`AbovePrompt`, until the first prompt) and the pane.
- Turning on mid-session rewrites nothing cached: the model is told beside the next prompt and loads tools through ToolSearch. So there is no rebuild cost to show, unlike what was planned.
- Store: `on` (`{ global, repos }`, default on: usage-meter), `last:<repo root>` (figures for the band before the first request).

## Learned about the mod API (engine 2.1.308)

- `tool.describe` cannot remove a tool, only rewrite its description or move it behind ToolSearch. `tool.call` carries no provider: keep a map from `tool.describe`.
- `agent.offer` answering `{ isOffered: false }` drops a type from the listing and refuses its dispatch.
- `prompt.attachment` rewrites the engine's listings; an answer holds per attachment for the process. Type names seen: `skill_listing`, `deferred_tools_delta`, `mcp_instructions_delta`, `agent_listing_delta`, `hook_success`, `hook_additional_context`, `environment`, `instructions`, `session_context`, `output_style_instructions`, `remote_session_change`.
- `prompt.submit` `context` is the cache-safe way to tell the model something mid-session.
- `$.command.list()` gives every skill with its `source` and `plugin`.
- `plugin.register` judges only modules registered after the judge; an inline `--plugin-dir` mod registered before the installed ones.
- `AbovePrompt` is one instance: draw your row and embed `await next(e)` so a mod beneath still shows.
- The test kit raises events as `$.<noun>.<verb>(input)` with the full input: `command.run` needs `origin` and `presentation`, `prompt.submit` needs `origin` and `wait`.
- In PowerShell, `git commit -F -` does not take a here-string argument; use `git commit -m @'...'@`.

## Next steps

1. **Desktop check (user's eyes)**: in a fresh desktop session, before the first prompt, the lean-gate band (`lean-gate: N extensions off ...`, Manage, Hide) and the status entries (usage-meter's line, `lean: N off · ~X tok`) beside the caveman line; then `/lean` (pane and `list`, which shows the desktop's providers), an off connector's call refused, the desktop's own servers and the task list untouched.
2. **Terminal check**: the folder-trust prompt of an interactive 2.1.308 session here must be answered once by the user; then a session started with no prompt shows the band, and `read_terminal` reads it. The PATH install (2.1.285) needs `claude update` before it loads either mod.
3. At work: copy the mods folder in (config can be copied, not committed), add it as a folder marketplace, check the policy keys (`strictKnownMarketplaces`, `allowManagedHooksOnly`, mods allowed at all), confirm `rateLimitKinds`, set `monthlyBudgetUsd`, decide lean-gate's on-list there.
4. lean-gate v0.2 ideas: optionally defer heavy built-ins (Artifact's 21.6k characters), a per-repo off-list, gating a classic plugin's hook context, keeping held texts across `/reload-plugins`.
5. usage-meter v0.2: `/meter backfill`, PR counts via `gh`, an engine-versus-estimate line, the subagent cache TTL; skip writing a ledger for a session with no calls.
6. Then the 10-22 list: `tiering-guard`, the generic SDD kit, the `lean-sessions` skills.

## Resume prompt

```
Continue genericBuildTools from docs/handoffs/10-23-26-lean-gate.md. Read that file first. Do next steps 1 and 2.
```
