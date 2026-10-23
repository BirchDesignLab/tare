# Workflow improvements 10-22-26: what the Claude Code docs offer us

A scan of code.claude.com/docs/en (10-22-26; links are relative to that base), checked against our measured costs ([discovery-10-22-26.md](discovery-10-22-26.md) section 1) and the controller tool mix ([claude-code-integration-10-22-26.md](claude-code-integration-10-22-26.md) section 5). The mod and plugin material lives in the integration doc. Version gates are noted where the docs state one, and **verify** marks what is unconfirmed for an enterprise seat.

## A. Context and cache: main threads are 64% of spend

1. **Cap the context.** Use `/autocompact 200k` (saved per model, 2.1.288+), the `autoCompactWindow` setting or `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (100k to 1M; `k`/`M` suffixes 2.1.304+). The model default is about 967k. Compact at task boundaries with `/compact <focus>`, or put a `# Compact instructions` section in CLAUDE.md. `/clear` between waves costs nothing. [model-config.md, costs.md]
2. **Start fresh from a handoff, never resume a cold 290k session.** Use `/clear` or a new session plus `@handoff.md`. The resume dialog shows the estimated cost of a long idle resume; choose "Start a new conversation" there. [sessions.md]
3. **Cache TTL depends on how you are billed.** The main thread gets 1h only on a subscription within plan usage. API keys and usage credits get 5m, and subagents, workflows, compaction and forks always get 5m. Pin it with `promptCacheTtl: "1h"` or `CLAUDE_CODE_PROMPT_CACHE_TTL` (2.1.242+). **Verify** an enterprise seat with `claude -p "hello" --output-format json` and look for `usage.cache_creation.ephemeral_1h_input_tokens`. [prompt-caching.md]
4. **`idleCompaction`** compacts a long idle session shortly before its cache expires: about 54 minutes in for contexts over 200k (2.1.290+, tuned in 2.1.299). Compacting while the cache is warm is cheap. [prompt-caching.md]
5. **`/btw <question>`** asks a side question that never enters history and reuses the cache. It works while Claude is busy, and `f` forks it into a background subagent. Good for a manager's quick checks. [interactive-mode.md]
6. **Pick the model and effort at session start.** A model switch rebuilds the cache (`opusplan` switches on every plan-mode toggle). An effort change keeps the cache on the 5.5 models (**verify** on the enterprise path). Sonnet 5.5 is half of Opus 5.5 at every rate. [prompt-caching.md, costs.md]
7. **Delegate reading.** Lane controllers spent about 17% on `sed`, `grep` and `python` slices. Use Explore, which skips CLAUDE.md and git status (a user Explore agent can set `model: haiku`), or a Sonnet-low reader. The `typescript-lsp` plugin cuts grep and read cost for TypeScript; a C# equivalent is unknown. [sub-agents.md, plugins/code-intelligence.md]
8. **Filter verbose output.** A PreToolUse hook can return `updatedInput` that pipes test runs to their failure lines; the costs page has the recipe, adapt it to vitest, jest, `dotnet test` and `tsc`. Also `BASH_MAX_OUTPUT_LENGTH` (default 30000) and `CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS`. [costs.md, hooks-guide.md]
9. **Keep instructions lean.** CLAUDE.md under 200 lines, situational rules in skills, and an auto-memory `MEMORY.md` small (its first 200 lines or 25KB load every session). `@imports` do not reduce cost. `/doctor` proposes CLAUDE.md cuts, and `/doctor prompt-audit` (2.1.283+) finds conflicting instructions. [memory.md, best-practices.md]

## B. Workflows: 30% of spend, of which 35% is agents' cold first calls

10. **Shrink and share the agent prefix.** The first call of each agent writes about 51k tokens and reads about 10k.
    - Give each sdd role an agent type with a minimal `tools` list, and `omitClaudeMd: true` where CLAUDE.md is not needed (2.1.271+).
    - Keep model, effort, agent type, tools, schema and cwd identical across sibling agents. The fan-out then holds followers up to 5 seconds so they read the first agent's cache (`CLAUDE_CODE_WORKFLOW_PREFIX_STAGGER_MS`).
    - Trial `subagentPromptCacheTtl: "1h"` on an sdd-wave. Writes then cost 2x instead of 1.25x, but later agents can read the shared prefix; measure it with the `/usage` cache line. [workflows.md, prompt-caching.md]
11. **Haiku 5.5 for read-only extraction roles** (verifyHead, field pulls). It is 10x cheaper than Haiku 4.5 ($0.10/$0.50), and our transcripts show both resolving from the `haiku` alias. Pin it with `ANTHROPIC_DEFAULT_HAIKU_MODEL` if needed. Keep Sonnet as the minimum for any agent that can touch the repo.
12. **Run-level knobs:**
    - `CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL` (2.1.296).
    - `workflowSizeGuideline: small`.
    - `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` lowered to 2-4, to protect rate limits.
    - `autoContinueAtUsageLimit` pauses a run at the limit and resumes it after the reset (interactive only, not `-p` or background sessions; 2.1.271+).
    - `/workflows` shows tokens per agent.
    - Have the workflow `return` a compact summary so the controller's context stays small.
    - Update to 2.1.309 or later: 2.1.301 fixed workflow agents skipping steps while the run reported success, and 2.1.305 fixed reruns.
