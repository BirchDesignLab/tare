# Handoff 10-23-26 (4): phases 1-3 built; the suite as it stands

## State

- Branch `master`, 41 commits from the roadmap (`c9e8f5a`) to this handoff, made by 18 sessions working in this one checkout (no worktrees), coordinated from the idea session.
- **Remote** (added 10-23-26 after the wrap-up): `origin` is the private repo `BirchDesignLab/genericBuildTools`, with `master` pushed and tracking `origin/master`. Push only when the user asks.
- Checked at wrap-up by the coordinating session: `claude plugin test` passes for every mod (0 failures), `claude plugin validate` is clean for all eleven plugins, sdd-kit's harness passes every scenario and its mutants are 36 of 36 caught. The work tree is clean.
- The roadmap and the verdict on the ideas: [10-23-26-ideas.md](10-23-26-ideas.md). The ideas and the waste baseline: [docs/ideas-10-23-26.md](../ideas-10-23-26.md).

## The suite

All installed at user scope from the folder marketplace `generic-build-tools`, read in place from this repo, so an edit reaches a session after `/reload-plugins`. "On" is lean-gate's everywhere list.

| Plugin | Version | What it does | lean-gate | Handoffs |
|---|---|---|---|---|
| usage-meter | 1.3.0 | Per-session ledger, status entry, band, `/meter` (with `/meter waste` and the switchboard of live sessions), `/meter-report`, backfill; cache-keeper (fork pings on the 1h clock), cache-sentinel (price tags, cold-send guard, miss causes); turn receipts, a budget stop (off by default), `/meter ask` | On (default) | usage-meter-v1, cache-pack, usage-meter-extras |
| lean-gate | 1.2.0 | Extensions off until turned on; heavy built-ins deferred, per-repo off-list, classic hook context gated; opt-in description trims (`/lean trim all`: 2.46k tokens a request, tool use unchanged on Haiku); a tip after a late tool load; `/lean front` | (the gate) | lean-gate-v1, lean-gate-extras |
| tiering-guard | 1.2.0 | Subagent model defaults (Explore off the main model), a Haiku classifier router, a prefix stagger for parallel spawns, Fable refused, xhigh and max ask first, a Workflow price check | On (default) | tiering-guard-v1, tiering-guard-extras |
| handoff | 0.1.0 | Hand off on usage-meter's handover band: a fork-written handoff in this repo's format, a review pane, a fresh start with the resume prompt filled in; file-backed compaction with a `recall` tool; the cold-resume offer | On | handoff-autopilot |
| radar | 0.1.1 | Zero-token watcher for git, PRs and CI: a status entry, one line beside the next prompt when something changed, a wake-up turn when a watched thing finishes, in-place answers to duplicate polls | On | radar |
| papercut | 1.0.0 | Edit rescue, Bash length and quote checks (most "unexpected EOF" failures were the tool cutting commands past about 7,500 characters), `git` outside a repo, PowerShell 5.1 forms, Python's Windows encoding, a loop breaker | On | papercut |
| shadow-undo | 0.1.0 | A snapshot of the work tree on a hidden ref before shell and agent writes, `/snapback` to restore (216-378 ms a snapshot in a 50,000-file repo) | On | shadow-undo |
| coach | 0.1.0 | One-line hints appended to the tool result where waste starts (sleep loops, slice reads, lone edits, quick repeat `git status`), logged | On | coach |
| inbox-batcher | 0.1.0 | Digests of peer messages for an idle manager session, urgent ones at once; acts only in sessions marked as a manager | On | inbox-batcher |
| lean-sessions | 0.1.1 | Manager, lane and planner briefs, the lane message format, handoff and STATUS templates, the manager's thresholds | Gated by choice (`/lean on lean-sessions` where wanted) | lean-sessions-v1 |
| sdd-kit | 0.2.1 | `sdd-task`, `sdd-wave`, `branch-review`, profiles, presets, args builder, ledger, fleet lint; installs into each repo, kept out of git; first real runs green (16 agents, $1.25) | Gated by choice | sdd-kit-1, sdd-kit-2, sdd-kit-run |

Not built, by the user's decision: idea 12 (repo map; try the TypeScript and C# LSP plugins instead), idea 14 (watch mode; no editor use while Claude works), idea 15 (first-prompt router; idea 4 routes subagents, the safe half).

## Not checked yet

- **Desktop, by eye** (computer use cannot look at the Claude app): usage-meter's cache band buttons, switchboard, the sentinel's and the cold-send guard's questions, turn receipts; handoff's pane and buttons; radar and shadow-undo in the desktop; tiering-guard's router note on an agent; lean-sessions' skills after `/lean on lean-sessions` (the polish session's check 5).
- **Real use**: radar against real CI (only a stand-in `gh` so far); inbox-batcher in a real manager-and-lanes run; shadow-undo on repos over 50,000 files (the 200,000-file bench never finished its setup); lean-gate's trims on Opus and Sonnet (checked on Haiku); coach's effect on behavior.
- **Savings**: none claimed yet. The census so far covers history from before these installs.

## Next

1. One sitting of the desktop checks above.
2. Decide on `/lean trim all`.
3. On or after 10-30-26, a week of real use: `node scripts/analysis/waste-census.mjs --since 2026-10-24`, compared per call and per session with the baseline in ideas doc section 2 (idle rebuilds, in-TTL rebuilds by cause, polls, tool errors, carry); `/meter waste` shows the same for a session or the month.
4. The work rollout in [docs/work-setup.md](../work-setup.md): policy keys, the cache TTL check, budgets, and which mods to turn on there (tiering-guard and usage-meter first).
5. A private remote for the work machine only with the user's go-ahead.

## What running 18 sessions in one checkout taught

- Disjoint folders, `git add <own paths>` only, and reading `.claude-plugin/marketplace.json` right before each edit: no conflicts in 41 commits.
- A go-ahead relayed through another session can be refused by that session's auto-mode classifier (papercut's install was): ask the user in the session that acts, or act where the user asked.
- Background waits can die silently: the cache pack's live-ping watcher and lean-gate's A/B run never woke their sessions; a nudge from the coordinating session recovered both. Give long waits a deadline to report against.
- A session cannot be started from an automated event; the app offers it as a card for the user instead.
- lean-gate hides every new mod: each install needs `/lean on <name> all`, or a default-on entry like tiering-guard's.

## Resume prompt

```
Continue genericBuildTools from docs/handoffs/10-23-26-phase3-wrapup.md. Phases 1-3 are built and installed. On or after 10-30-26: run the census re-run in its Next section, compare it with docs/ideas-10-23-26.md section 2 per call and per session, and write the results in a new handoff; then help me with the work rollout in docs/work-setup.md. Don't push.
```
