# tare sdd: controller card

One page for the session that launches the workflows. `<kit>` below is the `sdd` folder of the installed tare plugin; `/sdd install` installs once for every repo (`/sdd install repo [profile]` for one repo only) and `/sdd status` shows what is installed.

## Before a launch

- Profile: `~/.claude/sdd/profiles/<repo folder>.json` (copy `profiles/ts-pnpm.json` or `profiles/dotnet.json`). Install once: `/sdd install` (`node <kit>/scripts/install.mjs --user`) writes the workflows to `<config dir>/workflows/`; launch by name. Start a new session after it: a running one does not list them. A profile change needs no reinstall. Per repo instead: `/sdd install repo` (`install.mjs --for <repo>`) writes `<repo>/.claude/sdd-kit/` (git-excluded) and prints absolute script paths; use them as printed. A repo install wins where present.
- The controller session runs in the repo, or has it added as a folder: Workflow loads a script only from the session's folders.
- The task's branch is checked out, the tree is clean, nothing else edits the repo while a run is active.
- Say the role plan and the worst-case agent count before you launch (cheap roles count too). `maxAgents` caps one task, never a wave: a wave's worst case is the sum of its tasks' caps plus one verifyHead between each two tasks (three `standard` tasks: 3 × 18 + 2 = 56), and each `budget` answer raises the stopped task's cap by its preset's `maxAgents` again.

## Launch

| What | Build the args | Launch |
|---|---|---|
| One task | `node <kit>/scripts/sdd-args.mjs build --plan <plan> --task 3 --repo .` | `Workflow({ name: "sdd-task", args: <args file> })` (repo install: `scriptPath: "<abs>/sdd-task.js"`) |
| A wave (tasks in order) | same, `--task 3,4,5 --wave w2` | `Workflow({ name: "sdd-wave", args: <wave args file> })` (repo install: `scriptPath: "<abs>/sdd-wave.js"`) |
| Branch review | write by hand: `base` (merge-base), `head`, `repoDir`, `branch`, `workDir`, `scratchRoot` (in the repo, under `node_modules/.sdd-scratch/`, which a bare test run skips), `runLabel`, `planPath`; on a user install `args.profile` is the output of `node <kit>/scripts/sdd-args.mjs profile --repo .` | `Workflow({ name: "branch-review", args })` (repo install: `scriptPath: "<abs>/branch-review.js"`) |

Add `--budget lean|standard|strict` or `--tier <name>` when the task needs it. Keep the args file: a resume needs the same args. Each plan and repo gets its own work folder; two runs of one plan side by side need their own `--label` each (`--force` is for a fresh run of the same label, never while it runs).

## Read the result

- `complete` / `approve`: append the ledger lines (`node <kit>/scripts/append-ledger.mjs <result file> <ledger>`); for a review with an artifact, commit it.
- `parked`: rule on each `parked` item yourself, record the rulings in the ledger, then go on (for a wave: a new `sdd-wave` with `base: head` and `carried` from the result). A parked finding with `origin: "older"` is a critical or important defect older than the wave: the task did not cause it and did not fix it. Fix it in a task of its own, or file it, before the branch ships; never record it as a minor.
- `stopped`: answer it (below). `minorsOnly` (review): file the minors, run the review again fresh.
- Check a "complete" against git (`git log`, `git status`) before you report it.

## Answer a stop

Re-run with `resumeFromRunId`, the **same args**, and one more `answers` entry (append, never replace):

```
answers: [{ at: "<the returned stopped value, or stopPoint for a precondition>", text: "...",
            decisions: [{ item: "<id>", decision: "fix" | "stands" | "verified", reason: "...", fixInstruction: "..." }] }]
```

In a wave: `answers: { "<stoppedTask>": [ ... ] }`. `budget` stops: `{ at: "budget", text: "go on" }` raises the cap once. A precondition stop: fix the repo first, then answer `precondition:<label>`. Text goes to exactly one agent, so earlier calls replay from cache.

## Resume after a pause, a kill or a script edit

`Workflow({ scriptPath: "<same abs path>", args: <same args>, resumeFromRunId: "<runId>" })`. Completed calls with an unchanged prompt replay from cache.

## Fallbacks

- "Workflow script file not found": the path was relative or the kit moved; use the absolute path `install.mjs` printed.
- "scriptPath must be a script path this tool returned, or a file you can already read": the kit is outside the session's folders (an old `~/.claude/sdd/<name>/workflows` install); re-run `install.mjs --for <repo>` and launch from the repo.
- "hidden control characters" or CRLF: re-run `install.mjs` (it writes LF); with `--repo` it also pins LF in `.gitattributes`.
- A thrown argument error before any agent: fix the args, start fresh (no `resumeFromRunId`).
- `precondition:verifyHead`: git did not confirm a head or the commit list, or the task range `base..HEAD` holds a commit none of the task's agents reported (another session, a manager or a lane in the wrong worktree committed in this checkout, under or on top of the task's own). The problem names each sha, its subject and where it sits. Nothing is reset or rebased. Check `git log <base>..HEAD`, then answer at `precondition:verifyHead`: text `keep` adopts them as the task's own (HEAD is re-read once; they are reviewed and gated with it and returned in `commits` marked "foreign, kept"); text `abort` ends the run with `stopped: "aborted"` and the shas. To drop them first, reset them away yourself, then answer `keep`. The check runs after the implementer and after every fix round over the whole range, so a commit that landed between stages is caught at the next one; the gates, checker and ruler check HEAD. Commits you make by hand to clear a `committer` stop are adopted. From a wave: a stray beneath a task is caught by that task; one between tasks stops the wave: start a fresh `sdd-wave` with `base: HEAD` and `carried`.
- Workflows disabled or failing at the runtime: run the brief by hand (one implementer subagent with the brief file, then one reviewer), same rules: no push, no PR, shas only from git.
- Never hand-write a review artifact, never edit a running task's branch, never push from a workflow.
