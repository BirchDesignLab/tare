<img src="assets/sdd/banner.svg" alt="sdd, fleet level">

[Tare](../../README.md) › [docs](../README.md) › fleet › sdd · [all docs](../README.md)

**Spec-driven development as three Workflow scripts: implement, review, rule and gate each plan task.**

| Level | Default | Option | Command |
|---|---|---|---|
| **fleet** | on at fleet and above | `sdd`: `auto` · `on` · `off` | `/sdd` |

<img src="assets/sdd/demo.svg" alt="sdd-task takes one plan task through an implementer, one reviewer and a gate, and returns complete with the ledger lines to append." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| `sdd-task` | One plan task: TDD implement, one review, rulings, fixes, gate. Returns `status: "complete"` with `ledgerLines` |
| `sdd-wave` | Several tasks in order, each a nested `sdd-task`, rulings carried forward: `--task 3,4,5 --wave w2` |
| `branch-review` | A finished branch: one review, one ruled fix pass, one re-review: `approve`, optional artifact |
| `/sdd status` | The user install and this repo's, if any: `sdd: installed for every repo (~/.claude/workflows), version 1.3.0.` and, for a repo install, `sdd: installed in <repo> (.claude/sdd-kit), profile shop-api, version 1.3.0.` |

The repo-specific parts (verify commands, shell, guard files, risk tiers, trailer, review settings) live in a **profile**. A user install passes the repo's profile in `args.profile` at each run; a repo install stamps it into the workflows. The controller's one-page card is `CONTROLLER.md` in the plugin's `sdd` folder.

## What it saves

Not measured yet. `node <kit>/scripts/run-cost.mjs <run transcript dir>` prices one run per agent from [usage-meter](usage-meter.md)'s ledger; the same figure for hand-dispatched spec-driven development on comparable tasks would measure it. A clean task costs 4 agents in every budget preset (implementer, verifyHead, reviewer, gate).

## Turn it on

It comes with Tare; there is nothing separate to install. The fleet level includes it: `/tare level fleet`, or set the `sdd` option to `on`. Run `/sdd install` once, for every repo, then write a profile for each repo you use it in; it needs Node 24.22.1 or later and Claude Code's Workflow tool.

## Commands

| Command | Does |
|---|---|
| `/sdd` | The three workflows and how to launch them |
| `/sdd install` | Install the three workflows once, for every repo |
| `/sdd install repo [profile]` | The per-repo install: stamp a profile into the workflows for the repo this session is in |
| `/sdd status` | What is installed (user and repo), which profile, which version, and the launch line for each workflow |

`/sdd install` writes the workflows to `<Claude config dir>/workflows/` (`CLAUDE_CONFIG_DIR`, else `~/.claude`) with no profile stamped, and a manifest `~/.claude/sdd/kit.json`. Each run reads the repo's own profile, `~/.claude/sdd/profiles/<repo folder>.json`, so a profile change needs no reinstall. A session open before the install does not list the workflows: start a new session. At session start, a user install stamped by another Tare version is restamped in the background (no tokens); you see it from the next session.

Launch by name: `Workflow({ name: "sdd-task", args })` (`sdd-wave`, `branch-review` alike).

