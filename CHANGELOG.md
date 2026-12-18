# Changelog

All notable changes to this repository. From 1.0.0 there is one plugin, `tare`, versioned in `tare/.claude-plugin/plugin.json`. Entries before it list the versions of the twelve separate plugins it replaced. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.7.26] 2026-12-18: checks start npx on Windows, the demos match the footer

### Fixed

- #80: a `checks` rule such as `["npx", "eslint", "{file}"]` could not start on Windows: Node finds no `npx` (ENOENT) and refuses `npx.cmd` (EINVAL), because a `.cmd` needs a shell. On Windows the runner now starts a script head through `cmd /d /c`: a bare `npx`, `npm`, `pnpm`, `yarn`, `tsc`, `eslint` or `prettier`, or any program named `*.cmd` or `*.bat`. A `.exe`, a path to one, and every other platform are unchanged. Arguments are made safe for cmd: `& ^ ( ) | < > % !` are escaped, a file name with spaces is quoted by the process API, and an argument with a double quote or line break (or spaces with a `%` or `!`) is not run and says so in the check's note. The edit check and the done gate both use it.
- #83: the demo SVGs under `assets/demo/` and `docs/features/assets/` showed the footer from before 1.7.19. They now show the limits first, then radar's state and branch, then `session` and the month, then the agent mix (`sonnet×2`) and `6 off · 4.1k kept`, with the context left to the band and the cache clock beside the prompt. The Check pane's text for the footer says the same.

## [1.7.25] 2026-12-18: Feedback signals, written on your machine

### Added

- **feedback**, a core feature (`feedback` overrides it: `auto`, `on`, `off`). Tare writes what went wrong in a session as small JSON lines under `<config>/tare/feedback/<YYYY-MM>/` (`docs/feedback-format.md`, format v1): papercut's edit rescues, shell-guard refusals and loop-breaker trips (`papercut:<rule>`), a Keep warm that did not hold (`keeper:nothing-to-fork`, `missed`, `busy`, `error`), a rebuild of $0.50 or more after a resume, a lapsed TTL or a model switch (`cache:resume`, `ttl`, `model-switch`), a refused Compact (`toast:compact-refused`), each compaction (`compaction`) and each denied tool call (`permission:denied`, where Claude Code raises it). Nothing is sent anywhere, and no command, path or file content goes in a record. `/gripe <words>` notes a complaint (the first 200 characters, kept locally) and says `Noted.`. Off, no feature writes a record.
- **The feedback digest**, `node scripts/feedback/digest.mjs`. It reads tare's records (and Centimanus's, from the folders listed under `dirs` in `<config>/tare/feedback.json`), plus memories of `type: feedback`. It groups them by signature and compares with the last run, then writes a local report and an issue draft for each group that crosses the threshold. A client repo's name shows as `private-<n>` unless it is on your `public` list. A fixed issue's `fixed-in:` or `fixed-at:` line is checked against later records. Nothing reaches GitHub until you run `--file <signature>`, which files that draft and adds it to the board.

## [1.7.24] 2026-12-18: Compact runs at idle, and fills the box when background work holds the queue

### Fixed

