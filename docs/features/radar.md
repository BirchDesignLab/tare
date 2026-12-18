<img src="assets/radar/banner.svg" alt="radar, flow level">

[Tare](../../README.md) › [docs](../README.md) › flow › radar · [next: turf →](turf.md)

**Git, the PR and CI, watched with no model tokens, so Claude ends its turn instead of polling.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | on at flow and above | `radar`: `auto` · `on` · `off` | `/radar` |

<img src="assets/radar/demo.svg" alt="After a push, radar's segment of Tare's status entry counts PR checks from 0 of 6 to 5 of 6 while the session sits idle, then a turn of its own starts with the line that CI finished." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Status segment | Its part of Tare's one status entry: `3 dirty · PR #41 checks 4/6 3m · 1 failed` and then `feat/x +2 -1` (two segments: the state leads, so a narrow footer keeps it), and a short summary for each watched lane, such as `lane/y PR #52 checks 0/1` |
| Line beside your next prompt | For the model, only when something changed: `radar, repo now: feat/x · clean · PR #41 merged · lane/y CI running.` |
| Line on a tool result | What finished while the model worked: `CI on PR #41 (feat/x at c81aad2) finished: 1 failed (test), 5 passed.` |
| Turn of its own | Only in the session with a stake (it pushed, opened the PR, or ran `/radar watch`): when idle and watched CI finishes or a review lands; at most one per 2 minutes. Never for a merge. |
| In-place answers | The model's plain `git status` and `gh pr checks 41` answered from radar's copy, no shell started. |
| Overlap line on an Edit or Write | The first time this session edits a file another worktree's branch also changed: `radar: src/parser.ts is also changed on feat/y (worktree C:/git/demo-y), against origin/HEAD. radar compares file names only, not hunks: look at that change before building on this file.` Once per file per session. |
| Sessions pane | With the sessions feature on, the PR number and how its checks stand (`running`, `passed`, `failed`, how many failed) go into this session's presence file whenever radar's view of them changes. |

## What it saves

Not measured yet. Running [`node scripts/analysis/waste-census.mjs --detail "poll|sleep"`](../../scripts/analysis/waste-census.mjs) (from the repository root) over a month of transcripts before and after turning it on would measure it: it counts the status polls and sleep loops radar is built to replace, and their price.

## Turn it on

It comes with Tare; there is nothing separate to install. It is in the flow level: `/tare level flow` turns it on with the rest of that level, or set `radar` to `on` to have it at any level. `gh`, signed in, adds the PR and CI on GitHub; on Azure DevOps, `az` with its azure-devops extension does (see Providers). Without either, radar watches git only.

## Providers

| Remote | Read with | Signed in by |
|---|---|---|
| GitHub (anything that is not Azure DevOps) | `gh` | `gh auth login` |
| Azure DevOps: `dev.azure.com/<org>/<project>/_git/<repo>`, `<org>.visualstudio.com/...`, `ssh.dev.azure.com:v3/...`, `vs-ssh.visualstudio.com:v3/...` | `az` with the `azure-devops` extension | `az login`, `az devops login`, or a personal access token in `AZURE_DEVOPS_EXT_PAT` (az reads it itself; radar never reads, logs or stores a token) |

With `radarProvider` set to `auto`, radar checks the tracked remote URL first. An Azure DevOps URL selects `az` even when `gh` works. Otherwise `gh` checks the checkout. The `azure` setting skips `gh` entirely. The `off` setting watches git only. Every `az` call that needs repository coordinates gets them from the remote.

What maps to what on Azure DevOps:

| radar | Azure DevOps (az command) |
|---|---|
| The branch's PR: number, title, draft, link | The active PR from `refs/heads/<branch>` (`az repos pr list --source-branch ... --status active`); the web link is built from the remote. When it leaves the active list, `az repos pr show --id` says merged (completed) or closed (abandoned). |
| Checks: counts, failures, first failure's link | Build-validation and status policies (`az repos pr policy list --id`): approved pass, rejected or broken fail, queued or running pending, notApplicable skipped; the link is the build's results page. A merge with conflicts shows as a failed `merge (conflicts)` check. |
| Approved / changes requested | Reviewer votes (10 approved, 5 approved with suggestions, -5 waiting for the author, -10 rejected) and the reviewer policies. Reviewer policies are not counted as checks, so "CI finished" is not held back until someone votes. |
| New reviews and comments | The PR's threads (`az devops invoke --area git --resource pullRequestThreads`): human comments, and votes from the system's vote threads; other system threads (merge attempts, pushes, reviewer changes) and your own are skipped. |
| CI runs while there is no PR | `az pipelines runs list --branch refs/heads/<branch>`, keeping the runs on HEAD (status notStarted/inProgress/completed; result succeeded, failed, canceled; partiallySucceeded counts as a failure). |

