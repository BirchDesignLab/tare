# sdd-kit

Subagent-driven development as Workflow scripts, generic ports of queryModule's:

- `sdd-task`: one task of an implementation plan through implement (TDD), one review (spec, quality and critic lenses), rulings, fix rounds and an independent gate; returns ledger lines.
- `sdd-wave`: the tasks of one wave in order, each a nested `sdd-task`, carrying rulings and carry-forward lines from task to task.
- `branch-review`: a whole-branch review of a finished branch, one ruled fix pass, one re-review, and an optional review artifact.

The repo-specific parts (verify commands, shell, guard files, requirements doc, risk tiers, no-remote list, trailer, review settings) live in a **profile** stamped into the scripts at install. The controller's one-page card is [CONTROLLER.md](CONTROLLER.md); this file is the reference.

v0.2.1: the three workflows, the installer, the args builder (task and wave mode), per-repo profiles, budget presets, `append-ledger.mjs`, `run-cost.mjs`, the mock harness, the mutants and the fleet lint. 0.2.1 is the first run with real agents (lean task, two-task wave, branch review on a toy repo): the kit now installs into the repo, git-excluded.

## Install

The plugin carries the files (`claude plugin marketplace add C:\git\genericBuildTools`, then `claude plugin install sdd-kit@generic-build-tools`, or use the folder as is). The workflows themselves are installed per profile with Node (18+).

**Per-repo profiles** (the usual way): put the repo's profile at `~/.claude/sdd/profiles/<repo folder name>.json` (start from `profiles/ts-pnpm.json` or `profiles/dotnet.json`; a profile with no `name` takes the folder name). Then, from the repo or with `--for`:

```bash
node C:/git/genericBuildTools/plugins/sdd-kit/scripts/install.mjs --for C:/git/my-repo
```

