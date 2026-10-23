# Claude Code integration 10-22-26: what can live inside the app

Research for building the discovery tools ([discovery-10-22-26.md](discovery-10-22-26.md)) into Claude Code itself. Sources: the live docs at code.claude.com/docs/en (fetched 10-22-26), and the mod API types of this desktop build (engine 2.1.308; the local CLI is 2.1.285). The mod API is early access and moves between releases, and its declaration file is the authority, so re-check names before building on another version.

Day-job facts (developer, 10-22-26): every model but Fable is available; TypeScript and React mostly, some C#; an add-on repo to a large monorepo product; monthly usage limits; config can be copied in but probably not committed; the Workflow tool is available.

## 1. Extension points

| Point | What it can do | Scope |
|---|---|---|
| **Mod** (a plugin with a function-hooks module) | Hooks every model request (`turn.step`, main and subagent, with model, effort and token usage; it can rewrite model or effort), turn ends, `session.measure` (context fill, rate-limit windows and session cost, pushed after each main turn), tool calls (block or rewrite), prompts, session start and end, settings-hook events (`classic.*`). Draws a **pane**, a **band above the prompt**, **status line entries**, toasts and native notifications. Registers **slash commands**, tools and agent types. Has `$.fs` (any absolute path, 4 MiB per operation), `$.store` (cross-session JSON, 4 MiB), `$.clock` timers and `$.process.run` | User scope: loads in every session on the machine (desktop Code tab, terminal, VS Code) |
| **Plugin** (classic) | skills, agents, hooks, MCP, output styles, **workflows** (namespaced `/plugin:name`), monitors, themes, `bin/`, settings (`agent` and `subagentStatusLine` only; it cannot ship `statusLine`) | `claude plugin install --scope user` writes only `~/.claude/settings.json`, so nothing lands in a repo |
| **Personal folders** | `~/.claude/workflows/` (saved workflows for every repo; a project workflow of the same name wins), `~/.claude/skills/`, `~/.claude/agents/`, `~/.claude/settings.json` (`statusLine`, `env`, hooks) | User |
| **Status line command** | stdin carries `context_window.*` (with `current_usage` cache counts), `cost.*` (list price unless the org sets `modelPricing`; lines added and removed), `rate_limits.five_hour/seven_day` (Pro/Max), `rate_limits.spend_limit.{used_usd,limit_usd,period}` (2.1.284+), `prompt_cache.{warm,ttl,expires_at,hit_ratio,misses,expected_rebuilds,last_miss_cause}` (2.1.251+) | One command per user, now the caveman line |
| **Built-ins** | `/usage` (aliases `/cost`, `/stats`): on Team/Enterprise, attribution by skill, subagent, plugin and MCP server, 24h/7d views, recommendations (local data only). `/context`. `/insights` writes `~/.claude/usage-data/report.html`. `claude plugin details <p>` shows a plugin's always-on token cost. `/skill-doctor` | Built in |
| **OpenTelemetry** | `claude_code.cost.usage` and `token.usage` metrics with `query_source` (main, subagent, auxiliary), agent, skill, plugin and MCP names; `api_request` events with tokens and `cost_usd`; commits, PRs, lines of code. Exporters: console, prometheus (`localhost:9464`), otlp; no file exporter. Admins can force it through managed settings, and a repo cannot enable it | Usually the org's |
| **Admin analytics** | claude.ai/analytics/claude-code (admins and owners), a per-user spend report, the Enterprise Analytics API (admin key) | Your manager may already see your totals; there is no self-serve view beyond `/usage` |

Transcripts (`~/.claude/projects/**.jsonl`) are internal: "The entry format is internal to Claude Code and changes between versions." `scripts/analysis/session-costs.mjs` is fine for a one-time backfill. A mod's own ledger is the durable record.

## 2. What an enterprise policy can switch off

Managed-only keys: `strictKnownMarketplaces`, `blockedMarketplaces`, `strictPluginOnlyCustomization` (locks agents, hooks, MCP and skills to plugin and managed sources), `allowManagedHooksOnly`, `allowManagedMcpServersOnly`, `availableModels`, `maxEffortLevel`, `modelPricing`. Also `disableAllHooks` (it also turns off a custom status line), `disableWorkflows`, and mods turned off by "an organization's policy" or judged out by a managed `plugin.register` hook. Check these at work before relying on any of it. The fallback ladder:

1. A mod plugin.
2. A classic plugin, without the mod parts.
3. Personal folders plus a `statusLine` script.
4. The Node scripts by hand.

## 3. Cost settings worth knowing

- `autoCompactWindow` (100k to 1M), `/autocompact`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW`: a hard cap on context. A cap of about 200-250k enforces the cheap-context rule automatically, at a summary's cost and some recall.
- `idleCompaction` (2.1.290+): compaction while idle.
- `promptCacheTtl`, `subagentPromptCacheTtl` (`5m` or `1h`). The main thread gets 1h only on a subscription within plan usage, otherwise 5m. Subagents default to 5m.
- `ENABLE_TOOL_SEARCH` (deferred tool schemas, on by default); `/mcp` to disable servers per project; CLAUDE.md under 200 lines; skill descriptions are paid on every turn.
- `CLAUDE_CODE_SUBAGENT_MODEL` (a default for untiered subagents) and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`; `CLAUDE_CODE_EFFORT_LEVEL`; per-invocation subagent `effort` (2.1.292+).
- `workflowSizeGuideline`, `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS`; a large-workflow warning above 25 agents or 1.5M projected tokens.
- A mid-session change of model, effort, fast mode or the MCP tool set breaks the prompt cache.