az starts slowly (often 1 to 3 seconds a call), so Azure DevOps is read no more often than every 60 seconds, the policies and threads side by side, with a 60-second timeout per call. The off-reason in `/radar` says which part is missing: `az not found`, `azure-devops extension missing`, or `az not signed in to <org>`. A sign-in check that gets no answer or fails for a reason az does not name (a network error) is not final: `/radar` says `az not reached yet (<why>); retrying`, and it is tried again on the same backoff as gh's.

Built against Microsoft's documented az commands and REST response shapes and a stand-in (`tare/scripts/radar/fake-az.mjs`); not yet run against a live organization.

## Commands

| Command | Does |
|---|---|
| `/radar` | What radar sees: the repo line, when it last read git and the PR, whether gh (or az, with the Azure DevOps org and project) is on, what waits to be told, the stake (branches, PRs, commits, when it lapses) or that there is none, and how many files changed here are also changed in another worktree. |
| `/radar watch` | Stakes the current branch, so its CI and reviews can start a turn here, for `radarStakeHours`. For a branch someone else pushed, or a session that should keep watching. |
| `/radar watch off` | Drops the stake: no turn of its own and no notification here; news waits for the next prompt. |
| `/radar demo notify` | Sends a sample notification through the real path and says how it went: `notify: sent via <channel>` or `not sent (<reason>)`. |
| `/radar demo status` | Shows a sample status segment marked `(demo)` for 2 minutes. |
| `/radar demo off` | Clears the demo. `/radar demo` alone lists the ids. |

A demo changes nothing radar watches and starts no turn.

<details><summary><b>Settings</b></summary>

In `/config`, under tare. The rows show while radar is on.

| Option | Default | What it does |
|---|---|---|
| `radar` | `auto` | `auto` follows the level (on from flow); `on` or `off` whatever the level |
| `radarGitSeconds` | `30` | git status interval while a turn runs; doubled while idle (5 seconds at least) |
| `radarGhSeconds` | `60` | PR and CI interval while checks or runs are going; tripled when quiet (20 seconds at least on GitHub, 60 on Azure DevOps) |
| `radarProvider` | `auto` | Where the PR and CI come from: `auto` (GitHub, or Azure DevOps when the remote is there), `github`, `azure`, or `off` (git only) |
| `radarWake` | `true` | Start a turn when watched CI finishes or a review lands while the session is idle; only in the session with a stake |
| `radarStakeHours` | `4` | How long a push, a PR the session opened, a commit or `/radar watch` keeps the stake (a quarter of an hour at least) |
| `radarWakeIdleMinutes` | `60` | No turn of its own once you have been away this long since your last prompt (5 at least) |
| `radarWakeContextK` | `150` | No turn of its own while the context is over this many thousand tokens (20 at least) |
| `radarAnswerInPlace` | `true` | Answer the model's plain `git status` and `gh pr checks` (on Azure DevOps, its plain `az` polls) from radar's copy |
| `radarAwayMinutes` | `5` | Idle this long, news on the stake also raises a native notification |
| `radarOverlap` | `true` | Read the repo's other worktrees every 10 minutes and add one line to the first Edit or Write on a file one of them changed; `false` reads nothing and says nothing |
| `radarOverlapBase` | empty | What the other branches are compared against; empty: `origin/HEAD`, else `main`, else `master` (none found: overlap stays quiet) |

`RADAR_GH` (environment) replaces the `gh` command: a gh outside PATH, or a stand-in for a live wake-up check without pushing (`tare/scripts/radar/` holds one, `fake-gh.mjs`, and the check, `live-wake.ps1`; run `/radar watch` in that session first, since nothing was pushed).

`RADAR_AZ` (environment) does the same for `az`: an az outside PATH, or the stand-in `tare/scripts/radar/fake-az.mjs` (with `radarProvider` set to `azure`; run `/radar watch`, edit its state file while the session idles, flip a policy from `running` to `rejected`, and radar should start a turn). Without it radar starts `az`, then `az.cmd` once if that does not start (Windows).

</details>

<details><summary><b>How it works</b></summary>

