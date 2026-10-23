# Handoff 10-23-26: sdd-kit, first runs with real agents

## State

- Branch `master`, no remote, not pushed. One commit: `plugins/sdd-kit` 0.2.1 and this handoff.
- sdd-kit installed at user scope (`sdd-kit@generic-build-tools`, loads in place from `plugins/sdd-kit`).
- Toy repo `C:\git\sdd-toy` (outside this repo, branch `feat/strings` off `main`): TypeScript strict, pnpm 11, vitest 2.1.8, Biome 1.9.4 (`pnpm-workspace.yaml` sets `allowBuilds` false for biome and esbuild: pnpm 11 fails `pnpm <script>` on unapproved build scripts otherwise). Plan `docs/plans/strings-plan.md` (3 tasks). After the runs: 4 commits (scaffold, then truncate, slugify, wordCount by agents), lint, typecheck and test green, tree clean.
- Profile `~/.claude/sdd/profiles/sdd-toy.json` (from `ts-pnpm.json`: budget lean, no coverage, `pnpm-workspace.yaml` guarded). Kit installed to `C:\git\sdd-toy\.claude\sdd-kit\` (git-excluded). Run files, ledger: `~/.claude/sdd/runs/sdd-toy/strings-plan/`.

## Runs (Claude Code 2.1.308, Workflow runtime, this session)

All lean, with `profile.roles` (task and wave) or `args.roles` (review) moving the reviewer and ruler from Opus to sonnet/medium. Cost from usage-meter's ledger via the new `scripts/run-cost.mjs`.

| Run | What | Result | Agents (worst case stated) | Tokens | Cost | Time |
|---|---|---|---|---|---|---|
| `wf_fead87d2-36a` | sdd-task, task 1 truncate | complete, 0 rounds | 4 (12) | 0.79M | $0.51 | 67 s |
| `wf_3dff8d0d-828` | sdd-wave w1, tasks 2 slugify + 3 wordCount | complete, 0 rounds; task 2 spent one ruler | 10 (26): 5 + 4 + 1 wave verifyHead | 1.77M | $0.56 | 142 s |
| `wf_8dfc49ee-901` | branch-review lean, 19d01b1..937794b (72 lines) | approve, no findings, no artifact | 2 (~10) | 0.32M | $0.18 | 28 s |
| | **total** | | **16** | **2.88M** | **$1.25** | |

Per agent (run 1): implementer sonnet $0.21, gate-0 sonnet $0.14, reviewer sonnet $0.16, verifyHead haiku $0.007. In the wave the same roles cost a third as much (warm cache); its ruler, on an item the reviewer called optional, was the priciest agent ($0.17).

Every result checked against git: commits and heads match `git log`, tree clean, `append-ledger.mjs` read both result files (11 lines in the ledger).

## What the runs taught (fixed in 0.2.1)

1. **The default install target could not be launched.** `Workflow({ scriptPath })` loads only "a script path this tool returned, or a file you can already read (the working directory or a directory you have added)". `~/.claude/sdd/<name>/workflows` is neither; reading the file first does not help; nested `workflow({ scriptPath })` is refused the same way (zero-agent probe `wf_e2f9c364-949`); the desktop's add-folder hook refuses any `~/.claude` path ("could not be resolved"); a user-level `~/.claude/workflows/` is not searched by `name` either. The part 2 smokes passed only because they installed to the scratchpad. Fix: `install.mjs` now installs to `<repo>/.claude/sdd-kit/` (repo: `--for`, else the cwd) and adds `/.claude/sdd-kit/` once to the repo's `info/exclude` (via `git rev-parse --git-path`, so worktrees work); outside a git repo it asks for `--for` or `--to`. `sdd-args build` without `--kit` finds that folder. Profiles and run folders stay in `~/.claude/sdd` (only Node and the agents' shells read them, and that worked). `--profile` and `--for` may now combine. CONTROLLER: the session runs in the repo; the refusal message has a fallback line.
2. **Briefs without a commit message** made every implementer improvise and log a deferred minor (3 of 3 tasks). The implementer prompts now give a fallback: `feat(task-N): <title>`.
3. **"RED order is not visible in one commit"** went to cannotVerify, so lean spent a ruler ($0.17) on a check the reviewer itself marked optional. The spec lens now says plausible RED output in the report is the evidence and one commit with test and code is never a cannotVerify item.
4. **No per-run cost**: the Workflow notice gives agents and tokens, not dollars. New `scripts/run-cost.mjs <transcript dir>` sums usage-meter's `<session>.calls.json` rows for the run's agents (a wave's nested agents share the folder). Read it a minute after the run: right after run 3 the ledger did not hold verifyHead's calls yet.

Harness 57/57 (new: run-cost; install default target in a real `git init` repo, exclude written once, tree stays clean, refused outside git; the two prompt fixes). Mutants 36/36 (two new). `claude plugin validate` clean for `plugins/sdd-kit` and `.`.

## Seen, not changed

- The trailer: agents wrote `Co-Authored-By: Claude Sonnet 5.5` (their own system reminder) over the profile's trailer. That is the kit's rule (the reminder wins), so the profile trailer is only a fallback.
- Per agent call the floor is about 50k tokens, nearly all cache reads (verifyHead, 2 calls: 100k). That is the subagent's system prompt, tools and plugins; it dominates small tasks, so agent count stays the lever, as the presets assume.
- Reviewers left three deferred minors (untested NaN or negative `max`, untested `''`); branch-review did not raise them again. Fine for a toy; a real plan should name edge cases in the brief.
- Not exercised for real: a fix round, parked or stopped tasks and answers, resume, slices, an artifact, standard and strict presets, the PowerShell shell, `--repo` installs.

## Next

sdd-kit counts as v1 from this run. For the day job: write the work repo's profile in `~/.claude/sdd/profiles/`, run `install.mjs --for <repo>` (nothing is committed), launch from a session in that repo. A run that hits a fix round or a stop is the next thing worth watching.