`/sdd install repo [profile]` is the per-repo install. `[profile]` is omitted (the repo's own profile), a starter name (`ts-pnpm`, `dotnet`), a path, or inline JSON. It writes `<repo>/.claude/sdd-kit/`, lists that folder in the repo's `.git/info/exclude` so nothing is committed, and prints the absolute `scriptPath` of each workflow; launch with it: `Workflow({ scriptPath: "<repo>/.claude/sdd-kit/sdd-task.js", args })`. A repo install, where present, wins over the user install. Run it again after each profile change; `/sdd status` says when an install was stamped by another Tare version. `/sdd install <profile>` without `repo` refuses and says how to stamp it.

The scripts behind it, in the plugin's `sdd` folder (`<kit>` below), run with `node <kit>/<script>`:

| Script | Does |
|---|---|
| `scripts/install.mjs` | What `/sdd install` runs (`--user`); `/sdd install repo` runs `--for`; by hand for `--to`, `--repo`, `--sdd-home`, `--workflows-dir` or `--dry-run` |
| `scripts/sdd-args.mjs build` | Build a task's or a wave's args: extract the brief, read `base` and `branch` from git |
| `scripts/sdd-args.mjs brief <plan> <N> <out>` | Extract one task's brief alone |
| `scripts/sdd-args.mjs profile --repo <dir>` | Print the repo's profile as JSON, for `branch-review`'s `args.profile` on a user install |
| `scripts/append-ledger.mjs <result> <ledger.md>` | Append a result's `ledgerLines` to the ledger, skipping lines of the same run already there |
| `scripts/run-cost.mjs <run transcript dir>` | One line per agent (label, model, calls, tokens, cost) and the total |

<details><summary><b>Settings</b></summary>

`sdd` has no option beyond the on/off override. A run is shaped by the profile, the install options and the budget presets.

**Install options** (`node <kit>/scripts/install.mjs`).

- `--profile <file | inline JSON>`: use this profile instead of the repo's own. A missing repo profile is an error that lists the profiles there.
- `--user`: the user-level install: `<config dir>/workflows/`, no profile stamped, `KIT.scope` `"user"`, manifest `<sdd home>/kit.json`. Takes no `--profile`, `--for`, `--to` or `--repo`. This is what `/sdd install` runs.
- `--workflows-dir <dir>`: with `--user`, write the workflows there instead (tests).
- `--for <repo>`: the repo to install for (default: the current folder). `/sdd install repo` passes the session's repo.
- `--to <dir>`: install into any folder the controller session can read.
- `--repo <dir>`: a committed install in `<dir>/.claude/workflows/`, plus a `.gitattributes` line pinning LF and `.superpowers/sdd/.gitignore`.
- `--sdd-home <dir>`: move `~/.claude/sdd` (profiles and run folders).
- `--dry-run`: list what would be written.

Every workflow is stamped: the profile and `KIT` (version, profile name, absolute install folder) become literals, `profile.json` keeps the profile as given, and `sdd-kit.json` records the version and each absolute `scriptPath`. A repo or `--to` install also writes `dispatch.mjs`, stamped the same way and with no imports: `dispatch(name, args)` returns, for `sdd-task`, `sdd-wave` or `branch-review` and its args, `[{ who, roles: [{ role, labels, model, effort? }], unknown? }]`, every label the workflow may pass `agent()` with the model and effort it resolves (no effort for haiku). A tool that shows the seats before a paid run (onetool's engine) asks it instead of keeping a table per kit version. The harness checks each child's calls against its own dispatch group by role, label, model and effort. It also checks that mock runs with the same args exercise every declared label, with explicit exceptions for paths those args prevent. `--repo` and `--user` write into a folder the runtime scans for workflows, so they get none. `sdd-args` warns when the repo profile changed since a repo install. A user install stamps no profile: `sdd-args build` checks the repo profile and puts it whole in `args.profile` (`--profile` merged over it, `null` removes a key).

**Profile fields.** Start from `profiles/ts-pnpm.json` or `profiles/dotnet.json` in `<kit>`.

| Field | Meaning |
|---|---|
| `name` | Install folder name, shown in the run log; defaults to the repo folder name |
| `verify` | `lint`, `typecheck`, `test`, `coverage`, or one `all`. The gate runs lint, typecheck, then coverage (else test) |
| `shell` | `bash` (Git Bash on Windows) or `powershell`: the shell for agents' diff and git checks |
| `budget` | Default preset: `lean`, `standard` or `strict` |
| `formatFix`, `testSummaryHint` | Format command for changed files; which test summary lines to copy |
| `guards` | `files` and `suppressions` a fixer must not touch or add, `skipMarkers`, `testFiles` |
| `requirements` | `{ doc, idHint }`, optional |
| `dataPolicy` | The fixture rule the reviewer enforces, optional |
| `tiers` | Named risk tiers: `{ focus, guarded, budget, roles, rulerRule }` |
| `noRemote` | Commands every agent is told never to run (default: git push, gh pr, gh api writes, glab mr, az repos pr) |
| `review` | For branch-review: `{ roles, artifactDir, fastPathMaxLines (50), budget }` |
| `globalConstraints`, `trailer`, `roles` | Defaults for the matching args. `trailer` is optional: with none in the args or the profile, every committing seat is told to add no Co-Authored-By or other attribution line, whatever its session asks |

`args.profile` overrides the stamped profile for one run: objects merge, lists and strings replace, `null` removes a field.

**Budget presets.**

| Preset | maxRounds | maxAgents | Shape |
|---|---|---|---|
| `lean` | 1 | 12 | Cannot-verify items go to the ruler; progress checks fold into the gate |
| `standard` | 1 | 18 | Checker and progress checker as their own agents |
| `strict` | 2 | 24 | Opus implementer, ruler and re-reviewer; Opus high escalated fixer; the guarded ruler rule |

`maxAgents` caps one `sdd-task` run, and each `budget` answer raises it by the preset's value once. There is no wave-wide cap: a wave passes the cap to each task, so its worst case is the sum of its tasks' caps plus one verifyHead between each two tasks (three `standard` tasks: 3 × 18 + 2 = 56 agents).

The task reviewer is Opus at medium effort in all three; the presets cut agent count first. Precedence: `args.budget`, then the tier's `budget`, then `profile.budget`, then `standard`. Roles: preset, then `profile.roles`, then tier `roles`, then `args.roles`.

</details>

<details><summary><b>How it works</b></summary>

#### Run a task

1. Check out the task's branch with a clean tree.
2. Build the args. This extracts the brief, reads `base` and `branch` from git, and writes `<workDir>/<label>-t<N>-args.json`:

   ```bash
   node <kit>/scripts/sdd-args.mjs build --plan docs/plans/my-plan.md --task 3 --repo . --budget lean
   ```

   `--kit <installed folder>` names the install; without it, `<repo>/.claude/sdd-kit` if present, else the user install. `workDir` defaults to `~/.claude/sdd/runs/<repo folder>/<plan file name>-<key>`, outside the repo, or, in a linked worktree (the engine requires every folder a run writes to inside the repo and git-ignored), to `<repo>/sandbox/sdd/<plan file name>-<key>`, which `install.mjs` excludes. The repo profile is looked up by the main checkout's folder name, then the worktree's own; `--profile-name` overrides. A worktree holds only tracked files: pass a plan from the main checkout's `private/` by absolute path and give the engine `--add-dir` for its folder (`build` warns); `<key>` hashes the repo's and the plan's absolute paths, so two plans with one file name, or two clones with one folder name, never share a folder.
3. Launch with the printed line and the file's JSON as `args`: `Workflow({ name: "sdd-task", args: {...} })` on a user install, `Workflow({ scriptPath: "<abs>/sdd-task.js", args: {...} })` on a repo install.
4. Act on `status`. `complete`: append the `ledgerLines` with `append-ledger.mjs`. `parked`: rule on each parked item yourself. `stopped`: answer it by re-running with `resumeFromRunId`, the same args and one more `answers` entry (see `CONTROLLER.md`).

Every work file carries the run label `<label>-t<N>` (the label defaults to the plan's file name): the args file, the brief, the report, the review and re-review files and the scratch folder. So another `--label` is a separate run in the same folder, and fixers and rulers are given the review files their own run wrote, never a pattern that could match another run's.

A resume needs identical input, so `sdd-args.mjs build` refuses to overwrite an existing args file or brief of the same label with different content. Another `--label` starts a separate run beside it; `--force` replaces it for a fresh run of that label, never while that run is active.

`sdd-args.mjs brief` extracts the "Task N" section up to the next heading of the same or a higher level, ignoring headings inside code fences. The whole id must match, including case. For example, `Task 1B` and `Task 1` select different briefs. Numeric ids run from 1 through 9007199254740991. Names such as `SW1` can contain letters, digits, dots, dashes and underscores and keep their spelling in args and run labels (`<label>-tSW1`). Within one `--task` list, `build` rejects ids that differ only by case because they share work files on case-insensitive filesystems.

The kit refreshes Git’s stat cache with `git update-index -q --refresh` before checking the tree. Both `git diff --quiet --ignore-submodules=none HEAD` and `git diff --cached --quiet --ignore-submodules=none` must exit 0. Both `git ls-files -u` and `git ls-files --others --exclude-standard` must print nothing. This catches staged changes, conflicts and dirty submodules. A line-ending restat that appears in `git status` but passes these checks is clean.

**Who commits.** By default the implementer commits, and a task whose git HEAD is still the base stops (`implementer reported DONE with no commits`). Two other modes, set per task with `--commit none|controller` or a line `Commit: none` / `Commit: controller` in the task's brief (`--commit` wins; in a wave a task's own value wins over the wave's):

- Use `none` when the task changes no tracked file, such as an audit that writes a private note. The implementer leaves the work uncommitted. If HEAD stays at the base, a correctness or plan conflict stops the task for a decision. Observations become deferred minors. If HEAD moves, review runs as usual.
- Use `controller` when the seat cannot write `.git`. The implementer and any continuation leave their work in the tree and report `files` and `commitMessage`. The `committer` agent combines their lists and checks the tree for other changes they made. It excludes the report, brief, args and work and scratch directories. It checks ignores with `git check-ignore`, stages literal paths from a NUL-separated file and retries failed batches one path at a time. It commits with the trailer and verify-head reads the result. Fixers use the same process (`committer-pre` and `committer-r<n>`) unless they report no files. The branch-review fixer still commits its own changes.

Check ignored paths in `concerns` against the brief. A failed or missing path stops the task even after a partial commit. Check `questions` for paths and Git errors. An empty or entirely ignored implementation goes to `committer-check`. If the tree is dirty, commit or remove the named changes and answer at `committer` to recheck. The implementer replays from cache. A clean no-file finish at the base in either mode records that review and gate were skipped.

**A seat's time limit.** Set `--timeout-min <minutes>` on `build` or `timeoutMin` in args (1 to 1440). A task can override the wave default. The implementer, continuation and fixers get the deadline, including the branch-review fixer when given `timeoutMin`. They reserve a tenth of the time to finish and report unfinished work. Seats that cannot or must not commit leave their work in the tree. The runner enforces the limit.

**Breaks outside the diff.** Every review finding has an `origin`: `task` (this task's diff caused it), `branch` (an earlier commit since the wave's base did) or `older` (it predates the wave). A critical or important finding with origin `task` or `branch` is fixed in this task, wherever the file is. One that is `older` is parked for the controller. Only a minor is deferred. "Already broken at this task's base" is not `older` when an earlier task in the same wave broke it. The re-review's out-of-scope items carry a severity and origin and follow the same rule. The implementer searches the repo for readers of any shape, key, name or file text it changes and lists them in its report; the reviewer checks them. `deferredMinors` is ordered by kind (review minors, then out of scope, then observations), and the ledger gives a count line before them.

#### Run a wave

`sdd-args.mjs build ... --task 3,4,5 --wave w2` writes one `<label>-w2-wave-args.json`: `base` is HEAD now, tasks run in the order given, and `--ticket` and `--carries` go to every task. Launch `sdd-wave.js` with it.

- Each task runs as a nested `sdd-task`: by name on a user install (seen working: `scripts/probes/nest-by-name-probe.js`, a zero-agent run in which `sdd-task` was found by name and refused its empty args), by the absolute path stamped at install on a repo install. `args.sddTaskPath` overrides it and must be absolute; a relative one throws before anything runs.
- Between tasks one Haiku verifyHead reads git; the next base is that sha, never a head an agent reported. A git head that is not the head the task finished at is a commit no task made, and the wave stops at `precondition:verifyHead`. Each completed task's carry-forward lines and its stands and verified rulings go into the next tasks' `carries` (the 30 most recent rulings).
- The wave checks defaults and task overrides before starting the first task. Each task can override `budget`, `tier`, `ui`, `maxAgents`, `maxRounds`, `commit` and `timeoutMin`. The `maxAgents` cap applies to each task separately. Set `implemented` only on individual tasks. The wave merges `roles` per role and passes `globalConstraints`, `trailer`, `requirementsDoc`, `ledgerPath` and `profile` to every task, and its own `base` as each task's `waveBase`.
- It stops at the first task that does not complete. Answer with `answers: { "<task>": [...] }` and the same args; earlier tasks replay from cache. After a parked task, rule on it and start a new wave with `base: head` and `carried` from the result.

#### Branch review

`branch-review.js` reviews `base..head` once all of a branch's tasks ran: one reviewer (or one per slice), the ruler on plan-mandated or contested findings, one fixer pass with a progress check, one re-review. Nothing talks to a code host; `pr` is a label only.

The re-reviewer receives the fixer's concerns, and the result keeps them in `concerns`. Unfinished work always blocks approval. A correctness or plan concern needs an explicit `ADDRESSED` verdict with evidence. Unresolved items appear in `residual` with verdict `fixes` for the controller. Observations alone allow approval.

- Required args: `base`, `head`, `repoDir`, `branch`, `workDir`, `scratchRoot`, `runLabel`, and `planPath` unless `contextPath` (a controller-written excerpt) replaces the plan and ledger. Optional: `pr`, `ledgerPath`, `specPath`, `requirementsDoc`, `questions`, `focusFiles`, `trailer`.
- Roles by budget, none at xhigh or max: `lean` reviewer Opus medium, fixer and re-reviewer Sonnet medium; `standard` reviewer, fixer and re-reviewer Opus medium; `strict` reviewer and re-reviewer Opus high, ruler Opus medium. Then `profile.review.roles`, then `args.roles`.
- `slices: [{ tier, files, budget? }]`: one reviewer per slice in order, at its tier's budget. A diff at or under `fastPathMaxLines` gets one reviewer, and a clean approve ends the run.
- Artifact: `artifactPath`, else `<profile.review.artifactDir>/<branch with "/" as "-">.md`, else none. It records the git-confirmed `reviewedSha`; a reviewer's differing sha voids it.
- Stops: `reviewer`, `precondition`, `ruler`, `fixer`, `re-review`; answer as for sdd-task. `minorsOnly` is not a stop: file the minors and run fresh.

#### Ledger

`append-ledger.mjs` finds the `ledgerLines` of the last result in any text (bare JSON, a fenced block, an escaped string, the outer list of a wave result) and appends only lines not already there, keeping the ledger's line endings. Every line ends with its run, `[<run label>@<base>]` (a wave's own lines: `[<wave>@<base>]`), so an equal line from another plan or a fresh run is appended, while re-appending one result, or a resumed run's result after its stop, writes only new lines. The read and the append run under `<ledger>.lock`, so two appenders at once lose no line; a held lock is waited for up to 15 seconds, and one older than a minute is cleared. UTF-16 input (PowerShell 5.1 `>`) is read; a UTF-16 ledger is refused. Exit 0 appended or already there, 2 usage or unreadable, 3 no lines. `--create` starts a new ledger.

`run-cost.mjs` reads the folder the Workflow tool prints as "Transcript dir"; a wave's nested tasks are in the same folder. It needs usage-meter's call ledger.

#### Tests

```bash
node tare/sdd/test/harness.mjs      # every workflow, the installer, sdd-args, append-ledger, against stubbed agents
node tare/sdd/test/mutants.mjs      # breaks one rule at a time; every mutant must fail its scenario
node tare/sdd/test/fleet-lint.mjs <script.js> [--args <json | @file>]
claude plugin test tare             # /sdd: help, status, install
```

- Every stubbed agent call passes the fleet lint, the no-remote rule, the read-only rule for reviewers and the schema checks. The dotnet scenarios forbid TypeScript-profile coupling (pnpm, vitest, Biome, Git Bash, `mkdir -p`, `gh`) in every prompt. `--workflows-dir <dir>` runs it against a copy.
- `mutants.mjs --list` names the mutants; several drop a profile field that only the dotnet or PowerShell scenarios can see.
- `fleet-lint.mjs` works on any Workflow script: LF and no hidden characters, the `meta` literal, no default effort of xhigh or max, and one stubbed run where every agent call needs a model, an effort (none on Haiku) and the no-remote rule.
- `tare/sdd/smoke/` holds zero-agent scripts for the real runtime: `nest-parent.js` probes which `scriptPath` forms resolve; `sdd-task-stub.js` stands in for `sdd-task` under `sdd-wave`.

</details>

<details><summary><b>Limits</b></summary>

- **Installed copies only.** The workflows ship inert in the plugin and are not listed by name; they run only as the copies `/sdd install` writes (a repo install also stamps a profile in).
- **Absolute paths only.** A path launch or nest (repo install) uses an absolute `scriptPath`. A relative path resolves against the session's working directory, not the parent script's folder, and a `cd` moves it. The installer prints absolute paths and `sdd-kit.json` records them; backslashes and forward slashes both work.
- **The default install lives in the user folder, launched by name.** Workflow loads a script by path only from the session's folders, and the desktop app will not add a folder under `~/.claude`, so a path launch cannot load from there. A named workflow in `<config dir>/workflows/` does load (probe 12-01-26), but only in a session started after the install; a running one does not list it. `/sdd install repo` keeps the path launch from `<repo>/.claude/sdd-kit/`, git-excluded; the controller session then runs in the repo or has it added as a folder.
- **LF only.** The runtime refuses CR as a hidden control character; the installer writes LF and `--repo` pins it in `.gitattributes`.
- `/sdd install` only does the user install and `/sdd install repo` the repo's; `--to`, `--repo`, `--workflows-dir` and `--dry-run` mean running `install.mjs` by hand. It gives the installer 60 seconds.
- Nothing pushes or talks to a code host. Every agent is told the `noRemote` commands; you merge.
- Nothing else should edit the repo while a run is active, and the task's branch starts with a clean tree. A commit another session makes in the same checkout is caught when it ends up on top: after a stage that commits, a git head that is neither the stage's base nor a commit its agent reported stops the run at `precondition:verifyHead` (sdd-task, branch-review's fix pass, and between a wave's tasks). One that lands beneath an agent's own commit is not caught.
- Desktop app: real runs on a small test repo (a task, a two-task wave, a branch review) have completed there. `/sdd` itself has not been checked there yet; [`/tare check`](check-and-doctor.md) has a row for it.

</details>

---
<sub>← <a href="fleet-skills.md">fleet skills</a> &nbsp;·&nbsp; <b>fleet</b>: <a href="inbox-batcher.md">inbox-batcher</a> · <a href="board.md">board</a> · <a href="fleet-skills.md">fleet-skills</a> · <b>sdd</b> &nbsp;·&nbsp; <a href="../README.md">all docs</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