**Polling** uses `$.clock.every` and `$.process.run`, no shell and no model:
- `git --no-optional-locks status --porcelain=v2 --branch` every `radarGitSeconds` during a turn, twice that idle.
- `gh pr view --json ...`, and `gh run list --branch <b> --commit <head>` when the branch has no PR, every `radarGhSeconds` while checks or runs are going, three times that when quiet.
- After 30 idle minutes with nothing running: git every 5 minutes, gh every 10.
- A push or a new PR made by a tool call brings the next gh read forward to 5 seconds.

**gh is optional.** The folder's branch needs an upstream. A pushed lane can still be watched when the folder has no upstream or has a detached HEAD. `gh api user` decides: not installed or not signed in, radar watches git only for this load. A check that fails for a passing reason (offline, no answer within 20 seconds) is tried again, a minute later and then twice as long each time up to 30 minutes, and `/radar` says `gh not reached yet (<why>); retrying` meanwhile. A repo whose remotes are not on GitHub: git only.

**Only changes radar saw happen count.** A first read, a reload or a new head is a baseline; a check finishing counts only if radar saw it running on the same head.

**The stake.** A push stakes its branch. Creating, marking ready or reopening a PR stakes its number and head. Radar uses `--head` or the branch pushed by the same command. Otherwise it looks up the PR number on GitHub. A PR alone never stakes `main` or `master`. Creating a PR with `az repos pr create` stakes the current branch. A commit stakes its SHA wherever CI runs on it (at least seven characters for a short SHA). `/radar watch` stakes the current branch.

Radar keeps up to four branches, dropping the oldest when a fifth arrives. The stake lasts `radarStakeHours` from the latest activity that gave it a stake. A merge or close retires that branch and PR, including when this session did it. Radar leaves its own merge or close out of the news. A deleted local branch with no PR also drops out. `/radar watch off` drops the entire stake.

**Other worktrees.** A session managing several lanes can stay on `main`. Each watched lane gets its own PR and CI history, shown in `/radar`, the status segment and the next “repo now” line. Radar reads the due branches together with one `git for-each-ref`. It uses the push destination or the branch's tracking configuration, falling back to `origin`. CI runs are matched to the remote-tracking commit when available, otherwise the local head.

For a GitHub lane radar passes the repository to `gh` explicitly. It checks up to five PRs by head name, verifies a named fork owner, prefers an open PR and accepts a closed or merged PR only at the pushed commit. Without a PR it reads runs instead. Azure lanes on the checkout's Azure remote use the same PR, policy, thread and pipeline reads as the checkout. A failed read keeps the last good snapshot. Each consecutive failure doubles that lane's retry interval up to ten minutes. A success restores the usual cadence.

**What the model hears**:
- Beside your next prompt, only when something changed: git while no turn ran (someone else's edits, a checkout), or the PR and CI at all. When the prompt carries a line of news, the "repo now" line comes only if git moved too. The first time radar finds a PR or a run in a session with a stake, a one-time note says radar watches CI, so the model can end its turn instead of sleeping; a session without a stake does not get it until it gains one.
- News on `main` or `master` for a push this session did not make (a merge fast-forwarded it, someone else pushed) is not added to the prompt, neither as an event nor as the "repo now" line; the status still shows it. A merged or closed PR still is, and so is news on a branch, PR or commit the session pushed, opened or watches.
- On the next tool result mid-turn: what finished, with the failed checks' names and the first failure's link.
- A turn of its own, in the session with a stake, when it is idle: checks or runs it saw running finish, or a new comment or review by someone else, on the staked branch, PR or commit. A PR merged or closed never starts one, nor do comments from bot accounts alone; they go beside the next prompt, under the login with `[bot]` added (github-actions[bot]). GitHub says which accounts are bots: `gh pr view` names a bot by its bare login, so the first time radar meets an author it asks the PR's comment and review authors' types in one `gh api graphql` call and keeps the answer by login. If that call fails the author counts as a person until it works. No wake-up once you have been away `radarWakeIdleMinutes` since your last prompt, nor while the context is over `radarWakeContextK` thousand tokens (a context radar cannot read counts as under). A wake-up turn's own end does not count as you being there. Events 10 seconds apart make one turn; at most one wake-up per 2 minutes. The prompt asks the model to carry on if the work was waiting on it, else to say so in a line.
- A session without a stake gets no turn and no notification: the news waits for its next prompt or tool result.
- Everything goes in prompt context or a tool result's context, after the cached prefix, so the prompt cache stays intact.

**The status segment** comes after the usage-meter's limits in Tare's one status entry, so a footer that cuts a long entry keeps it: the state (dirty, conflicts, PR and CI) first, the branch after it, then the meter's cost figures.

**Native notification**: news on the stake when you have been idle `radarAwayMinutes` or more (`$.ui.notify`), in the session with a stake only, so several open sessions do not each send one. Where none is sent, a toast carries it instead.

**In-place answers**: plain `git status` (with any of `-s`, `--short`, `-b`, `--branch`, `-sb`, `--porcelain[=v1|v2]`) and `gh pr checks [<n>]`. On Azure DevOps: `az repos pr policy list --id <n>`, `az repos pr show --id <n>`, `az repos pr list --source-branch <branch> [--status active]`, `az pipelines runs list --branch <branch> [--top <n>]` and `az pipelines runs show --id <n>`, with at most `--org`/`--project`/`--repository` naming radar's own repo and `-o json`, answered with az's own JSON as radar last read it. The model reads a note saying the output came from radar. `git status` is never answered from a read that started before the session's last write: radar waits for a read already under way, and if that one is older than the write the real command runs. A pipe, a path, `--long`, `--watch` or any other flag runs the real command. After a `cd` in the shell radar stops answering until the engine resets the shell to the project. A subagent's call always runs: it may work in a worktree of its own. An answered call never reaches the features after radar (shadow-undo, papercut), which is fine for a read.

**Branch overlap**: a minute after the start and then at most every 10 minutes, on radar's git tick and in the background (the tick does not wait for it): `git worktree list --porcelain`; for up to 12 other worktrees on a branch, `git diff --name-only <base>...<branch>` and `git status --porcelain -z` (their uncommitted names, both sides of a rename); the same for this worktree, for `/radar`'s count. Every git call has 5 seconds; one that fails or times out leaves the last read standing, and an Edit never waits on git: it only looks the file up in what was last read. The line goes on the edit's result (a subagent's too, to whoever made it), never beside a prompt, and costs no tokens beyond itself. Files told of are kept in `$.state` (`radarOverlapTold`), so a reload does not repeat them; a `/clear` starts the list over.

