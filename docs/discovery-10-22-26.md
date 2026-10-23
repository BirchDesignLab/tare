# Discovery 10-22-26: tools worth distilling

Sources: `C:\git\queryModule` (plus its worktrees and `qm-showcase`), `C:\git\birchdesignlab`, `C:\git\bdlBase`, `C:\git\websites\cheerAndChatter`, the project memories under `~/.claude/projects/*/memory`, and the session transcripts. Read this before building anything here, instead of surveying the repos again.

Cost numbers come from `node scripts/analysis/session-costs.mjs` at API list prices from platform.claude.com/docs/en/about-claude/pricing (10-22-26): Opus 5.5 $4/$20 with $0.20 cache reads, Sonnet 5.5 $2/$10 with $0.10 cache reads (Sonnet is half of Opus at every rate), Haiku 5.5 $0.10/$0.50 with $0.01 reads (higher over 100k tokens), Haiku 4.5 $1/$5. Cache writes cost 1.25x input for a 5-minute TTL and 2x for 1 hour. A subscription is not billed per token, but usage limits track the same spend, so the ratios carry over.

## 1. Where the usage went

queryModule family: 119 sessions, $3,482 at list prices.

| Bucket | Spend | Share |
|---|---|---|
| Lane sessions, main thread | $975 | 28% |
| Lane workflows and subagents | $752 | 22% |
| Manager sessions (main thread; they delegate almost nothing) | $590 | 17% |
| Other sessions, main thread (finish, offload, showcase, spec review) | $629 | 18% |
| Other sessions, workflows and subagents | $487 | 14% |
| Planning sessions | $49 | 1% |

- Main threads account for 64% of spend (Opus main threads alone are 53%). Workflow agents account for 30%: 2,305 agents in 234 runs, an average of $0.45 per agent and $4.40 per run.
- A main-thread call costs roughly context size times calls. Of main-thread spend, 57-64% is cache reads (re-reading the context on every API call), 24-26% is cache writes and 10-18% is output.
- The cost per call grows with context. A manager call costs $0.05 at 100-200k tokens of context and $0.13 at 400k or more. The average main-thread context was about 290k tokens.
- Every call starts from a floor of about 81k tokens before any work: the system prompt, tools, plugin and skill listings, CLAUDE.md and the memory index. Over about 25,600 main-thread calls, that floor alone cost about $400, 11% of all spend.
- The 22 manager sessions averaged about 300 calls each at about 288k context. They had 41 mid-session cache rebuilds (an idle gap past the 1-hour cache TTL, or a compaction), which cost $91, 15% of manager spend.
- Lane sessions had 48 rebuilds ($84). A lane that launches an sdd-wave running 60-120 minutes comes back to an expired cache and rewrites its whole context at 2x input.
- Workflow agents start cold. Each agent's first call writes about 51k tokens of prefix and reads only about 10k from cache. Those first calls are $362, 35% of workflow spend.
- Across all projects: 326 sessions and $14.1k. Fable accounts for $2.8k of that (20%).

## 2. Verdict on the manager and lanes pattern

It works, and the parallelism is real, but as run it is not token-lean. The manager is 17% of spend for routing work, and the bigger cost is every long-lived Opus main thread at about 290k context. In order of payoff, the levers are:

1. **Smaller contexts.** Hand over at about 150k (today's lines are about 35-50% of 1M). Keep all state in files (STATUS, handoff, board) so a fresh session starts at about 100k. This cuts the cost per call by about 40%, and it makes the cache rebuilds that idle gaps cause cheaper.
2. **Fewer API calls per wake.** Each tool call is another full read of the context. Lanes send one structured message per stop (branch, head sha from git, the ask, the options), and the manager answers it in one call. The manager reads the lanes' usage at milestones, not on every message.
3. **Start long waits from small contexts.** Launch long workflows from a fresh or lean session, or hand over right after launching one, so the rewrite at 2x happens on a small context.
4. **Lower the floor (a small lever, corrected 10-22-26).** Most of the 81k is the host's own system prompt and tools. The controllable parts are small: user-level skill listings are about 0.9k tokens, enabled plugins under 2k (`claude plugin details`), and the queryModule CLAUDE.md about 5k plus a memory index of a few thousand. Trimming them saves about 1% of spend. Check with `/context`.
5. **Sonnet for routers (corrected 10-22-26 against live pricing).** Sonnet 5.5 costs half of Opus 5.5 at every rate, cache reads included ($0.10 against $0.20). A Sonnet manager, or a Sonnet lane controller running a fully specified plan, halves that session. Send real rulings to a one-shot Opus subagent with a small prompt. Pick the model when the session starts: a model switch mid-session rebuilds the cache.

For a day job with tight limits: run one lane and approve pushes yourself, which needs no manager. With two or more lanes, run one lean manager.

## 3. Candidates, ranked for a tight-limit day job

| # | Tool | Built from | Why it pays |
|---|---|---|---|
| 1 | **Generic SDD kit**: `sdd-task`, `sdd-wave`, optional `branch-review`, stub, harness and mutants, `sdd-args` CLI, append-ledger, a one-page controller card | qm `.claude/workflows/*`, `scripts/sdd/*`; birch `scripts/workflows/{harness,mutants,append-ledger}.mjs` | Moves the work into cheap fresh agents and cuts controller calls. It also carries 20+ hard-won failure guards |
| 2 | **Model and effort tiering kit**: a CLAUDE.md block, `.claude/agents/<model>-<effort>.md` definitions, and a PreToolUse hook that blocks an Agent call with no explicit model and warns on xhigh, max or Fable | qm/birch/C&C CLAUDE.md tiering tables, qm `.claude/agents/*` | An untiered fleet "burned a month of usage in about ten minutes" (qm CLAUDE.md) |
| 3 | **Usage meter**: `session-costs.mjs` (done, v1), plus a statusline showing context size, estimated cost per call and an idle-past-TTL warning | new | Turns guesses into numbers, and it is evidence for the manager-approval usage requests |
| 4 | **Lean multi-session protocol**: manager, lane and planner brief templates, the message format, handoff and STATUS templates, the manager's thresholds | qm CLAUDE.md "Sessions", `docs/handoffs/*`, memories (lane-context-limits, manager-tracks-lane-limits, checker-direct-messages) | Keeps the pattern you like while cutting its overhead (section 2) |
| 5 | **Context diet conventions**: a small CLAUDE.md core plus reference docs read on demand, sectioned logs to grep and not read, one file per handoff and never appended, a stale-doc archiver, diff-scoped reviewer prompts and a `contextPath` excerpt | bdlBase CLAUDE.md (DECISIONS.md is 59k tokens to read whole), birch `scripts/docs/archive-stale-docs.mjs`, qm wave-review R5/R6 | Every token in context is paid again on every call |
| 6 | **Token-cheap UI verification**: page outline dump, look-only CDP driver, contact sheets (N screenshots in one image read), PDF proof sheets, motion strips, pixel diff, a build lock for parallel agents | C&C `scripts/screenshots/{outline,cdp,contact-sheet}.mjs`, `scripts/docs/proof-pdf-pages.py`; birch `scripts/themes/{diff-captures,contact-sheet,motion,lib/render-lock}.mjs` | Images and DOM dumps are expensive context; one sheet replaces 12 reads |
| 7 | **CI guard pack**: changed-paths scope gating (docs-only fast path), "green but ran nothing", post-build secret scan, lockfile guard, licence check, leak/scrub tripwire, branch-protection ruleset bootstrap, tiered sensitive-review gate | qm `scripts/ci/{changed-paths,lockfile-guard,licences,sensitive-review}.*` and `.github/sensitive-paths`; bdlBase `scripts/{detect-ci-scope,assert-suite-ran,scrub-check,check-no-secrets-in-build}.mjs`, `docs/ci/ruleset-main*.json` | CI minutes and safety; the review gate pairs with `branch-review` |
| 8 | **Ops-script conventions**: dated one-off scripts, dry run by default with `--apply`, a read-only preflight twin, dev then prod, a header comment with the why, the date and the rejected alternatives | C&C `scripts/migrations/*`, `docs/runbook-import-a-caller-deck.md`; qm `scripts/{ops,board,pm}/*` | Insurance, already your global rule; makes it a template |
| 9 | Template-to-derived-repo sync (`.spine-version` stamp, pathspec diff, per-file `git apply --3way`, re-render generated files) and scaffolder | bdlBase `scripts/sync-from-base.mjs`, `scripts/create-client-site/*`, `docs/SYNC.md` | Multi-repo families (client sites); less for the day job |
| 10 | Docs kit: HTML to PDF with an overflow gate, Markdown to docx with TOC, letterhead, annotated screenshots | birch `scripts/docs/*`, C&C `scripts/docs/*`, `scripts/screenshots/lib/annotate-page.mjs` | Client deliverables |
| 11 | GitHub board-as-code: board data JSON, apply and sync, issues from plans, tick-boxes | qm `scripts/{board,pm}/*`, `scripts/ops/gh-setup-*` | Only if the day job is on GitHub Projects |
| 12 | Small libraries: webhook HMAC verify, PII-safe payload-shape logger, Turnstile helper | C&C `src/lib/{ttSignature,payloadShape,turnstile}.ts` | Cheap to lift |

Do not port for work as a default: bdlBase `scripts/internal/*.workflow.js` (14 lenses, then two skeptics per finding). It is token-heavy, and qm's own retro (#391) found one reviewer with spec, quality and critic lenses did as well ("critic found 9 of 12 real fixes, spec reviewer 0", W4). Keep it as an opt-in deep audit.

## 4. Generic SDD kit: proposed shape

The coupling to strip out of qm `sdd-task.js` (1,578 lines) and `wave-review.js` (972 lines):

- pnpm lint/typecheck/coverage in the self-check and the gates, Biome and tsc hints, vitest summary lines in the progress check
- the guard list (vitest, biome and tsconfig files, `package.json` scripts, suppression comments)
- the default requirements doc, the ID prefixes (FR-, UX-, SEC-), and the CJIS fixture policy
- the sensitive focus texts, the ruler rule's "master plan 8.2", the tier names tied to `.github/sensitive-paths`
- `gh` in the no-remote rule, the Git Bash shell, issue numbers in comments

What birch `bdl-task` shows: the same skeleton (roles, budget, answers, verifyHead, fix loop, ledger, nested wave) carried visual lenses (critic plus film verifier, taste findings, owns and ports, a render lock) and dropped TDD, the ruler and the checker. So the core is generic, and the lenses and gates are the plug-in points.

Proposed:

- **Profile, stamped at install.** `install.mjs --profile <json>` copies the scripts into `<repo>/.claude/workflows/` with the profile inlined as a literal (workflow scripts cannot read files), LF endings, `.gitattributes`, and `.superpowers/sdd/.gitignore`. `args.profile` can still override fields per run. Profile fields: `shell`, the `verify` commands (lint, typecheck, test, coverage, or one verify command), `formatFix`, `testSummaryHint`, `guards` (config globs, suppression tokens), `requirements` (doc, ID pattern; optional), `dataPolicy`, `tiers` (focus text, ruler rule), `noRemote` (git push, gh, glab, az repos), `trailer`.
- **Budget presets**: `lean` (maxRounds 1, smaller maxAgents, checker only when needed, fast path on), `standard` (today's ordinary) and `strict` (today's critical). Per-agent cost is small ($0.47 on average), so cut agent count and controller calls first, and downgrade the reviewer last.
- **`sdd-args.mjs`** builds the Workflow args from the profile, the plan and the task numbers, extracts the briefs (a Node port of `task-brief.sh`), and writes `<workDir>/<label>-args.json`. The controller pastes or reads one file instead of assembling 20 fields.
- **`CONTROLLER.md`**, one page: launch, answer a stop, resume, fallbacks. The 400-line README stays as the reference, read only when debugging. A controller that reads the README carries about 15k tokens on every call for the rest of its session.
- **Harness and mutants**, profile-aware, kept from both repos. The fleet lint (model and effort on every call, no xhigh or max defaults, the no-remote rule in every prompt) runs on any workflow script.
- **Visual lenses (bdl-task)** are a later plug-in, not v1, unless the day job does UI.

## 5. Lessons the scripts encode (keep them)

- Shas come only from git (verifyHead, Haiku). Agents invented or mis-copied shas (#222, #626).
- Every shell-running prompt says: no push, no PR, no merge. An implementer once pushed and opened a PR after reading project memory.
- Workflow agents see the triggering user prompt, ranked above the script's text. Name the steps that are already done, and use Sonnet at minimum for any agent that touches the repo.
- Workflow subagents can be refused writing report files. Carry reports in the schema output.
- Verify a workflow result against the journal and the disk. A fabricated "completed" notification was once relayed as fact.
- Tell agents to wait once (one Monitor, or foreground chunks under 10 minutes); repeated sleep loops pile up.
- `Workflow({ scriptPath })` rejects CRLF, so pin LF. Pass absolute script paths; a `cd` moved the session cwd and broke a relative path.
- Answers are append-only and go to exactly one consumer, so earlier calls replay from cache. A resume re-passes the full args.
- Never touch the tree while a run is active. Freeze a PR's scope before its review.
- Inline any change of about 150 lines or fewer whose design is already stated; a workflow only for real plan tasks.
- State the role plan and the worst-case agent count before every launch, and count the cheap roles too.
- A contract task's brief lists every consumer of the contract. Record controller rulings in the ledger before resuming.

## 6. Open questions for the day job

1. Is the Workflow tool available on the enterprise accounts? Without it, the SDD kit needs a fallback that runs as a skill plus Agent dispatch.
2. Stack: language, the lint, typecheck and test commands, OS and shell, git host (GitHub, ADO or GitLab), CI.
3. Which models are allowed, and how the limit is measured (5-hour and weekly windows, or monthly)?
4. May `.claude/` config, ledgers and review artifacts be committed to work repos?
5. Visual lenses (bdl-task) in scope, or code only?