## 4. Build: `usage-meter` mod

Goal: hard numbers for management, plus the few things worth knowing at a glance, at zero model tokens (hooks and local files only; nothing is sent anywhere).

**Capture**
- `turn.step`: every request's model, effort, main or subagent (`agentId`), token counts and context size. Priced with the session-costs table, which `userConfig` can override; the engine's `cost.usd` (org `modelPricing` when set) is kept beside it.
- `session.measure`: context fill, rate-limit windows, session cost.
- `session.start` and `session.end`: cwd, repo and branch, duration.
- Ledger: `~/.claude/usage-meter/<YYYY-MM>/<session-id>.json`, one file per session so concurrent sessions never collide: per-model, per-day and per-agent totals plus a compact list of calls. `$.store` holds settings and the month rollup.
- `/meter backfill` imports the existing transcripts once.

**At a glance**
- **Status line entry**: `182k ctx · $0.07/call · session $4.10 · Oct $312 of $500 · 5h 41%`. Fields show only when known.
- **Band**, only when something needs action:
  - context past the handover line (default 150k on main threads)
  - cache about to expire on a big idle context, with the estimated rebuild cost
  - a 5h or 7d window or a spend limit above 80%
  - the month's pace above budget
  - Fable, xhigh or max in use
- Toasts once per crossing.

**Pane `/meter`**
- This session: calls, cost split main/subagent/workflow, cost per call over time, average context, cache hits.
- **Live sessions on this machine**, read from the ledgers: context, cost, idle time and cache expiry per session. This is the manager's view of all lanes, and it costs no model tokens: a manager model calling `get_usage` pays a full context read per call.
- Month: by day, model and repo, with a budget burn-down and a projection.

**Report `/meter-report [YYYY-MM]`**: writes Markdown and CSV to a folder outside every repo.
- Spend (list-price equivalent) and tokens by model, day, repo and session; calls; average context; cache hit ratio; subagent and workflow share.
- Output: commits and lines from `git log` in the repos touched, and PRs via `gh` where available.
- Efficiency: cost per commit and per PR, month over month.
- The numbers your admin's dashboard also has, so they can be checked against it.

**Settings (`userConfig`)**: monthly budget (the enterprise limit may not be reported locally), handover line, alert thresholds, price table, report folder.

**Verify in the prototype**
- Whether Workflow agents' requests pass through `turn.step`, which is needed for workflow attribution.
- How a `$.ui.status` entry sits beside the caveman `statusLine`.
- Whether an Enterprise seat reports `rate_limits` or `spend_limit`; the docs list Pro and Max only.
- The work machine's Claude Code version and policy.

## 5. Measured: what controller calls are spent on

`node scripts/analysis/tool-mix.mjs --match queryModule --title "<regex>" --shell` prices each main-thread API call once and splits it across the tools it called. Each small tool call re-reads the whole context.

| Sessions | Where the main-thread spend went |
|---|---|
| Managers (22 sessions, 6,538 calls, $585) | Text-only replies 33%. Memory-file edits via Bash about 7% (around 500 calls). `send_message` 8%. `git fetch` 5%. `cd <checker or board dir>; ...` commands about 9%. `get_usage`, `list_events` and `list_sessions` about 4% together. `gh pr` and `gh run` 2% |
| Lanes (47 sessions, 9,444 calls, $736) | Text-only 10%. `sed -n` slices 6% (723 calls). `python -` heredocs 6%. `grep -n` 5%. `git fetch` 4%. `export PATH=...` prefixes 2% (218 calls). Read 3%. Write 3%. `Workflow` launches 2% |

What it implies:

- A controller that reads in small slices (sed, grep, Read, about 1,600 calls in lanes) pays a full context read per slice. Send reading to a cheap subagent that returns a summary, or read once in bigger pieces.
- A manager's state kept by many small memory edits costs a call each. Keep one state file and update it at milestones only.
- Polling (`git fetch`, PR and CI checks, usage reads) is cheaper as one status script that prints every lane's state in one call, and cheapest in a mod, which costs no model tokens.
- Set PATH and environment once (settings `env`, a shell profile) rather than prefixing commands.

## 6. Later phases

1. **`tiering-guard` mod**: a `tool.call` hook on Agent that refuses a dispatch with no explicit model, blocks Fable, and asks before xhigh or max. The tiered agent types ship in the plugin's `agents/`, so no repo needs `.claude/agents`.
2. **`sdd-kit` plugin**: `workflows/sdd-task.js`, `sdd-wave.js` and `branch-review.js` with the profile presets, plus a controller-card skill. Fallback: `~/.claude/workflows/`. Per-repo profiles live outside the repo (`~/.claude/sdd/profiles/<repo>.json`) and pass in as args. To settle in the build: an absolute `scriptPath` into the plugin folder for nesting (the docs do not state the `scriptPath` rules).
3. **`lean-sessions` skills**: manager, lane and planner briefs, handoff and STATUS templates, the message format.
4. **Packaging**: one marketplace repo (this folder: `claude plugin marketplace add C:\git\genericBuildTools`, read in place, `/reload-plugins` after edits), then a private GitHub copy for the work machine at user scope.
