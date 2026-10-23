# Handoff 10-23-26: lean-gate extras (phase 3, idea 10)

## State

- Branch `master`, no remote, not pushed. One commit: `mods/lean-gate/` and this handoff.
- lean-gate **1.2.0**, read from `mods/lean-gate/` (installed at user scope). New sessions load it; running sessions keep 1.1.0 until `/reload-plugins` (green). A headless `/lean list` on the installed copy shows the new help line.
- Checks: `claude plugin test mods\lean-gate` 36 pass (11 new); `claude plugin validate` passes; `scripts\typecheck-mod.ps1 mods\lean-gate` clean. Built in a scratch copy, tested, then copied in.
- Your on-list is unchanged: trims are off until you turn them on. All live measuring used inline copies with their own store.

## What 1.2.0 adds

1. **Description trims, opt in** (`hooks/trims.ts`). Artifact, PowerShell, Agent, Workflow, ScheduleWakeup each get a shorter text that keeps every rule (the PowerShell 5.1 pitfalls and timeouts, git rules, Agent's when-to-spawn and brief rules, Workflow's opt-in, Artifact's publish and update rules) and drops examples and repetition. `/lean trim [all]` turns on every trim (row `trim:builtins`), `/lean trim <tool> [all]` one, `/lean untrim ...` off; pane buttons Trim / Full. From the next session only; a reload answers as the session began (`Answer` now carries `description`).
   - Each trim is a list of cuts: start words, end words, the span's fingerprint, and the replacement. A cut whose span changed is skipped (debug log line), so a CLI update or a desktop session that words a paragraph differently never loses a rule unseen. `scripts/dump-descriptions.ps1` dumps the engine's texts (through `scripts/describe-dump/`, a tiny mod); `node mods/lean-gate/scripts/trim-check.mjs <dump>` shows which cuts still apply (`--fill` writes fingerprints for new cuts). `tests/fixtures/descriptions.ts` holds the 2.1.308 texts; tests check every cut applies and a list of must-keep phrases per tool.
2. **The late-load tip.** When the main thread loads tools through ToolSearch at 30k+ tokens of context, a toast once per tool per session: what was rewritten and `/lean front <tool> here`. The repo's store keeps late loads 14 days (`late:<repo>`); the band of the next sessions names them until each is in front.
3. **`/lean front` for any tool.** An MCP tool (`tool:mcp__...`, off by default, its server must be on) or a built-in the engine defers itself (Monitor) goes in front from a session's start. `withKey` now keeps an explicit front word for a default-on built-in key (`hasOnWord`).

## Measured

- Tokens (`scripts/check-trims.ps1`, headless first request, Haiku 5.5): **39,337 untrimmed, 36,878 trimmed (-2,459, -6.2%)**, identical across two runs each. Characters: Artifact 21,387 to 18,718, PowerShell 8,620 to 6,447, Workflow 3,411 to 2,444, Agent 3,227 to 2,497, ScheduleWakeup 3,148 to 2,465.
- Quality, trimmed vs engine text, Haiku 5.5: no check moved, so every trim stays (table in the README). Agent through `claude plugin eval` (`mods/lean-gate/trim-evals/`, arm = every trim on, vs the no-plugin baseline): lookup without a subagent 5/5 vs 5/5, brief quality 5/5 vs 5/5. The rest through `scripts/run-trim-ab.ps1` (headless, 3 runs per arm): PowerShell chain, here-string commit (2/3 vs 2/3), `$env:`; ScheduleWakeup CI delay and fields; Workflow no-opt-in and ultracode script shape; Artifact verdict-in-terminal and dashboard quickstart. All equal.

## Learned (CLI 2.1.308)

- `claude plugin eval` children get a fixed tool set (Task/Agent, Glob, Grep, Read, Skill, TaskStop, ToolSearch) whatever `allowed_tools` says; the Agent tool is listed as `Task` but its calls are named `Agent` (graders need `tool: Agent`). Granting a shell (`--allow-tools PowerShell`) fails every case here: "a PATH directory could not be examined for keychain credential helpers (EPERM)". An `llm` grader sees only the last message unless `focus: trace`; `target` is refused. `--case` takes one glob (a second flag replaces the first). Each run gets a fresh store.
- A mod's `--plugin-dir` copy is refused by an installed lean-gate whose store has mods off: disable the installed gate (`--settings` with `enabledPlugins` false), as the scripts do, or turn the mod on in the inline copy's store (`/lean on mod:prompt-probe all`).
- `tool.describe` answers are cached per session; a describe with `isDeferred: false` puts an engine-deferred tool in front.
- `$.session.usage()` is free and gives `context.tokens`, the last response's input side.
- In `-p` with no allow rules, a tool not in `--allowedTools` is refused but its call (and input) is in the stream-json: a safe way to grade Artifact and Workflow calls.
- Under `$ErrorActionPreference = 'Stop'`, a native command's stderr inside a scriptblock throws (`git log` on an empty repo); set `Continue` there.

## For the user

- Optional: `/lean trim all` (about 2.5k tokens a request on every session; checked on Haiku, no tool-use change seen). Or one tool: `/lean trim PowerShell all`.
- If a session tips you about a late load, `/lean front <tool> here` keeps it in front in that repo.
- `/reload-plugins` in running sessions when convenient.

## Open

1. The trims are written against the headless texts; the desktop words some descriptions differently (Bash, Agent seen in this session). A cut that does not match is skipped, so desktop sessions may trim less: dump a desktop session's texts (the describe-dump mod via `CLAUDE_CODE_PLUGIN_DIRS` in a desktop session) and add cuts if worth it.
2. Quality was checked on Haiku with small samples (3-5 runs). A larger run on Opus, or on the user's real sessions (usage-meter rows before and after `/lean trim all`), would firm it up.
3. The trim row shows in `/lean list` and the pane only once a session has described the tools (after its first request); before that it is absent unless last session's snapshot has it.