- Profile: `--profile <file | inline JSON>`, else the repo's own profile (`--for`, else `--repo`, else the current folder). A missing one is an error that lists the profiles there.
- Target: `<repo>/.claude/sdd-kit/` (the repo: `--for`, else the current folder), listed once in the repo's `.git/info/exclude`, so git never sees it and nothing is committed. Not `~/.claude`: `Workflow({ scriptPath })`, nested calls included, loads only files in the session's folders, and the desktop refuses to add a folder under `~/.claude` (real run 10-23-26). `--to <dir>`: any folder the controller session can read. `--repo <dir>`: `<dir>/.claude/workflows/` for a committed install, plus a `.gitattributes` line pinning LF and `.superpowers/sdd/.gitignore`.
- Every workflow is stamped: the profile and `KIT` (version, profile name, the absolute install folder) become literals. `sdd-kit.json` records the absolute `scriptPath` of each. Re-run after editing the profile or updating the kit; `sdd-args` warns when the repo profile changed since.
- `--sdd-home <dir>` moves `~/.claude/sdd` (profiles and run folders; only Node and the agents' shells read them).

Profile fields:

| Field | Meaning |
|---|---|
| `name` | install folder name, shown in the run log |
| `verify` | `lint`, `typecheck`, `test`, `coverage` commands, or one `all`. The gate runs lint, typecheck, then coverage (else test); the progress check counts tests with `test` |
| `shell` | `bash` (Git Bash on Windows) or `powershell`: the diff and git-check commands agents run |
| `budget` | default preset: `lean`, `standard` or `strict` |
| `formatFix`, `testSummaryHint` | format command for changed files; which summary lines the progress check copies |
| `guards` | `files` and `suppressions` a fixer must not touch or add, `skipMarkers`, `testFiles` |
| `requirements` | `{ doc, idHint }`, optional |
| `dataPolicy` | fixture rule the reviewer enforces, optional |
| `tiers` | named risk tiers: `{ focus, guarded, budget, roles, rulerRule }` (branch-review uses `focus`, `budget` and `rulerRule`) |
| `noRemote` | commands every agent is told never to run (default: git push, gh pr, gh api writes, glab mr, az repos pr) |
| `review` | branch-review: `{ roles, artifactDir, fastPathMaxLines (50), budget }` |
| `globalConstraints`, `trailer`, `roles` | defaults for the matching args |

`args.profile` overrides the stamped profile for one run: objects merge, lists and strings replace, `null` removes a field.

## Run a task

1. Check out the task's branch with a clean tree.
2. Build the args (extracts the brief, reads `base` and `branch` from git, writes `<workDir>/<label>-t<N>-args.json`):

   ```bash
   node C:/git/genericBuildTools/plugins/sdd-kit/scripts/sdd-args.mjs build --plan docs/plans/my-plan.md --task 3 --repo . --budget lean
   ```

   `--kit <installed folder>` names the kit; without it, `<repo>/.claude/sdd-kit`. `workDir` defaults to `~/.claude/sdd/runs/<repo>/<plan>` (outside the repo). An existing args file with different content is refused without `--force`, because a resume needs identical args.
3. Launch with the printed absolute path and the file's JSON as `args`: `Workflow({ scriptPath: "<abs>/sdd-task.js", args: {...} })`.
4. Act on `status`: `complete`, `parked` (adjudicate `parked`) or `stopped` (answer it: re-run with `resumeFromRunId`, the same args and an appended `answers` entry; see the header of `workflows/sdd-task.js`). Append the result's `ledgerLines` with `append-ledger.mjs`.

`sdd-args.mjs brief <plan> <N> <out>` extracts one brief alone (the `task-brief.sh` port: the "Task N" section up to the next heading of the same level, headings in code fences ignored).

## Run a wave

`sdd-args.mjs build ... --task 3,4,5 --wave w2` writes one `<label>-w2-wave-args.json` (`base` is HEAD now, the first task's; tasks in the order given; `--ticket`, `--carries` go to every task). Launch `sdd-wave.js` with it.

- The wave runs each task as `workflow({ scriptPath: KIT.dir + "/sdd-task.js" })`, the absolute path stamped at install. `args.sddTaskPath` overrides it and must be absolute: a relative one throws before anything runs.
- Between tasks one Haiku verifyHead reads git; the next base is that sha, never a head an agent reported. Each completed task's carry-forward lines and its stands and verified rulings go into the next tasks' `carries` (rulings capped at the 30 most recent).
- Wave-level `budget`, `tier`, `ui`, `maxAgents`, `maxRounds` fill a task's gaps (a task's own value wins); `roles` merge per role; `globalConstraints`, `trailer`, `requirementsDoc`, `ledgerPath` and `profile` pass to every task.
- It stops at the first task that does not complete. Answer with `answers: { "<task>": [...] }` and the same args; earlier tasks replay from cache. After a parked task, adjudicate and start a new wave with `base: head` and `carried` from the result.

## Branch review

`branch-review.js` reviews `base..head` of a branch once all its tasks ran: one reviewer (or one per slice), the ruler on plan-mandated or contested findings, one fixer pass with a progress check, one re-review. Nothing talks to a code host; `pr` is a label only.

- Required: `base`, `head`, `repoDir`, `branch`, `workDir`, `scratchRoot`, `runLabel`, and `planPath` unless `contextPath` (a controller-written excerpt) replaces the plan and ledger. Optional: `pr`, `ledgerPath`, `specPath`, `requirementsDoc`, `questions`, `focusFiles`, `trailer` (else the profile's).
- Roles by budget (no default is xhigh or max): `lean` reviewer opus/medium, fixer and re-reviewer sonnet/medium; `standard` reviewer, fixer and re-reviewer opus/medium; `strict` reviewer and re-reviewer opus/high, ruler opus/medium. Then `profile.review.roles`, then `args.roles`.
- `slices: [{ tier, files, budget? }]`: one reviewer per slice in order, at its tier's budget, ids prefixed `<tier>:`; only the last may write the artifact. `reviewedLines` at or under `fastPathMaxLines`: one reviewer, and a clean approve ends the run.
- Artifact: `artifactPath`, else `<profile.review.artifactDir>/<branch with "/" as "-">.md`, else none (approve is the outcome). It records the git-confirmed `reviewedSha`; a reviewer's differing sha voids it (`strayArtifact`).
- Stops: `reviewer`, `precondition` (`stopPoint` names the agent), `ruler` (escalated), `fixer`, `re-review`; answer as for sdd-task. `minorsOnly` is not a stop point: file the minors, run fresh.

## Ledger

```bash
node C:/git/genericBuildTools/plugins/sdd-kit/scripts/append-ledger.mjs <result file> <ledger.md> [--create]
```

Run cost (needs usage-meter's ledger): `node C:/git/genericBuildTools/plugins/sdd-kit/scripts/run-cost.mjs <run transcript dir>`, the folder the Workflow tool prints as "Transcript dir". One line per agent (label, model, calls, tokens, dollars) and the total; a wave's nested tasks are in the same folder.

`append-ledger` finds the `ledgerLines` of the last result in any text (bare JSON, a fenced block, an escaped string; the outermost list of a wave result), appends only lines not already there (stop lines excepted), keeps the ledger's line ending. UTF-16 input (PowerShell 5.1 `>`) is read; a UTF-16 ledger is refused. Exit 0 appended or already there, 2 usage or unreadable, 3 no lines.

## Budget presets

| Preset | maxRounds | maxAgents | Shape |
|---|---|---|---|
| `lean` | 1 | 12 | cannot-verify items go to the ruler (no checker); the progress checks fold into the gate (no progress agent); the script checks for new commits from git |
| `standard` | 1 | 18 | checker and progress checker as their own agents |
| `strict` | 2 | 24 | Opus implementer, ruler and re-reviewer, Opus high escalated fixer, the guarded ruler rule |

The task reviewer is Opus medium in all three; agents are cheap one by one, so the presets cut agent count first. Precedence: `args.budget` > the tier's `budget` > `profile.budget` > `standard`. Roles: preset < `profile.roles` < tier `roles` < `args.roles`. A clean task costs 4 agents in every preset (implementer, verifyHead, reviewer, gate-0); a wave adds one verifyHead between tasks.

## The scriptPath rule

Always launch and nest with an **absolute** `scriptPath`. A relative path resolves against the session's cwd, not the parent script's folder (smoke 10-23-26 on 2.1.308: `C:\...\nest-child.js`, `C:/.../nest-child.js` and the cwd-relative `plugins/sdd-kit/smoke/nest-child.js` resolved; `./nest-child.js` and `nest-child.js` from the parent's folder did not), and a `cd` in the session moves that cwd. The installer prints absolute paths, `sdd-kit.json` records them, and `sdd-wave` nests `sdd-task` by the absolute path stamped at install. Backslashes and forward slashes both work. Scripts must be LF: the runtime refuses CR as a hidden control character, so the installer writes LF and `.gitattributes` pins it.

## Test

```bash
node plugins/sdd-kit/test/harness.mjs            # mock harness: every workflow, the installer, sdd-args, append-ledger, fleet lint
node plugins/sdd-kit/test/mutants.mjs            # breaks one rule at a time; every mutant must fail its scenario
node plugins/sdd-kit/test/fleet-lint.mjs <script.js> [--args <json | @file>]
```

- The harness runs the workflows against stubbed agents; every agent call passes the fleet lint, the kit's no-remote sentence, the read-only rule for reviewers and the schema checks; the dotnet scenarios forbid queryModule coupling (pnpm, vitest, Biome, Git Bash, `mkdir -p`, `gh`) in every prompt. `--workflows-dir <dir>` runs it against a copy.
- `mutants.mjs` (birch's pattern, profile-aware: several mutants drop a profile field and only the dotnet or PowerShell scenarios can see it). `--list` names them.
- `fleet-lint.mjs` works on any Workflow script: LF and no hidden characters, the `meta` literal, no default effort of xhigh or max, and one stubbed run where every agent call needs a model, an effort (none on Haiku) and the no-remote rule.
- `smoke/`: zero-agent scripts for the real runtime. `nest-parent.js` probes which `scriptPath` forms resolve; `sdd-task-stub.js` stands in for `sdd-task` under `sdd-wave` (`args.sddTaskPath` set to its absolute path).