- **Compact** (the band button and the alarm's Compact) spun, then only said `Queued`, when it did nothing until your next message. The engine drains a queued `/compact` at idle but holds it while background work (an agent or shell) is running, and the button now follows that (#29):
  - Nothing running: it queues `/compact` and returns. `Compacting…`, then `Compacted.` or `Compact refused: <why>`; `Queued: /compact runs when the session is free.` if it has not run after 5 seconds.
  - Background work running: it puts `/compact` in the prompt box and toasts `Press Enter to compact (background work is running).` (`Type /compact to compact.` where the box cannot be filled; `Type /compact to compact (your draft is kept).` when the box holds text, which is no longer replaced). Your Enter runs it at once, as a typed command.
  - "Compact first" holds your prompt while a turn is about to run, so it always fills `/compact`. It cannot also put your prompt back in the box, so its held-back message carries the prompt: press Enter on `/compact`, then send it again.
  - One press takes one path, so nothing compacts twice.

## [1.7.23] 2026-12-18: Keep warm can be pressed again, Start fresh no longer waits on /clear

### Fixed

- **Keep warm** after a failed ping (an error, a miss, nothing to fork) stopped for the rest of the idle gap, and the band had no button to press it again. Now:
  - A ping that failed or missed the cache stops that Keep warm, and the band says so: `Keep warm stopped · the ping failed · Keep warm · $0.09 · Let it cool` (or `the ping missed the cache`). Pressing **Keep warm** again is a new hold and gets one fresh try; **Let it cool** ends it. The auto policy still stops for the gap.
  - Where there is nothing to fork, retrying is pointless until you send a message, so the press says so at once and sends nothing: `Can't keep warm: nothing to fork until you send a message`. The band row stays until your next call.
- **Start fresh** in the handoff pane waited on `/clear`, which the engine holds until your next message (the same queue as the Compact button), so at idle it likely hung and never filled the prompt, and whatever you typed next would have run under it. It no longer runs `/clear` at all: it puts `/clear` in the prompt box and toasts `Press Enter to clear; the handoff prompt fills after.` (`Type /clear; the handoff prompt fills after.` where the box cannot be filled). Your Enter runs it as a typed command, and the resume prompt goes in the box once the session has started again from that clear, not before: a fill made first would not survive it. A wait no clear answers within 10 minutes is dropped.
- Leftovers from the 1.7.19 and 1.7.20 reviews: the generated band block in `register.tsx` sits at the indent of the hook around it; the footer forgets the beside-cell and band memory when the plugin reloads; and when one band alarm swaps for another of the other kind (over the line for cooling) the footer follows at once, not at the next tick.

### Changed

- `node scripts/test/changed.mjs` no longer counts a release bump: a diff of `tare/hooks/catalog.ts` or `tare/.claude-plugin/plugin.json` that only changes the version line selects nothing (it selected about 1000 tests in 48 files, close to the full suite).

## [1.7.22] 2026-12-18: Keep warm says what it did

### Fixed

- Pressing **Keep warm** showed nothing, and a ping that never ran or failed left no trace (an owner pressed it on a cooling session, waited, and had to prompt it by hand). Now:
  - The press says what happens next: `Keeping warm: pinging now (~$0.09).`, `Keeping warm: a ping at 13:47 (~$0.09), up to 12.`, or why it cannot: `Can't keep warm: cache TTL unknown`. Another session's Keep warm says its keeper picks it up.
  - Each ping for a Keep warm says how it went: `Kept warm ($0.09).`, `Ping missed the cache.`, `Couldn't keep warm: nothing to fork (an app restart or resume leaves no snapshot). Send a message to warm it.`, or `Couldn't keep warm: <error>.` Pings the keeper sends on its own policy stay quiet unless they fail.
  - A ping that is due while a turn is running is no longer dropped without a word: `Couldn't keep warm: a turn is running. It pings when the turn ends.`
  - The last ping's outcome stays on the session and shows in the Meter (`last ping 12:49 nothing to fork`); the next tick no longer erases it.
- While a cache is kept, the clock beside the prompt says `kept 52m` in place of `cache 52m`; the footer drops `cache ... kept` while that clock is drawn, so `kept` had gone from view.

## [1.7.21] 2026-12-18: the Compact button no longer spins at idle

### Fixed

- Pressing the band's **Compact** in an idle session showed a spinner and nothing ran: the engine holds a queued `/compact` until your next message, and the button waited on it. It now returns at once with a toast, `Queued: /compact runs with your next message.`, in place of `Sent /compact.`. When the compaction does run, `Compacted.` or `Compact refused: <why>` is still said (an ask unanswered after 10 minutes is dropped). Nothing at idle runs a queued command, so send any message, or type `/compact`, to run it now.

## [1.7.20] 2026-12-18: nothing said twice, no radar noise after a merge

### Changed

- The cache countdown and the per-call price were in the footer and beside the prompt. While the cache clock is drawn beside the prompt, the footer leaves out `cache 58m` and `$0.08/call`: `5h 41% · 7d 19% · 1 dirty · CI passed · master · $0.08/call · session $62.2 · Dec $2,640 · cache 58m` is now `5h 41% · 7d 19% · 1 dirty · CI passed · master · session $62.2 · Dec $2,640`, and the cell beside the prompt says the countdown and the next call's price.
  - Where the cell cannot draw (a narrow window, a terminal without client views, no cache TTL or call known yet) the footer keeps both. While a turn runs the cell is blank by design and the footer keeps what it last had, so it does not flicker.
- radar no longer adds CI or review news on `main` or `master` to your next prompt when this session did not push it (a merge fast-forwarded the branch, someone else pushed): `radar: CI on master (ca92a48) finished: 1 passed.` cost context and told the model nothing to act on. The footer still shows it, a PR merged or closed still reaches the model, and news on a branch, PR or commit this session pushed, opened or watches (`radar: CI on PR #73 ... finished`) works as before.

## [1.7.19] 2026-12-18: the footer and band at side-by-side widths

### Changed

- Side by side, a desktop pane is 490 to 650 px wide and the footer showed only `tare 294k ctx · $0.08/c…`: the shared 5h and 7d limits, CI and dirty state never appeared, and the context was said twice.
  - The status entry now reads by what matters when it is cut: the 5h and 7d limits, then radar's state (dirty, conflicts, PR and CI), then the branch, then the cost figures and the rest. `5h 41% · 7d 19% · 1 dirty · CI passed · master · $0.08/call · session $62.2 · Dec $2,640 · cache 58m · sonnet×2 · 13 off · 4.4k kept`.
  - Behind it, a feature may set more than one status segment: `status($, ctx, text, slot)` names a slot, and `STATUS_RANK` places `usage-meter/limits`, `radar/state` and `radar` apart.
  - The context is left out of the entry only while the band says it: its gauge is what is drawn, or the over-the-line alarm. While an inbox row, the cooling or a limit alarm, or a look's ask holds the gauge's place, or no band is drawn, the entry keeps it. The entry hook in register.tsx notes which offer it drew (`shared/band.ts`, generated by the manifest) and tells the status, which follows at once.
  - Shorter words: `agents sonnet 2` is `sonnet×2` (`agents 2 refused` keeps its word), `~4.4k tok kept out` is `4.4k kept`.
  - The band at rest is one row in the desktop app: the **Meter** button, which wrapped onto a row of its own, is gone there. `/meter` and "What did this cost?" still open the pane, and a terminal keeps the button. The label was tare's own, not the engine's pane chrome.
  - The engine's tooltip is the entry as set, with no separate long text, so the shorter words are in it too.

## [1.7.18] 2026-12-18: sdd stops on a commit it did not make

### Fixed

- sdd (#37): a commit someone else made on the task's branch while it ran (another session, a manager, a lane in the wrong worktree) was reviewed, gated and recorded as the task's own. Known since 1.1.2.
  - verify-head now also returns `git log --reverse --topo-order --format=%H@%P@%s <base>..HEAD`, a new required `range` field that the script parses.
  - At every verify-head call (after the implementer, the committer's partial commit, a pre-review fix and every fix round), any commit in `base..HEAD` that the implementer, committer or a fixer did not report stops the task at `precondition:verifyHead`. The stop names each sha, its subject, whether it sits under the task's commit or on top of it, and whether it is a merge.
  - Answer `abort` to end the run (`stopped: "aborted"`). Any other answer keeps the commits: they become the task's own, recorded as "(foreign, kept by the controller)", and a later stray stops the task again.
  - Nothing is ever reset or rebased.
  - Gates, the checker and the ruler still check HEAD only, so a commit made while they run fails their HEAD precondition as before.
  - A fixer that made a commit and left it out of its report, or an amended own commit, is also flagged, because git can't tell them apart from a foreign commit. `keep` resolves both.
  - branch-review reviews whatever is on `base..head`, documented, with no new guard. CONTROLLER.md covers the stop and its answers.

## [1.7.17] 2026-12-18: mounted tests get 15 s, so three suites at once pass

### Changed

- tests (#45): a mounted test's time limit is 15 s (`MOUNT_MS` in `tare/tests/solo.ts`; `solo()`, `levelOptions()` and the helpers that build their own options), up from the kit's 5 s. A profile found nothing slow in tare itself. Each test's mount reloads the plugin's whole module graph (142 files, about 1 MB, not cached between tests): about 0.35 s on a quiet machine, but 3–6 s with a dozen test processes beside it. That is where three parallel suites used to fail 265–270 tests each on the 5 s limit. Now each passes 992/992; the slowest test took 10.9 s. No assertion changed. The per-test reload is the engine's; only smaller code would cut it. Runtime behaviour is unchanged.

## [1.7.16] 2026-12-18: the inbox keeps every message through a kill; a condensed read stays read-only

### Fixed

- inbox-batcher (#39): a held message now stays on disk until it has been delivered.
  - A prompt that carries held messages clears them only after the prompt has entered; a kill or a refusal on the way used to lose them.
  - A digest keeps its messages in the store while in flight, so one arriving mid-flight no longer rewrites them away.
  - A store failure after the digest went no longer holds it again (which would repeat it).
  - A failed write on receive lets the message through once, instead of through *and* held for the next digest.
  - The worst case after a kill at the wrong moment is now a repeat, never a loss.
- condense (#36): a condensed result dropped the engine's read-only flag, so radar counted a long read-only command (`npm test`, `git log`) as a write and re-ran `git status` instead of answering in place. condense now carries the flag over. radar was the only reader; turf, shadow-undo and papercut classify the command text themselves.

## [1.7.15] 2026-12-18: fanout counts background agents; turf blocks in the desktop app; a changed-only test runner

### Fixed

- fanout (#34): `fanoutMaxConcurrent` now counts running background agents, not only foreground ones, and the desktop app runs every agent in the background, so the cap never applied there. A background agent holds a slot from launch until its report (any status). A launch over the cap gets the same refusal as a foreground one, on both surfaces. An agent whose report never comes stops holding its slot after 30 minutes; a late report is still sized.
- turf (#33): in the desktop app, `turfGit: ask` was answered unseen with the first option, so a risky git command (stash, reset, checkout...) could still hit a live peer's work. On the desktop it now blocks without an ask: the model is told the peer session, the files at risk, and to stop and ask the person in chat. The person lifts it with `/turf allow`, a pass that lasts two minutes and is used once. It is accepted only from a typed command, never from the model. `# turf-ok` does not lift a desktop git block. The terminal keeps the ask; `note` and `off` are unchanged.

### Added

- `scripts/test/changed.mjs` (#45): runs only the tests a change touches, mapping a feature's files to its tests and following the import graph for shared code. A change to register, catalog, levels or plugin.json runs everything. It has `--list` to preview and `--all` for the full suite, and CI runs its own tests. Local runs use it; CI still runs the full suite on every PR. CONTRIBUTING and the features README say so.

## [1.7.14] 2026-12-18: Compact is /compact everywhere; sessions name old code; radar keeps CI news across a reload

### Fixed

- usage-meter (#29): the band's Compact and the cold-send ask's Compact first now send `/compact` as if typed, on every surface, the same path 1.7.11 used in the desktop app. In the terminal they used to call the plugin compaction, which the engine runs with trigger `plugin` (a typed `/compact` is `manual`), with no instructions, and refuses while a turn runs. A queued `/compact` waits for idle. The toast now reports the result when the compaction actually runs (`Compacted.` or `Compact refused: <why>`), once per press; a press with no compaction within ten minutes is dropped, and a typed `/compact` toasts nothing.
- radar (#32): a module reload (an option write, Keep on a look) dropped radar's last read, so the next load took its first read as a baseline: CI that finished during the reload woke nobody, and news still gathering for its wake-up was lost. What was read and not yet told (the branch's and each staked lane's last read, the queue, the last wake) is now kept in state and restored on load.

### Added

- sessions (#44): each presence record carries the plugin version its session loaded. `/sessions` marks a live session on older code (`tare X (old)`) and adds a note with the fix (update the plugin, then restart that session), and names this session when another runs newer code; `/tare doctor` warns the same. A record from before this field reads as "may be on old tare code", not an error.

## [1.7.13] 2026-12-18: scratch in the repo sits where a bare test run does not walk

### Fixed

- sdd: when the work folder is inside the repo (a linked worktree's `sandbox/sdd/<label>`), `sdd-args build` now puts `scratchRoot` at `<repo>/node_modules/.sdd-scratch/<label>` instead of `<workDir>/scratch`, and writes a `.gitignore` of `*` there. node --test, jest, vitest, pytest and most linters skip `node_modules`, and it stays in the workspace a Codex seat can write. A ruler-review's scratch copy of `tests/` under `sandbox/` was picked up by gate-0's bare `npm test` (`node --test`, no path): 10 failures, all in the copy, against 2305/2305 in the repo (centimanus#79, mambo w2 Task 6). A work folder outside the repo keeps `<workDir>/scratch`.
- sdd: the gate names a failure from a file under a git-ignored path in a new optional `ignored` field and does not count it against `ok`; the run log lists them. A backstop for scratch or build copies a test runner still walks.

## [1.7.12] 2026-12-18: no trailer set means no attribution line

### Changed

- sdd: `trailer` is optional for sdd-task, sdd-wave, branch-review and `sdd-args build`. With none in the args or the profile, the implementer, fixers, the committer and branch-review's fixer are told to add no Co-Authored-By or other attribution line, even if their session's system reminder asks for one. A public repo that bans email addresses in history (mambo w4) flagged a seat's trailer; before, a missing trailer stopped the run, and a seat outside Claude Code would have been told to use the literal "undefined". With a trailer set, nothing changes.

## [1.7.11] 2026-12-18: Compact and the cold-send ask work in the desktop app

### Fixed

- usage-meter: in the desktop app (an SDK session) the engine refuses a plugin's compaction, so the band's Compact and the cold-send ask's Compact first said `Compact refused: ... not available in a headless (-p / SDK) session yet` (refs #29). Where the engine rejects it, they now send `/compact` as if typed; a hook's veto still stands.
- usage-meter: Cancel, Compact first and Hand off instead in the cold-send ask hold the prompt back and put it in the box, but the desktop app draws its own box, which a plugin cannot fill, so the prompt was lost while the message said it was back. Where the box cannot be refilled, the message carries the prompt.

## [1.7.10] 2026-12-18: branch-review does not excuse a deferred break

### Fixed

- branch-review: the reviewer was told a ledger's deferred minor is known and to re-raise it only if worse than recorded, so a deploy break filed as a minor before 1.7.9 (centimanus#83) could pass again. A deferred item that breaks a deploy, a build or a data path is now a new finding at its real severity, whatever the ledger called it.
- sdd `CONTROLLER.md`: a parked finding with `origin: "older"` is fixed in a task of its own or filed before the branch ships, never recorded as a minor.

## [1.7.9] 2026-12-17: a break the branch caused is never a deferred minor

### Fixed

- sdd: a task's reviewer saw that a deploy script no longer read the shape an earlier task in the same wave had changed, wrote it up as "already broken at the base" in prose, and only a minor reached `deferredMinors` (centimanus#83). Every finding now has an `origin`: `task`, `branch` (changed since the wave's base, outside this task's diff) or `older` (before the wave). A critical or important finding with origin `task` or `branch` is fixed in this task wherever the file is; one that is `older` is parked for the controller; only a minor is deferred. The reviewer is told that a defect breaking a deploy, build or data path is critical or important wherever its cause lies and is never left only in the review file's prose.
- sdd: the re-review's out-of-scope items carry a severity, an origin and a fix and follow the same rule, instead of all going to `deferredMinors`.

### Added

- sdd-wave passes its base to each task as `waveBase` (sdd-task args; a task run alone uses its own base). A task entry may not set it.
- sdd: the implementer searches the repo for readers of any shape, key, name or file text it changes, updates the ones it breaks and lists them in its report; a broken reader it cannot fix is a correctness concern. The reviewer checks those readers. The same wave also minified a file a CI script text-matched.
- sdd: `deferredMinors` (still strings) is ordered by kind: review minors, then out-of-scope items, then observations. The ledger gives a count line by kind before them.

## [1.7.8] 2026-12-15: leftovers from the 1.7.7 review

### Fixed

- radar: ending one staked lane no longer forgets the commits staked for the lanes that remain; each staked commit now records the branch it was made on (a saved stake from before loads as it did, its commits tied to no lane).
- sdd: an answer's `at` of `constructor`, `toString` or `__proto__` is no longer taken for a stop point when sdd-task or branch-review is launched directly, and a profile's `tiers` and `budget` lookups no longer read inherited object keys.

### Added

- sdd harness: one scenario decides the same list of stop points through sdd-task and through sdd-wave and fails if they disagree (the wave keeps its own copy of the grammar).

## [1.7.7] 2026-12-14: fixes from an adversarial review of 1.7.2–1.7.6

### Fixed

- sdd: a plan heading's whole task id must match, so `Task 1B` or `Task SW1--B` is never taken for task 1 or SW1; `build` rejects ids that differ only by case (they share work files on Windows) and numeric ids past the safe integer range. sdd-wave checks every task's overrides and answers before task 1 runs, rejects a wave-level `implemented`, and accepts task names such as `constructor`. A finding the reviewer repeats counts once toward fixer escalation.
- sdd: a clean tree now also means nothing staged, no unmerged entry and no submodule change, after a stat refresh (`git update-index -q --refresh`), so a staged change whose file was restored no longer reads as clean.
- sdd `--commit controller`: a continuation keeps the first implementer's files; the committer reconciles with the tree, passes paths NUL-separated with literal pathspecs (never through the shell), retries a refused batch path by path, and reports what it committed, what git ignores and what git refused. A path not accounted for stops the task at the new stop point `committer` (answerable; HEAD verified), and work that is all git-ignored goes to the tree check. Run files are matched after normalizing `./`, `..` and case, and the brief and args file are left out too. A no-file finish records review and gate as skipped; `commit: none` gets its own time-limit line.
- branch-review: the fixer's concerns reach the re-reviewer and the result; unfinished work or an unresolved correctness concern blocks approve.
- `dispatch.mjs` inherits only the keys sdd-wave passes down and lists a ruler retry only for `ruler-review`; the harness checks each child's calls against its own dispatch group in both directions.
- turf: touches are kept per work tree and published only under the presence's own tree; an edit or `git -C` aimed at a parent tree from a nested one checks the parent's peers; failed tree lookups are not cached and good ones expire after 60 s; git approvals and notes are kept per tree; `C:\`, `c:/` and Git Bash `/c/` are one path (case folded on Windows and macOS only); each link of a shell command is checked with its own folder and risk.
- radar: a staked branch's lane ends when the session merges its PR, when the branch is deleted with no PR, and on every reset; a poll that returns after the stake moved is dropped; CI follows the pushed sha; a failed read keeps the last good snapshot. A lane's PR is found by head branch (`gh pr list --head`), checked by name and owner, open first. Branch names are validated before any git or gh call. A detached or untracked checkout still polls its lanes, each against the repository it was pushed to.

### Added

- radar: up to four staked lanes at once, each with its own snapshot; a stake made by a PR number alone resolves its head branch; the status line and the "repo now" line include the lanes; Azure DevOps lanes use the Azure poll; a lane whose reads fail backs off up to ten minutes.

## [1.7.6] 2026-12-14: an sdd seat is told its time limit

### Added

- sdd-args `build --timeout-min <minutes>` (args `timeoutMin`, 1 to 1440, per task or as the wave's default): the implementer, its continuation and the fixers (branch-review's too, with `timeoutMin` in its args) are told the seat's time limit and to commit and report with time to spare. A fixer that spent its whole 45 minutes proving fixes in a real browser timed out and stopped a wave. onetool's `wave --timeout-min` passes it through.

## [1.7.5] 2026-12-14: turf names a peer only in the work tree the command runs in

### Fixed

- turf: a git command in a worktree nested under the main checkout's folder (`cd sandbox/wt/orch && git switch ...`, or `git -C` there) was checked against the main checkout's peers, because the folder lies inside it by path; it is now checked against the nested worktree's own peers, and so is an Edit or Write to a file there (not recorded under this tree's presence). The session's work tree also follows the folder it runs in now instead of the one it started in.

## [1.7.4] 2026-12-14: radar reads a staked branch that lives in another worktree

### Fixed

- radar: a stake on a branch that is not checked out in the session's folder (a manager on `main` pushing a lane's branch from its worktree) was never read: radar only read the folder's own branch, so the PR's CI never reached the session. The staked branch is now read by name on GitHub (`gh pr view <branch>`, runs at its head), its news wakes the session as news on its own branch would, and `/radar` names it. Azure DevOps still reads the folder's branch only.

## [1.7.3] 2026-12-14: the sdd kit says which roles it calls

### Added

- sdd `install.mjs` (repo and `--to` installs) writes `dispatch.mjs` beside the stamped workflows: `dispatch(name, args)` returns each workflow's roles, every label it may pass `agent()`, and the model and effort it resolves from the stamped profile and the args; a wave is one part for its own calls and a part per group of tasks with the same roles. onetool's engine believes it over its own per-version table, so a new kit version shows every seat without an engine change. The harness checks every agent call of its mock runs against it.

## [1.7.2] 2026-12-14: sdd fixes from real waves: named tasks, nothing to commit, ignored paths, line-ending restats

### Fixed

- sdd-args `brief` and `build`: a task id may be a name ("Task SW1", `--task SW1`) as well as a number. A name stays a string in the args and run labels; "Task SW1" never matches "Task SW10" or "Task SW1.2".
- sdd-task `commit: controller`: a task whose seat reports no file to commit finishes when a read-only `committer-check` finds the tree clean (as under `none`, no review). With changes left it stops and names them and the `Commit: none` brief line; the default mode's "DONE with no commits" stop names that line too.
- sdd-task `commit: controller`: the committer is never handed the run's own files (report, brief, scratch under the work folder), leaves out what `git check-ignore` prints and commits what it can stage. Before, an implementer that listed its git-ignored report left the committer with a failed `git add` and no commit.
- sdd-task, branch-review and `sdd-args build`: a clean tree is `git diff --quiet HEAD` and no untracked file, not an empty `git status --porcelain`. With `core.autocrlf`, git status listed files with no change, and the ruler's precondition read the tree as dirty.

## [1.7.1] 2026-12-14: sdd fixer rounds commit under commit "controller"; a git warning is not a dirty file

### Fixed

- sdd-task `commit: controller`: the pre-review and round fixers now leave their work in the tree and a committer (`committer-pre`, `committer-r<n>`) commits it. Before, only the implementer was covered, so a seat that cannot write `.git` left fixer edits uncommitted and the next stage stopped on a dirty tree. branch-review's own fix pass is not covered.
- sdd-task and branch-review: every agent is told that a `warning:` line on stderr (the Codex sandbox cannot read the user's git ignore file) is not a dirty file. The gate counted it as a finding and parked the task.

## [1.7.0] 2026-12-14: sdd tasks that commit nothing, and seats that cannot commit

### Added

- sdd-task `commit` (`implementer` default, `none`, `controller`), set per task or per wave, by `sdd-args build --commit` or a `Commit:` line in the brief. `none`: a task that changes no tracked file completes with git HEAD at the base (no review) instead of stopping at `implementer`. `controller`: the implementer leaves its work in the tree and a new `committer` role (sonnet, low) commits it, for seats whose sandbox cannot write `.git` in a worktree.

### Changed

- CONTRIBUTING: a version bump also updates onetool's `KIT_VERSIONS` (`kit-roles-diff.mjs`).

## [1.6.4] 2026-12-14: sdd works from a linked worktree

### Fixed

- sdd in a linked worktree: the repo profile is found by the main checkout's folder name, then the worktree's own (`--profile-name` picks one on `build`, `profile` and `install`); the default work folder is `<repo>/sandbox/sdd/<plan>-<key>`, which the engine's preflight needs inside the repo, and `install.mjs` lists `/sandbox/sdd/` in `info/exclude`; `build` warns when the work folder is inside the repo and not ignored, and when the plan sits outside the worktree (the engine needs `--add-dir` for it).

## [1.6.3] 2026-12-10: Compact says how it went

### Fixed

- Compact (#29, in part): the band's Compact button says how it went in a toast (`Compacted.` or `Compact refused: <why>`); a refusal used to show nothing. The cold-send guard's Compact first never compacted: the host refuses a compaction from inside the prompt hook, and the prompt went cold anyway. It now holds the prompt back, compacts once the hook has returned, and says how it went; you send the prompt again. Whether the plugin's compaction matches `/compact` (its trigger, instructions) is still open.
- turf (#35): a write is checked against presence at most a second old, not the 20 s cache, so a peer's edit seconds earlier is no longer missed. `readPeers` takes `maxAgeMs`; other readers keep 20 s.

### Changed

- CHANGELOG (#43): 1.5.0, 1.6.0, 1.6.1 and 1.6.2 have their own headings.

## [1.6.2] 2026-12-10: worktree lanes hand off through the shared notes folder

### Fixed

- Fleet skills: a lane in a git worktree writes its handoff to the desktop app's shared notes folder, since the app refuses a worktree session's writes into the main checkout. lean-lane-brief says so up front, and lean-manager collects the files into the project's handoff folder with `node tare/scripts/collect-handoffs.mjs --from <notes> --to <handoffs>` on each lane's "finished" message and at the wave's end. It copies new files, never overwrites one with different content (it reports a conflict and exits 1), and prints what it copied.

## [1.6.1] 2026-12-02: CI on Node 24 actions; sdd is spec-driven development

### Changed

- CI moves to Node 24 actions: `actions/checkout@v7` and `actions/setup-node@v7` (both run on node24; v4 targeted the deprecated Node 20).
- "sdd" is spelled out as spec-driven development (it was misnamed), in the docs, the feature blurb, the workflow text and the banner. The id, commands and workflow names are unchanged.

## [1.6.0] 2026-12-02: looks and the shared skeleton

### Added

- **Looks** (core, `look`): three optional looks for the desktop and mobile apps, Balance, Meniscus and Thermal, and the app's own look as the default. `/tare theme` opens the Look pane (a card per look: Try, then Keep or Back); `/tare theme <name>` sets one, in a terminal too; `/tare theme demo <warm|cooling|cold|over|off>` shows a state. Each look draws its own band gauge (Meniscus a hairline, Thermal posterized bands, Balance a small dial), and Meniscus's frost grows a step each minute while the cache cools. A new Look docs page describes them. The choice is the plugin option `lookTheme` (`/config` row "Look: Theme"). Tare asks once after install, in one band row, and never sets a look by itself or over another plugin's. A look changes how Tare draws, never a number or an action. Light and dark: a drawn tree carries both palettes in its own style (`activeLook().modes`, `shared/modecss.ts`).
- **The shared skeleton**, drawn the same in every look and with none:
  - the status entry ends a context past 300k with `▲ line` and joins Tare's segments with ` · `;
  - the band at rest is a gauge on one 0-400k scale with the 300k line at 75% (an Svg on the desktop, text in a terminal) and `214k of 300k · 86k to the line · ≈ 9 calls to the line`;
  - one alarm row takes the gauge's place (the band shows only LOCKED's alarm rows: "heavy main thread" and "kept warm" are in the status entry and the Meter), the most urgent first: over the line with the cache cooling (one combined row with the handoff price and the cold price), cooling with five minutes left, over the line, cooling, a limit forecast, then inbox-batcher's; the cooling countdown ticks by itself;
  - beside the prompt, a cache clock (a client, so it ticks without redraws) and the next call's price, which turns to the cold price within the cooling window and when cold;
  - a weight chip on tool rows from 5k tokens (and `report 2.4k` on an agent's row), never a price; right-click on a reply, **What did this cost?**, with `Last turn: ≈ $0.31 · …` under it, counting main-thread calls only; the spinner keeps Claude Code's word and ends `· 9 calls · $0.31 this turn`;
  - `/meter` adds a kept-cold list (what lean-gate keeps out of every call, priced) and an hour-of-week map of when you spend, with its busiest hour in text; the ledger keeps spend by hour from this version;
  - `/sessions` lists live sessions most urgent first (past the line, then a cache about to go cold, then the rest), each with its actions: **Hand off · $** on this session's row, **Keep warm · $** and **Let it cool** on a cooling one, **Open** on the others (it copies the resume line; a live session opens in its own window).
- The generator takes `bandRest` in a `feature.json`: a second band offer at its own priority (usage-meter's gauge ranks below every alarm).

### Changed

- The cache cools for the last 10 minutes of a 1h cache and the last 2 minutes of a 5m cache (it was 10 for both in the look, and 90 seconds for a 5m cache in the band), so a 5m cache can be warm. One helper (`shared/scale.ts`) serves the band, the clock and the look.
- Button words are the same everywhere: **Hand off · $**, **Keep warm · $**, **Let it cool**, **Compact**, **Meter**. "Let it go" and "Let go" are gone, and the switchboard says `cache 38m`, not `warm 38m`.
- The turn receipt is a terminal line only; the desktop has the spinner's suffix and the right-click price.
- lean-gate draws no band row at a session's open: what it keeps out is in the status segment and the Meter's kept-cold list. What an earlier session loaded late through ToolSearch is told in a toast at the next session's start instead.
- The look option is `lookTheme` (the generator's name for the feature `look` and field `theme`); it was `lookLook` while unreleased.

## [1.5.0] 2026-12-02: four defaults raised to 300k tokens

### Changed

- Defaults raised to 300k tokens: usage-meter `usageMeterHandoverTokens` (was 150k) and `usageMeterColdSendTokens` (was 200k), handoff `handoffColdOfferTokens` (was 150k) and fanout `fanoutLineK` (was 150). The handover alert, the cold-send ask, the cold-resume offer and the fan-out line now wait for 300k of context; set a lower figure in `/config` to keep the old behaviour.

## [1.4.1] 2026-12-02: the minimum Claude Code is 2.1.331, the stable release

### Fixed

- `/tare doctor` failed every install on the stable Claude Code: 1.4.0 stated a minimum of 2.1.332, the version CI is pinned to, which is ahead of the stable release (2.1.331). Tare 1.4.0 loads and runs on 2.1.331; only doctor's engine line was wrong. The stated minimum (doctor, the READMEs, CI's floor job) is now 2.1.331.

## [1.4.0] 2026-12-02: follow-ups from the desktop check; needs Claude Code 2.1.332

### Changed

- **Needs Claude Code 2.1.332 or later** (was 2.1.308). fanout now hooks `agent.report`, and an older engine refuses to load a plugin that hooks an event it does not know: on 2.1.308 none of Tare loads. Update Claude Code before updating Tare. 2.1.332 is the oldest version the checks ran on with the hook; the version that added the event was not looked for. `/tare doctor`, the READMEs and CI's floor job say 2.1.332.

### Fixed

- turf: a peer's edit went unseen for about 35 seconds: the presence file was written up to 15 seconds after a touch and read from a 20-second cache. A touch is now written as it is recorded, so the lag is the read cache alone, up to 20 seconds.
- usage-meter: a desktop session was named after the app's spare folder (`spare-0lGnTX`) in `/meter` and its spend booked to that name. The desktop app starts a session in `~/.claude/spares/` and moves it to the project later; the ledger was described once, at the start. Each main turn now checks the folder and, when it moved, records it and reads the repository again. Ledgers already written keep the old name until their session runs again.

- radar: a bot's comment woke the session that opened the PR. radar told bots by a login ending `[bot]`, but `gh pr view` names a bot by its bare login (`github-actions`), so nothing ever matched (seen on a live PR, gh 2.96.0). GitHub's own author type now decides: one `gh api graphql` call per PR the first time an author is met, kept by login.
- fanout: in the desktop app, where every agent runs in the background, a report was never sized: no ledger row and no size note. The launched agent's id is kept and its report is sized when it arrives (`agent.report`), the note added after the report's own text. `fanoutMaxConcurrent` still does not count background agents.

### Added

- `/tare` ends with the options this session loaded that differ from their defaults (`options this session loaded, where not the default: level=fleet, turfGit=ask`), so whether a setting applies in a session can be read there. Options in a repository's settings are ignored, and a session open before an edit keeps what it loaded.
- Probes: `scripts/probes/agent-report` (when `agent.report` fires and what the Agent call returns for a background agent) and `scripts/probes/nest-by-name-probe.js` (a workflow nests the user-level `sdd-task` by name, as `sdd-wave` does: seen working, zero agents).

## [1.3.4] 2026-12-02: the check pane's Show works again

### Fixed

- `/tare check`: every Show answered "tare registered /X but no command.run hook answered it", in the terminal and the desktop app (seen on CLI 2.1.331 and 2.1.334). A pane button's `$.command.run` skips the plugin's own `command.run` hooks, so tare's commands found no answerer. Show now calls each feature's answer directly, and a toast carries the answer's first line; a typed command goes through the same function. No Show line shows in the transcript any more.

### Changed

- Probes: `scripts/probes/own-command` checks where a mod's call of its own slash command is answered (a hook: yes; `$.prompt.submit` of a slash command: refused; a pane button: run `/ownpane` by hand). The check test's engine now answers an in-plugin `$.command.run` as the real one answers a button's.

## [1.3.3] 2026-12-02: turf asks the safe question first

### Fixed

- turf: its asks listed the risky choice first (Run, Change it anyway). The Claude desktop app answers a plugin's ask without showing it, with the first option, so `git stash` ran and took a live peer's uncommitted work. The safe choice is now first (Don't run, Skip), so an unseen answer refuses. What each pick does is unchanged.
- turf: a `cd` partway through a chain (`cp a b && cd /c/git/other && git fetch`) was missed, so git in another repository was checked against this tree's peers. The last `cd`, `pushd` or `Set-Location` before the first git word now names the folder; `git -C` still wins for its own command, and a `cd` after the git command changes nothing.

### Changed

- Docs: turf's page says ask mode can only be set in user settings and that the desktop app does not show the ask, so it is not a guard there yet. The turf-ask probe no longer writes project settings (they are ignored for plugin options) and says to set the options in user settings. Desktop check steps: the condense recipe is a passing `node --test` run of 80 empty tests (`claude plugin test tare` is too big for condense), and the fanout row notes that background agents are skipped in the desktop app.

## [1.3.2] 2026-12-01: turf leaves other repositories alone

### Fixed

- turf: a shell command that worked in another repository (`cd C:\git\other && git stash`, or `git -C <dir> ...`) was checked against the peers of the session's own tree, so it drew "the session on master is live in this work tree" notes about a repository nobody else was in. A leading `cd`, `pushd` or `Set-Location`, or `git -C`, to a folder outside the tree now skips the check; a `cd` inside the tree is still checked.

## [1.3.1] 2026-12-01: radar stakes a PR's own branch

### Fixed

- radar: opening a PR staked "the current branch" from radar's last git read. A `gh pr create --head feat/y` run on master staked master, and a merge only ended the PR's part, so every CI run on master woke that session for the rest of the stake. A PR now stakes its head branch: `--head`/`-H` in the command, else the branch the same command pushed, else the current branch, and never `main` or `master` (then the PR alone).

## [1.3.0] 2026-12-01: sdd installs once, for every repo

### Changed

- sdd: **breaking.** `/sdd install` with no argument is now a user-level install for every repo: the three workflows go to `<Claude config dir>/workflows/` with no profile stamped, plus a manifest `~/.claude/sdd/kit.json`, and are launched by name, `Workflow({ name: "sdd-task", args })`. A session open before the install does not list them: start a new session. Each run's profile comes from `sdd-args.mjs build`, which checks the repo's profile and puts it whole in `args.profile` (`--profile` merged over it). `sdd-wave` nests `sdd-task` by name.
- sdd: the per-repo install is now `/sdd install repo [profile]`. **`/sdd install <profile>` without `repo` now refuses** with a hint; use `/sdd install repo <profile>`. A repo install, where present, still wins.
- sdd: `/sdd status` shows the user install and the repo install. At session start, a user install stamped by another Tare version is restamped in the background (no tokens); you see it from the next session.

### Added

- sdd: `install.mjs --user` and `--workflows-dir <dir>`; `sdd-args.mjs profile --repo <dir>` prints the repo profile as JSON, for `branch-review`'s `args.profile` on a user install.
- scripts: `scripts/probes/turf-ask.mjs` (turf `ask` desktop test setup) and `scripts/probes/user-workflow-probe.js`.

## [1.2.0] 2026-12-01: sessions, turf, fan-out, checks, condense and a board

Six features and five additions to existing ones. Each has tests. What is on by default: sessions (core), turf, fanout's notes, the usage-meter forecast and radar's overlap line. What does nothing until you set it: checks (needs `checksEdit` or `checksDone`), condense (`condenseMode`), fanout's caps (0), handoff's loop breaker (`handoffLoopCompactions` 0), board's refused files (`boardFiles` empty), and the `## Rulings` section (until you run `/rule`).

### Added

- sessions (core): each session keeps a small presence file under `<Claude config dir>/tare/sessions/`; `/sessions` lists the live ones and how to resume the recent ones. Prompt text is kept in the file only with `sessionsPrompts` on, which is off by default.
- turf (flow, needs sessions): a note on the result of an edit or a writing shell command when another live session in the same work tree touched that path recently, and when a git command can take its work (`git stash`, `reset --hard` and the like); a `2 peers here` status segment. `turfEdits` and `turfGit` are `note` by default; `ask` asks, or refuses when nobody can be asked; `# turf-ok` skips the check.
- fanout (flow): counts the main thread's subagents and what their reports cost the context; a toast and a line on the next Agent result before a fan-out passes `fanoutLineK`, a note on a report over `fanoutReturnWarnTokens`, a ledger of report sizes. `fanoutMaxConcurrent` and `fanoutMaxPerTurn` cap spawns and are 0 (no cap).
- checks (flow): runs the check you set in `checksEdit` after each Edit or Write on a matching file; a failure's last 20 lines reach the model in the same turn. With `checksDone` set, a done gate runs your test command when a turn that edited ends, and a failure starts follow-up turns, at most `checksDoneRetries` (1) per prompt you type; those turns cost tokens you did not type. Inert until a setting is set, whatever the level.
- condense (flow): a long passing test, lint or build run reaches the model as its first 5 and last 20 lines, with the whole output saved to a file it can read. Off until `condenseMode` is `on`; `# condense-off` on a command keeps that run whole.
- board (fleet): an append-only board per repository. Each session posts status, asks and rulings to its own file; `/board` and two deferred tools, `mcp__tare__board_post` and `mcp__tare__board_read`, read them merged; `/board export <path>` writes Markdown. `boardFiles` refuses an Edit or Write to the shared status files you list.
- usage-meter: a limit forecast. The status segment, `/meter` and the limit alert say when the 5h and 7d windows fill at this pace (`5h 22%→15:40`), and `/meter` shows each live session's share of the last hour's spend. `usageMeterForecast` turns it off.
- handoff: `/rule <text>` records a ruling that compaction, both handoff writers and `/clear` carry word for word in a `## Rulings` section. A saved handoff's path is published to the sessions pane.
- handoff: a loop breaker. `handoffLoopCompactions` automatic compactions in a row, each under `handoffLoopCalls` calls after the last with no prompt typed between, end the turn and name `/handoff transcript`. Off by default (0).
- lean-gate: `/lean audit` weighs the instruction files loaded into every request and names dead paths, unknown `npm run` scripts and commands, and repeated lines. It changes nothing and costs no tokens.
- radar: the first Edit or Write on a file another worktree's branch also changed gets one line naming the branch (file names only, not hunks). `radarOverlap` (on) and `radarOverlapBase` set it; `/radar` counts the shared files. radar publishes its PR and CI to the sessions pane.
- scripts: `scripts/analysis/compaction-loops.mjs` counts sessions with repeated automatic compactions inside a few calls (the number behind the loop breaker's default); `scripts/analysis/lookup-turns.mjs` prices main-thread turns that only looked things up, on the model used and on Sonnet and Haiku.

### Changed

- `/tare check` gains a row for each new surface: the sessions and board panes, the `/lean audit` pane, the forecast band, and turf, fanout, checks and condense notes.
- fleet-skills: `lean-manager` and `lean-handoff` say to post rulings and status to the board when its tools are listed.
- docs: the new features have their own pages; the README, the plugin's page, SECURITY.md and the feature guide list them.
- condense's page notes a known limit: a condensed shell result loses its read-only flag (Claude Code sets it only on its own results, never on a hook's), so radar counts that call as a write; the runs condense cuts (tests, lints, builds) are rarely held read-only in the first place.

## [1.1.3] 2026-12-01: in step with the current engine

From a check of the plugin against Claude Code's current docs. Nothing here uses an engine API newer than 2.1.311.

### Fixed

- usage-meter: off a subscription the status segment shows no rate limits, not another session's last figures; `/meter` says limits come only on Pro, Max and Ultra plans or behind a gateway spend limit.
- usage-meter: retired Opus 4 and 4.1 are priced at their list price, 15/75/1.50, not the opus row's 5/25/0.50.

### Changed

- doctor: a "work seat" line points to what stops on a Team or Enterprise seat or with managed settings, which a mod cannot detect; the README and the lean-gate, usage-meter, handoff and fleet-skills pages say what.
- status: Tare's status entry is cut at 200 characters, where the VS Code panel cuts it, so the count of dropped segments shows there. It was 240.
- usage-meter: the price-tag option's text says which commands ask, as the sentinel already did.
- docs: check-and-doctor gains "When Tare is not running" (`--safe-mode`, three crashes of the hooks worker, the rollout switch). usage-meter's page notes that fast-mode calls are priced at the normal rate, since a ledger entry cannot tell them apart.

## [1.1.2] 2026-12-01: fixes from an adversarial review

Found by three review passes over the whole plugin. Each code fix has a test that failed first.

### Fixed

- fleet-skills: a manager's message is a ruling inside a lane's scope, not the developer's word. `lean-lane-message` and `lean-manager` said it carried the developer's authority with no condition, against the manager skill's own rule that a peer message cannot grant a push. It now approves a push only where the developer said so in that lane's own chat, and never a merge, a force push, a deletion or work outside the scope. The base branch is read from `origin/HEAD` instead of assumed to be `main`; a second handoff of one lane on one day gets its own file; a STATUS row belongs to the session that wrote it.
- lean-gate: the MCP and Skill gates fail closed with usage-meter on too. The meter's tool.call observer was the outermost hook, so a throwing check let the call through. A Skill call naming no skill is now refused.
- radar: a `/clear` (handoff's Start fresh runs one) no longer stops radar for the rest of the process. The old conversation's stake, waiting news and told notes go with it; the new one hears the repo beside its first prompt.
- radar: the model's `git status` is never answered from a read that started before the session's last write. A read already under way is waited for; if it is still older, the real command runs.
- radar: a subagent's `git status` and polls run for real. A subagent with worktree isolation was answered from the main checkout.
- radar: comments from bot accounts (logins ending `[bot]`) on a staked PR are news beside the next prompt but never start a turn on their own. CI finishing still wakes.
- radar: a first gh or az check that fails in passing (offline, a timeout) is tried again with backoff instead of turning the PR watch off until reload; `/radar` says why meanwhile. Only gh missing, signed out, or a failure az names is final.
- radar: a commit stake matches a short sha (7 characters at least), so CI on a commit the engine reported short wakes the session.
- shadow-undo: a snap back never touches a path its snapshot left out. A file over the size cap that later shrank under it used to be deleted.
- shadow-undo: a nested git repository, or a submodule with changes inside, left out of a snapshot is now said in its commit, on its pane row and in the snap back's answer, and a snap back leaves it alone. It used to be left out with no word. Their contents are still not snapshotted.
- shadow-undo: `sort -o`, `uniq in out`, `gh pr merge` and `gh repo sync` now take a snapshot first.
- inbox-batcher: what a manager holds is kept in the store by session id, so an exit, a crash or a resume no longer loses messages the senders were told were taken; they come back at that session's next start and go as a digest.
- sdd: a run's work files are its own. The default work folder carries a hash of the repo's and the plan's paths, so two plans named alike or two clones with one folder name no longer share it. Briefs, reports and review files carry the run label, so `--label` really is a separate run, and a fixer reads only its own run's reviews. A run started earlier resumes from its kept args file; re-run `/sdd install` in each repo to get the change.
- sdd: a ledger line names its run, `[<label>@<base>]`, so an equal line from another plan or a fresh run is no longer dropped as a duplicate. append-ledger takes turns through a lock file, so two appenders at once lose no line.
- sdd: a commit another session makes in the same checkout stops the run at `precondition:verifyHead` instead of joining the task's range or the next task's base. One beneath an agent's own commit is still not caught.
- usage-meter: typing pings a 5m cache only in its last minute. Before, nearly every prompt under keeper `auto` sent a ping just before a prompt that would have read the cache anyway.
- usage-meter: a keeper stopped for the gap sends no typing ping either.
- usage-meter: a keeper ping that fails stops the keeper for the gap, instead of retrying about every 20 seconds until the cache went cold.
- usage-meter: one rewrite after a pause no longer teaches every session 5m. It takes two pauses in a session with no other cause named.
- usage-meter: after a budget stop, a slash command you type counts as going on.

### Changed

- SECURITY.md and the README's "What goes out" name `az` (radar and `/tare doctor` on an Azure DevOps repo) and the turns nobody typed: radar's wake-up and inbox-batcher's digest.
- sdd: the docs say `maxAgents` caps each task, so a wave's worst case is the sum of its tasks' caps plus one verifyHead per boundary.
- inbox-batcher: the page no longer says messages held during a long turn go at its end: a message that arrives mid-turn was never held.
- This file: the entries shipped as 1.0.1 to 1.1.1 sat under Unreleased, and 1.1.0's sat above the title paragraph. Each now has its version's heading.

## [1.1.1] 2026-11-30

### Fixed

- usage-meter: a Keep warm gets its 12 pings once. They were counted per idle gap, and any main-thread call ended the gap, so a turn nobody typed (a radar wake-up, an inbox digest) handed a session nobody came back to another 12, up to the daily cap, every day.

## [1.1.0] 2026-11-30

### Changed

- radar: only the session with a stake gets a turn of its own. A session gains a stake by pushing, by creating, marking ready or reopening a PR, by committing (that commit's CI), or with the new `/radar watch` (`/radar watch off` drops it). The stake lasts `radarStakeHours` (4 by default). Every other open session of the project hears the news beside its next prompt or on its next tool result, with no turn started and no notification, so N open sessions no longer mean N wake-ups and N notifications. A PR merged or closed never starts a turn; it ends the stake (and a merge or close this session did itself is not reported back to it). Even with a stake there is no wake-up after `radarWakeIdleMinutes` (60) since your last prompt or while the context is over `radarWakeContextK` thousand tokens (150). A wake-up turn no longer counts as your activity for the away and idle clocks. The one-time note waits until the session has a stake. A prompt that carries an event line no longer also gets a "repo now" line saying the same. `/radar` shows the stake. The version moves to 1.1.0 for the changed default. With no stake, at most the six newest events wait for the next prompt.

## [1.0.3] 2026-11-30

### Fixed

- lean-gate: `/lean on`, `off`, `defer`, `front` and `trim` change the stored list as it stands, not the copy the session loaded at its start. A session open since before another session's `/lean` change wrote its old list back and undid it for every later session.
- handoff: the recall tool is registered deferred after a session's first compaction. Registered in front, it changed the tool list mid-session, so the cached system and tools prefix was written again once in every session that compacted.

## [1.0.2] 2026-11-30

### Changed

- The analysis scripts and the context-bands probe read prices from `scripts/pricing/prices.json` through `scripts/pricing/load.mjs`; each carried its own copy of the table, and the probe's had fallen behind (no Sonnet 5 or Haiku 5.5 rows).

### Fixed

- Prices: Fable 5.2 and Mythos 5.2 have their own row. They were priced as Fable 5, so the usage meter, the handoff offer and the tiering guard's fan-out estimate read too high on them. The table was checked against the pricing page on 11-30-26, and the `fable` alias now means Fable 5.2.
- usage-meter: the monthly report names the date the price table was taken instead of a fixed one.

## [1.0.1] 2026-11-30

### Changed

- Docs and code comments describe the one plugin; CONTRIBUTING.md is rewritten and `tare/hooks/features/README.md` is now "How a feature is built". The handoff-fork and fork-refresh probe scripts default to the current folder's Claude Code project folder.
- Removed the catalog's `isPorted` field and `/tare`'s "not ported yet" note: every feature has had its hooks module since 1.0.0, so neither could show.

### Fixed

- papercut: the waste hints no longer see an Edit rescue's own retry. They counted it as a second Edit in the same response, so a rescued Edit never counted towards the lone-edit hint and ended the streak; it now counts as the one Edit the model made, as the page said. A test pins it.

## [1.0.0] 2026-11-30: Tare 1.0.0, one plugin, three levels

The twelve plugins become one, `tare`, installed with `claude plugin install tare@tare`. Its features switch on in three cumulative levels: **core** (usage-meter, lean-gate, tiering-guard), **flow** (+ radar, papercut, shadow-undo, handoff) and **fleet** (+ inbox-batcher, fleet-skills, sdd).

### Added

- The `level` option (core by default) and one `auto`, `on` or `off` override per feature (`usageMeter`, `leanGate`, `tieringGuard`, `radar`, `papercut`, `shadowUndo`, `handoff`, `inboxBatcher`, `fleetSkills`, `sdd`). Option rows of a feature that is off are hidden from `/config`.
- `/tare` (the level and each feature, on or off and why) and `/tare level <core|flow|fleet>`.
- `/tare doctor`: a plain-text self-check of the engine version, the features, gh, git, the cache TTL, the ledger folder, old plugins still installed and the price table.
- A one-time migration at the first session: lean-gate's on/off list (minus entries naming the old sibling plugins), its defaults version and session modes, and usage-meter's learned cache TTL and usual hours are copied from the old plugins' store files. It never overwrites a value of tare's and leaves the old files as they were. The welcome toast names what came over.
- `scripts/build/manifest.mjs`: generates the plugin's options, the feature catalog, the entry module's generated blocks and the type contract from the feature folders; `--check` fails on drift.
- `docs/features/`: one page per feature, and one for `/tare check` and `/tare doctor`.
- radar watches Azure DevOps repos too (`dev.azure.com`, `visualstudio.com`, both SSH forms) through `az` and its azure-devops extension (az login, az devops login or `AZURE_DEVOPS_EXT_PAT`): the PR, its build and status policies, votes, comments and pipeline runs, with the same status, notes, wake-ups and in-place answers; new option `radarProvider` (`auto`, `github`, `azure`, `off`), `RADAR_AZ` for a stand-in (`tare/scripts/radar/fake-az.mjs`), and `/tare doctor` reports az on such a repo. Built against Microsoft's documented output; not yet run against a live organization.

### Changed

- Every plugin is now a feature folder under `tare/hooks/features/`: usage-meter, lean-gate, tiering-guard, radar, shadow-undo, handoff and inbox-batcher keep their names; **coach** is folded into **papercut** (its hints are papercut's waste hints; the hint ledger stays in `<Claude config dir>/coach/`); **lean-sessions** is **fleet-skills**; **sdd-kit** is **sdd**.
- `/suite` is `/tare check` (`/tare check results`, `/tare check clear`); written results go to `<Claude config dir>/tare/`.
- tiering-guard's agent types are `tare:haiku` ... `tare:opus-xhigh` and `tare:session`, registered only while tiering-guard is on. `tiering-guard:*` names are still recognised as tiered.
- The lean-sessions skills are `tare:lean-manager`, `tare:lean-lane-brief`, `tare:lean-lane-message`, `tare:lean-planner-brief` and `tare:lean-handoff`, hidden while fleet-skills is off.
- sdd-kit's workflows ship inert under `tare/sdd/`; `/sdd install [profile]` installs them in a repo, `/sdd status` shows the install.
- handoff's recall tool is `mcp__tare__recall`.
- One status entry for the whole plugin: each feature adds a segment, in the order usage-meter, radar, inbox-batcher, tiering-guard, lean-gate, cut from the right past 240 characters.
- One band row above the prompt: the most urgent offer draws (usage-meter, then inbox-batcher, then lean-gate); dismissed, the next one draws.
- One cache TTL option, `cacheTtl`, read by usage-meter and handoff, in place of one in each.
- One welcome toast for the plugin, naming the features newly on.
- A feature's own options carry its id in front (`radarGitSeconds`, `usageMeterMonthlyBudgetUsd`). Option values set in the old plugins are not carried over.
- lean-gate gates no sibling any more: tare's features follow the level, and tare itself is always on.

### Removed

- The twelve separate plugins from the marketplace. Disable them before installing tare, so their stores are still in place when the migration reads them; uninstall them after.

## 2026-11-30: the twelve plugins, last separate release

Prepared for the public release as twelve plugins under marketplace id `tare`, and replaced by tare 1.0.0 the same day. Versions: usage-meter 1.5.0, lean-gate 1.4.0, tiering-guard 1.4.1, papercut 1.1.0, shadow-undo 0.2.1, handoff 0.2.1, coach 0.1.1, radar 0.2.1, inbox-batcher 0.2.1, suite 0.1.1, lean-sessions 0.1.2, sdd-kit 0.2.2.

### Added

- MIT `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, this changelog, `docs/README.md`.
- `scripts/pricing/`: one price table (`prices.json`) and `sync.mjs`, which writes it into usage-meter, handoff and tiering-guard; `--check` fails on drift.
- shadow-undo: `maxFileMB` (default 5). An untracked file over the cap is left out of the snapshot, and the snapshot, its pane row and a snap back say so. `scripts/check.mjs` runs the git side against throwaway repositories.
- papercut: `powershellEdition` (`auto`, `5.1`, `7`). `auto` reads the edition from the PowerShell tool's description.
- tiering-guard: `hooks/prices.ts`, so a fan-out's price comes from the shared table; a model no row matches is priced as Opus 5.5 and marked `est.`.

### Changed

- usage-meter 1.5.0: the cache keeper is **by hand** by default. It pings only when you press **Keep warm**, so nothing is spent unasked; `keeper: auto` restores the automatic pings. A model with no price row is priced as Opus 5.5 and says so once in a toast. Mythos models are priced and counted as Fable.
- lean-gate 1.4.0: this marketplace's own mods and plugins are **on by default**, installed from either marketplace id; everything else stays off until turned on. A store from before 1.4 keeps each sibling as it stood. The trims no longer hold Claude Code's own description text: each cut is kept as a few anchor words and a fingerprint, and the checks against the full text run only where a local fixture exists.
- tiering-guard 1.4.1: `blockFable` refuses Mythos models too.
- papercut 1.1.0: the command-length and Python-encoding rules fire only on Windows; the PowerShell 5.1 rule only where the PowerShell tool is 5.1. Edit rescue in indentation-significant files (Python, YAML, Makefile, ...) applies a whitespace match only when the indentation shifts uniformly.
- handoff 0.2.1: prices from the shared table; the file name's date on the transcript path uses the engine's time zone.
- coach 0.1.1: the hint ledger's month folder follows the engine's time zone.
- radar 0.2.1, inbox-batcher 0.2.1, suite 0.1.1, lean-sessions 0.1.2, sdd-kit 0.2.2: READMEs and scripts use generic paths; READMEs describe lean-gate 1.4's defaults. radar's `live-wake.ps1` defaults to the current folder.
- `scripts/typecheck-mod.ps1` finds `tsc` from `-Tsc`, a local TypeScript, or `PATH`.
- Dated working notes left the repository. The root README is rewritten for a public reader.

### Removed

- lean-gate's committed test fixture of Claude Code's tool descriptions (now a local, gitignored file).
- Sample outputs of the handoff probe under `scripts/probes/handoff-fork/`.

## 2026-11-22

- tiering-guard 1.4.0: a model or effort the caller gives always stands; an effort of high or more with no model routes as judgment. New `tiering-guard:session` agent type for the session's own model, on purpose. xhigh and max ask only at a fan-out (`fanOutAsk`, default 10). The route is toasted at launch.

## 2026-10-22 to 2026-10-23: first builds

Built and checked in the terminal, the desktop app in part.

- **usage-meter** 1.0 to 1.4: the local ledger, status entry, band and `/meter` pane; backfill from past transcripts; `/meter-report`; the cache pack (keeper, price tags before cache-breaking commands, the switchboard of live sessions, `/meter waste`); turn receipts, the budget stop and `/meter ask`.
- **lean-gate** 1.0 to 1.3: extensions off until turned on, per repo or everywhere; deferral of heavy built-in tools; hook contexts; reload-safe answers; opt-in description trims; the late-load tip.
- **tiering-guard** 1.0 to 1.3: model defaults per agent type, the effort dialog, the Haiku router, the sibling stagger, the Workflow price check, tiered agent types.
- **radar** 0.1 to 0.2: the zero-token watcher for git, the PR and CI, with wake-up turns.
- **papercut** 1.0: Edit rescue, shell guards, the loop breaker.
- **shadow-undo** 0.1 to 0.2: snapshots before shell and agent writes, `/snapback`.
- **handoff** 0.1 to 0.2: handoffs written from the cache, the review pane, fresh start, file-backed compaction with `recall`.
- **coach** 0.1, **inbox-batcher** 0.1 to 0.2, **suite** 0.1 (the `/suite` check pane and a `demo` command in each mod).
- **lean-sessions** 0.1 and **sdd-kit** 0.1 to 0.2: manager and lane skills; `sdd-task`, `sdd-wave` and `branch-review` as Workflow scripts, installed per repo from a profile.
