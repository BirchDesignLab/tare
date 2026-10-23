# radar

**A zero-token watcher for git, the branch's PR and CI.** radar polls what the model polls today (`git status`, `gh pr view`, `gh run list`) on a timer, at no model tokens, shows it in the status entry, and tells the model only when something changed: a line beside the next prompt, a line on the next tool result mid-turn, or a turn of its own when watched CI finishes or a review lands while the session is idle. So after a push the model can end its turn instead of sleeping in a `gh pr checks` loop.

Why: on our history, status polls and sleep loops were ~6,000 calls, about $1,150 at list price (11% of main-thread spend), and held sessions for 39 hours (`node scripts/analysis/waste-census.mjs --detail "poll|sleep"`; baseline in `docs/handoffs/10-23-26-radar.md`).

## What you see

| Where | What |
|---|---|
| **Status entry** | `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed`; with no PR, `CI running 2m`, `CI passed` or `CI failed`; `PR #41 merged`. Git only: `master · clean`. |
| **Beside your next prompt** (the model reads it, you don't) | `radar, repo now: ... (the work tree changed since your last turn; the PR or CI changed).` Only when something changed: git while no turn ran (someone else's edits, a checkout), or the PR and CI at all. The first time radar finds a PR or runs, a one-time note: radar watches CI, so the model can end its turn instead of sleeping. |
| **On a tool result mid-turn** | What finished while the model worked: `radar: CI on PR #41 (feat/x at c81aad2) finished: 1 failed (test), 5 passed. First failure: <link>.` |
| **A turn of its own** | Only when the session is idle and something it watches finishes: checks or runs it saw running, a new comment or review by someone else, the PR merged or closed. Events 10 s apart make one turn; at most one wake-up per 2 minutes. The prompt asks the model to carry on if the work was waiting on it, else to say so in a line. |
| **Native notification** | The same news when you have been idle 5 minutes or more (`$.ui.notify`). Where none is sent (the desktop app has no surface for it; only your own Notification hooks see it), a toast with the same news instead. |
| **In-place answers** | The model's plain `git status` (any of `-s`, `-b`, `-sb`, `--porcelain[=v1\|v2]`) and `gh pr checks [<n>]` are answered from radar's copy without starting a shell; the model reads a note saying so. A pipe, a path, `--long`, `--watch` or any other flag runs the real command. After a `cd` in the shell radar stops answering until the engine resets the shell to the project. |

## Commands

| Command | Does |
|---|---|
| `/radar` | What radar sees: the repo line, when it last read git and the PR, whether gh is on, what waits to be told. |
| `/radar demo <id>` | Fires a surface with sample data, labelled `(demo)`: `notify` (a sample notification through the real path; the answer says `notify: sent via <channel>` or `notify: not sent (<reason>)`), `status` (a sample status entry, `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed (demo)`, for 2 minutes). Changes nothing radar watches and starts no turn. `demo off` clears it; `demo` alone lists the ids. |

## How it works

- **Polling** (`$.clock.every`, `$.process.run`, no shell): `git --no-optional-locks status --porcelain=v2 --branch` every 30 s during a turn, 60 s idle; `gh pr view --json ... --jq` (and `gh run list --branch <b> --commit <head>` when the branch has no PR) every 60 s while checks or runs are going, 3 minutes when quiet. After 30 idle minutes with nothing running: git every 5 minutes, gh every 10. A `git push` or `gh pr create` in a tool result brings the next gh read forward to 5 s.
- **gh is optional.** It is read only when the branch has an upstream. `gh api user` decides once per load: not installed or not signed in, radar watches git only. A repo whose remotes are not on GitHub: git only.
- **Only changes radar saw happen count.** A first read, a reload, or a new head is a baseline; a check finishing counts only if radar saw it running on the same head.
- **Cache-safe.** Everything the model is told goes in `prompt.submit` context or a tool result's context, after the cached prefix.
- `RADAR_GH` (environment) replaces the `gh` command: a gh outside PATH, or `scripts/fake-gh.mjs` for a live wake-up check without pushing (`scripts/live-wake.ps1`).
- `$.state` keeps whether the one-time note went out and what the model last heard, so a reload does not repeat them.

## Settings

| Setting | Default | |
|---|---|---|
| `gitSeconds` | 30 | git status interval during a turn (doubled while idle). |
| `ghSeconds` | 60 | PR and CI interval while something runs (tripled when quiet). |
| `wake` | on | Start a turn when watched things finish while the session is idle. |
| `answerInPlace` | on | Answer the model's plain `git status` and `gh pr checks`. |
| `awayMinutes` | 5 | Idle this long, news also raises a native notification. |

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install radar@generic-build-tools --scope user
```

lean-gate keeps a new mod off until it is turned on: `/lean on radar all`.

## Limits

- A wake-up turn reads the whole context once (one cached read of the session's prefix), so radar wakes only on news it watched start.
- CI failure detail is the failed checks' names and the first failure's link, not the failing tests (that needs the job log).
- In-place answers assume the shell is in the session's repo; nested repos under the project root are not told apart.
- Inline review comments count through their review (`gh pr view` lists reviews, not each inline comment).
- `gh pr checks --watch` and `gh run watch` still run; the one-time note asks the model not to.