13. **Not under tight limits:** ultracode (`/effort ultracode`; turn off the keyword trigger in `/config`) and agent teams (about 7x tokens).

## C. Manager and lanes

14. **Agent view (research preview).**
    - `claude agents`, `claude --bg --name lane1 "<prompt>"`, `claude attach|logs|stop|respawn <name>`.
    - `claude agents --json --all` gives each session's state (working, blocked, done, failed) as JSON, which a status script reads at zero model tokens.
    - Dispatched sessions get their own worktree under `.claude/worktrees/`. Idle sessions are reaped after about an hour (pin with Ctrl+T).
    - **Verify** the org has not set `disableAgentView`. [agent-view.md]
15. **Cross-session messaging.**
    - `SendMessage` with `notify_when_idle` (2.1.236+) sends the manager one notice when a lane finishes, with no polling.
    - `crossSessionInbound: hold` on the manager stops each lane message from waking a full-context turn.
    - `/list-agents` (`/peers`) and `@session-name` mentions. Native Windows needs 2.1.234+. [cross-session-messaging.md]
16. **The manager's own spend** (measured): text replies 33%, `send_message` 8%, memory-file edits about 7%, `git fetch` 5%, usage and event reads 4%. Keep one state file updated at milestones, one status script for PR, CI and branch state, and move usage tracking to the meter mod.

## D. Verification and review

17. **`/goal <condition>`**, e.g. "tests green and gate passed, or stop after 20 turns". A small evaluator checks it after every turn, and it works with `-p`. Have Claude print the proof, since the evaluator only reads the transcript. `CLAUDE_CODE_GOAL_CHECKIN_MINUTES=0` stops idle check-ins that resend the context. [goal.md]
18. **`/code-review`** (alias `/review`) runs as a background subagent with `low`..`max` effort, a target (PR, branch, range), `--fix`, `--comment` and `--max-findings`. Pilot it at low effort as the ordinary-tier review stage against the sdd reviewer. `/code-review ultra` runs in Anthropic's cloud, is billed as usage credits and uploads the code, so check work policy before using it on sensitive code. [code-review-local.md, ultrareview.md]
19. **Plan mode** (Shift+Tab): its plan file is re-injected after compaction. A spec-then-fresh-session flow matches our plan and handoff split. [best-practices.md]

## E. Monorepo add-on, without committing config

20. **Start sessions from the add-on's package directory.** `claudeMdExcludes` (user settings or `.claude/settings.local.json`) skips other teams' CLAUDE.md, e.g. `["**/other-team/**"]`. Path-scoped rules are `.claude/rules/*.md` files with `paths:` frontmatter. `worktree.sparsePaths`, `symlinkDirectories` and `.worktreeinclude` exist for huge repos. [memory.md, large-codebases.md, worktrees.md]
21. **Places that need no commit:**
    - `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md`, `~/.claude/agents/`, `~/.claude/workflows/`, `~/.claude/skills/`.
    - `./CLAUDE.local.md` (gitignore it).
    - `.claude/settings.local.json` (Claude Code adds it to the global git excludes).
    - `--settings <file>` per session.
    - User-scope plugins.

## F. Permissions and the interactive loop

22. **Auto mode** is the default since 2.1.283, and its classifier calls count toward tokens on enterprise and API accounts (`CLAUDE_CODE_AUTO_MODE_MODEL` overrides the model, 2.1.302+). Keep `permissions.ask: ["Bash(git push *)", "Bash(gh pr create *)"]` so the remote stays developer-owned. `/fewer-permission-prompts` writes project settings, so move what it writes to `settings.local.json`. There is no sandbox on native Windows. [permission-modes.md, permissions.md]
23. **Turn savers:**
    - Queue prompts while Claude works (Ctrl+Enter sends now, 2.1.275+).
    - Ctrl+B backgrounds a running command or agent; `/tasks` lists them. Ctrl+S stashes a prompt. Alt+V pastes an image on Windows.
    - Output styles switch without losing the cache.
    - Turn prompt suggestions off when limits are tight; they cost cache reads. [interactive-mode.md]
24. **VS Code extension:** a `/btw` panel, a subagent map, per-change diff accept and reject, and Alt+K to insert `@file#lines`. Turning off "Attach Open File" saves context. [vs-code.md]

## G. Measure

25. **`/usage`.** On Team and Enterprise it attributes usage by skill, subagent, plugin and MCP server, has a `Prompt cache (main)` line (hit ratio, misses, last miss cause), offers recommendations with `f` to apply them (2.1.305+), and switches between 24h and 7d with `d` and `w`. Also `/context` (the floor breakdown), `/insights` (`~/.claude/usage-data/report.html`), `claude plugin details <p>` (always-on token cost) and `/skill-doctor`. Our scripts and the planned meter mod fill in the history and the cross-session view.
