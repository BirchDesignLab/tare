# Handoff 10-22-26: discovery and Claude Code research

## State

Discovery, cost measurement and docs research are done. Nothing is built yet. `C:\git\genericBuildTools` is **not a git repo**, so nothing is committed. The developer's global rule is that scripts get committed, so ask for a `git init` and a first commit early in the next session.

Files (read in this order):
1. `docs/discovery-10-22-26.md`: measured costs (section 1), the verdict on the manager and lanes pattern (section 2), 12 ranked tool candidates with their source paths (section 3), the generic SDD kit shape (section 4), the lessons the scripts encode (section 5).
2. `docs/claude-code-integration-10-22-26.md`: Claude Code extension points (mods, plugins, personal folders, status line, OpenTelemetry, admin analytics), what an enterprise policy can block, the **usage-meter mod design** (section 4), the controller tool mix (section 5), later phases.
3. `docs/workflow-improvements-10-22-26.md`: 25 docs-backed changes (context and cache, workflows, manager and lanes, review, monorepo, permissions, measurement).
4. `scripts/analysis/session-costs.mjs`: per-session spend split (main thread, subagents, workflows), context histogram, the floor, rewrites, agents' first-call cost. Run `node scripts/analysis/session-costs.mjs --match "queryModule|qm-showcase" --top 20`.
5. `scripts/analysis/tool-mix.mjs`: main-thread spend by tool and shell command. Run `node scripts/analysis/tool-mix.mjs --match queryModule --title "manager|checker" --shell`.

Key numbers (queryModule family, 119 sessions, $3.5k at list prices):
- Main threads are 64% of spend and workflow agents 30%.
- Managers are 17%; text replies are 33% of their spend.
- A call costs $0.05 at 100-200k context and $0.13 at 400k+. The average context is about 290k, and every call starts from an 81k floor.
- Workflow agents' first calls are 35% of workflow spend.
- Sonnet 5.5 is half of Opus 5.5 at every rate. Prices verified 10-22-26 from platform.claude.com pricing.

## Developer answers (10-22-26)

- Day job: an enterprise seat with all models except Fable, monthly usage limits, and the Workflow tool available. TypeScript and React mostly, some C#. An add-on to a large monorepo product ("our repo is external"). Config can be copied in but probably not committed.
- Wants: generic `sdd-task`/`sdd-wave` for work; the tools built into Claude Code where possible (mods); tracking their own numbers as evidence for management, with the key figures visible at a glance; better use of Claude Code in general.
- Visual review lenses (bdl-task): not sure yet.

## Next steps

1. Ask for a `git init` and a commit of the current files.
2. **Build `usage-meter` mod v0.1** from the design in integration doc section 4. Load the `plugin-authoring` skill first. A mod written under `~/.claude/dev-mods/<session>/` asks the developer once to turn mods on. Verify early:
   - whether Workflow agents' requests reach `turn.step`
   - how a `$.ui.status` entry sits beside the caveman `statusLine`
   - whether an enterprise seat reports `rate_limits` or `spend_limit`
   - `$.fs` has no append, so write one ledger file per session
3. Move the mod into `genericBuildTools/mods/usage-meter/` and install it from a local marketplace (`claude plugin marketplace add C:\git\genericBuildTools`, user scope).
4. Then: the `tiering-guard` mod, the generic SDD kit (profile and presets, plus the cold-start fixes in workflow-improvements B10-B12), and `lean-sessions` skills.
5. Settings worth trying at work now: `/autocompact 200k`, a Sonnet manager, `notify_when_idle` with `crossSessionInbound: hold`, `claude agents --json`, `/goal` in lanes, a cache-TTL check, and Claude Code 2.1.309 or later.

## Resume prompt

```
Continue genericBuildTools from docs/handoffs/10-22-26-discovery.md. Read that file first, then only the doc sections it points to as needed. Start with next step 1 (ask me about git init), then build the usage-meter mod (step 2).
```
