# Security

## What tare can do

tare runs inside Claude Code, on your machine, with your user's permissions. Only the features on at your level (or set `on`) register hooks; `/tare` lists them. Before installing, know that it:

- **Runs hooks on every session.** tare is a hooks module: code that runs at session start, on each prompt, before and after tool calls, and on a timer.
- **Can refuse or change tool calls.** lean-gate refuses MCP and Skill calls for extensions that are off, and hides the fleet skills while fleet-skills is off. tiering-guard sets or refuses a subagent's model and effort. papercut refuses shell commands that would fail, retries a missed Edit with line endings or whitespace relaxed, and adds one-line hints to tool results. radar answers a plain `git status` or `gh pr checks` from its own copy instead of running it. usage-meter's budget stop, when you set one, ends a turn. inbox-batcher holds messages between sessions and adds notes to a lane's message. turf adds a note to the result of an edit or shell command when another live session touched the path or a git command could take its work; it asks, or refuses when nobody can be asked, only if you set `turfEdits` or `turfGit` to `ask`. board refuses an Edit or Write to the files you list in `boardFiles` (none by default). fanout adds lines to Agent results, and refuses a subagent spawn past the caps `fanoutMaxConcurrent` and `fanoutMaxPerTurn`, which are 0 (off) until you set them. checks runs the commands you set after an Edit or Write, and adds a failure's last lines to its result. condense, once you set `condenseMode` to `on`, replaces the output of a long passing test, lint or build run with its first 5 and last 20 lines; the whole output is saved to a file. handoff's loop breaker, once you set `handoffLoopCompactions`, ends a turn after repeated automatic compactions. radar adds one line to the first Edit or Write on a file another worktree's branch changed.
- **Runs programs.** `git` (radar, shadow-undo, papercut, inbox-batcher, `/meter-report`, `/tare doctor`), `gh` (radar, `/meter-report`, `/tare doctor`), `az` with its azure-devops extension (radar and `/tare doctor`, on an Azure DevOps repo), `node` (`/meter backfill`, `/sdd install`, and at session start the background restamp of a user install stamped by another Tare version), and `node` or `powershell` to read the time zone. radar also runs `git worktree list`, `git diff --name-only` and `git status --porcelain` to compare branches, and turf `git rev-parse --show-toplevel` for the work tree. checks runs only the commands you wrote in `checksEdit` and `checksDone`, as an argument vector with no shell, in your session's folder; Tare detects and runs nothing of its own. shadow-undo writes commits to hidden refs (`refs/gbt/snap/...`) in your repository's own `.git` and restores files only after you confirm; it never writes your index, HEAD, branch or stash.
- **Makes model calls through Claude Code**, priced in usage-meter's ledger: tiering-guard sends a dispatch's description and the head of its prompt to Haiku to route it; usage-meter's cache ping forks the session's own transcript when you press **Keep warm** (or on its own if you set the keeper to auto); `/meter ask` sends a summary of your ledgers to Haiku; handoff sends the session's transcript to write a handoff.
- **Starts turns you did not type.** radar starts a wake-up turn in a session with a stake when its PR or CI has news, and inbox-batcher starts a digest turn in a manager session when held messages are due. checks' done gate starts a follow-up turn when a turn that edited ends and your `checksDone` command fails, at most `checksDoneRetries` (1) per prompt you type; it is off until you set `checksDone`. Each is an ordinary turn of that session, on its model and at its price, and lands in the ledger. `radarWake` off, `/inbox off`, an empty `checksDone` and `checksDoneRetries` 0 stop them.

The fleet skills run no code. The sdd workflows start subagents that run the commands in your repo's profile.

## What stays local

tare runs no server, phones home to no one and sends no telemetry. What it records is in files:

| What | Where |
|---|---|
| usage-meter's ledger, one file per session, and its reports | `<Claude config dir>/usage-meter/<YYYY-MM>/`, reports in `<ledger folder>/reports` (both settable) |
| papercut's hint ledger | `<Claude config dir>/coach/<YYYY-MM>/` |
| handoff's saved compaction spans | `<Claude config dir>/handoff/compactions/<session id>/` |
| handoff files | your repo's `docs/handoffs/` (settable) |
| sessions' presence files, one per session: id, times, folder, work tree, branch, turn state, context size, radar's PR and CI, a saved handoff's path, the paths turf saw this session write (the newest 300); with `sessionsPrompts` on (off by default), also the first prompt, the last prompt and the last answer in plain text | `<Claude config dir>/tare/sessions/<YYYY-MM>/<session id>.json`, not pruned |
| board posts, plain text, one file per session | `<Claude config dir>/tare/board/<repo key>/<session id>.jsonl`, not pruned |
| handoff's rulings, as you typed them with `/rule` | `<Claude config dir>/tare/rulings/<session id>.json` |
| fanout's ledger: the time, agent type and size of each report; no text | `<Claude config dir>/tare/fanout/<YYYY-MM>/<session id>.json` |
| condense's full outputs of the runs it cut: the command, then stdout and stderr | `<Claude config dir>/tare/condense/<session id>/<n>.txt`, not pruned |
| `/tare check` results, when you write them | `<Claude config dir>/tare/` |
| the sdd workflows, after `/sdd install` | `<Claude config dir>/workflows/`, and the manifest `~/.claude/sdd/kit.json` |
| the sdd workflows, after `/sdd install repo` | your repo's `.claude/sdd-kit/`, kept out of git |
| shadow-undo snapshots | hidden refs in the repository's `.git`, pruned at session end |
| settings | Claude Code's own settings, under tare's options |
| state (lean-gate's choices, learned cache TTL, check results, ...) | Claude Code's per-plugin store, `<Claude config dir>/plugins/store/` |

`<Claude config dir>` is `CLAUDE_CONFIG_DIR` when set, else `~/.claude`. A ledger holds token counts, prices, model names, repo and branch names, subagent descriptions and timings; not prompts, replies or code. handoff's files and compaction spans do hold conversation text: keep `docs/handoffs/` out of a public repo if your sessions are private. So do the presence files with `sessionsPrompts` on, board posts, rulings and condense's saved outputs (test output can name paths and print data). usage-meter's ledger also keeps readings of the 5h and 7d limits and spend per 5 minutes, for the forecast (`usageMeterForecast` off writes none).

At its first session tare reads the store files of the standalone lean-gate and usage-meter plugins, if they are still installed, to carry their settings over. It never changes or deletes them.

**Known limitation.** A shell result that condense has cut loses its read-only flag (Claude Code sets it only on its own results, never on a hook's), so radar counts that call as a write; the runs condense cuts (tests, lints, builds) are rarely held read-only in the first place.

## Reporting a vulnerability

Please report privately through GitHub's private vulnerability reporting: on this repository, open **Security**, then **Report a vulnerability**. Do not open a public issue for a security problem.

Include the tare version (`/tare doctor` prints it), the feature, what you did, what happened, and what you expected. Replies come on the report itself, not in public.

## Supported versions

Fixes land on the latest version of tare. Update with `claude plugin marketplace update tare`, then `claude plugin update tare@tare`.
