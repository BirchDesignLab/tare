# sdd-kit

Subagent-driven development as a Workflow script: `sdd-task` runs one task of an implementation plan through implement (TDD), one review (spec, quality and critic lenses), rulings, fix rounds and an independent gate, and returns ledger lines. It is a generic port of queryModule's `sdd-task`: the repo-specific parts (verify commands, shell, guard files, requirements doc, risk tiers, no-remote list, trailer) live in a **profile** stamped into the script at install.

v0.1 (part 1): `sdd-task`, the installer, the args builder, budget presets, the mock harness. Part 2 adds `sdd-wave`, `branch-review`, mutants and the fleet lint, `CONTROLLER.md` and per-repo profiles.

## Install

The plugin carries the files (`claude plugin marketplace add C:\git\genericBuildTools`, then `claude plugin install sdd-kit@generic-build-tools`, or use the folder as is). The workflow itself is installed per profile with Node (18+):

```bash
node C:/git/genericBuildTools/plugins/sdd-kit/scripts/install.mjs --profile plugins/sdd-kit/profiles/ts-pnpm.json
```

- Default target: `~/.claude/sdd/<profile.name>/workflows/` (user scope; nothing lands in a repo).
- `--to <dir>`: any folder. `--repo <dir>`: `<dir>/.claude/workflows/`, plus a `.gitattributes` line pinning LF and `.superpowers/sdd/.gitignore`.
- It prints the absolute `scriptPath` to launch. Re-run it after editing the profile or updating the kit.

Profiles: start from `profiles/ts-pnpm.json` (TypeScript, pnpm, vitest, Biome) or `profiles/dotnet.json` (C#, PowerShell). Fields:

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
| `tiers` | named risk tiers: `{ focus, guarded, budget, roles, rulerRule }` |
| `noRemote` | commands every agent is told never to run (default: git push, gh pr, gh api writes, glab mr, az repos pr) |
| `globalConstraints`, `trailer`, `roles` | defaults for the matching args |

`args.profile` overrides the stamped profile for one run: objects merge, lists and strings replace, `null` removes a field.

## Run a task

1. Check out the task's branch with a clean tree.
2. Build the args (extracts the brief, reads `base` and `branch` from git, writes `<workDir>/<label>-t<N>-args.json`):

   ```bash
   node C:/git/genericBuildTools/plugins/sdd-kit/scripts/sdd-args.mjs build --kit ~/.claude/sdd/ts-pnpm/workflows --plan docs/plans/my-plan.md --task 3 --repo . --budget lean
   ```

   `workDir` defaults to `~/.claude/sdd/runs/<repo>/<plan>` (outside the repo). An existing args file with different content is refused without `--force`, because a resume needs identical args.
3. Launch with the printed absolute path and the file's JSON as `args`: `Workflow({ scriptPath: "<abs>/sdd-task.js", args: {...} })`.
4. Act on `status`: `complete`, `parked` (adjudicate `parked`) or `stopped` (answer it: re-run with `resumeFromRunId`, the same args and an appended `answers` entry; see the header of `workflows/sdd-task.js`). The result's `ledgerLines` are yours to append to a ledger.

`sdd-args.mjs brief <plan> <N> <out>` extracts one brief alone (the `task-brief.sh` port: the "Task N" section up to the next heading of the same level, headings in code fences ignored).

## Budget presets

| Preset | maxRounds | maxAgents | Shape |
|---|---|---|---|
| `lean` | 1 | 12 | cannot-verify items go to the ruler (no checker); the progress checks fold into the gate (no progress agent); the script checks for new commits from git |
| `standard` | 1 | 18 | checker and progress checker as their own agents |
| `strict` | 2 | 24 | Opus implementer, ruler and re-reviewer, Opus high escalated fixer, the guarded ruler rule |

The reviewer is Opus medium in all three; agents are cheap one by one, so the presets cut agent count first. Precedence: `args.budget` > the tier's `budget` > `profile.budget` > `standard`. Roles: preset < `profile.roles` < tier `roles` < `args.roles`. A clean task costs 4 agents in every preset (implementer, verifyHead, reviewer, gate-0).

## The scriptPath rule

Always launch and nest with an **absolute** `scriptPath`. A relative path resolves against the session's cwd, not the parent script's folder (smoke 10-23-26 on 2.1.308: `C:\...\nest-child.js`, `C:/.../nest-child.js` and the cwd-relative `plugins/sdd-kit/smoke/nest-child.js` resolved; `./nest-child.js` and `nest-child.js` from the parent's folder did not), and a `cd` in the session moves that cwd (a queryModule wave stopped on it). The installer prints absolute paths, `sdd-kit.json` records them, and part 2's `sdd-wave` gets the absolute path of its `sdd-task` stamped at install. Backslashes and forward slashes both work. Scripts must be LF: the runtime refuses CR as a hidden control character, so the installer writes LF and `.gitattributes` pins it.

## Test

```bash
node plugins/sdd-kit/test/harness.mjs
```

Runs the workflow against stubbed agents (models, efforts, the no-remote rule and schemas on every call; no queryModule coupling in any prompt under the dotnet profile), plus the installer, the brief extractor and the args builder. `smoke/nest-parent.js` is a zero-agent smoke for the real runtime.