**State**: `$.state` keeps whether the one-time note went out and what the model last heard, so a reload does not repeat them, and the session's stake (`stake`: branches, PRs, commits, when it lapses, what gave it), so a reload keeps it. A `/clear` (handoff's Start fresh runs one) keeps the watch going; the stake, the news waiting to be told and what the model heard belong to the old conversation and are dropped, so the new one hears the repo line beside its first prompt and has no stake until it gains one.

</details>

<details><summary><b>Limits</b></summary>

- A wake-up turn reads the whole context once (one cached read of the session's prefix, or a full write when the cache has gone cold), so radar wakes only the session with a stake, only on news it watched start, and not past the idle and context ceilings.
- The stake is per session and knows nothing of other sessions: two sessions that both pushed the branch both wake. A branch pushed from a terminal outside any session gives no session a stake until one runs `/radar watch` (or made the commit CI runs on).
- Radar uses its last git read when the engine supplies an empty push branch; a PR made with `az repos pr create` stakes the branch, not the PR number.
- CI failure detail is the failed checks' names and the first failure's link, not the failing tests (that needs the job log).
- In-place answers assume the shell is in the session's repo; nested repos under the project root are not told apart.
- Inline review comments count through their review (`gh pr view` lists reviews, not each inline comment).
- `gh pr checks --watch` and `gh run watch` still run; the one-time note asks the model not to use them.
- Azure DevOps is built against Microsoft's documented output and a stand-in; not yet run against a live organization. Who is signed in comes from `_apis/connectionData` through `az devops invoke`, which the public REST reference does not list: if it fails, your own comments count as news. On-premises Azure DevOps Server URLs are not detected.
- Desktop app: not yet checked by eye (`/tare check` walks the status segment and `/radar`). `$.ui.notify` reaches no surface there (only your own Notification hooks see it), so a toast stands in. The app's own PR and CI monitor overlaps radar's PR watch.
- Branch overlap sees file names only, never hunks: an overlap is a prompt to look, not a conflict, and two edits to different parts of one file both raise it. Branches with no worktree are skipped, as are detached and missing worktrees and any past the twelfth. A branch changed after the last read is seen up to 10 minutes late. Names compare without case (right for Windows, loose on a case-sensitive disk).
- VS Code draws no mod UI.

</details>

---
<sub>← <a href="feedback.md">feedback</a> &nbsp;·&nbsp; <b>flow</b>: <b>radar</b> · <a href="turf.md">turf</a> · <a href="fanout.md">fanout</a> · <a href="papercut.md">papercut</a> · <a href="checks.md">checks</a> · <a href="shadow-undo.md">shadow-undo</a> · <a href="condense.md">condense</a> · <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <a href="turf.md">turf</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
