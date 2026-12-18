<img src="assets/checks/banner.svg" alt="checks, flow level">

[Tare](../../README.md) › [docs](../README.md) › flow › checks · [next: shadow undo →](shadow-undo.md)

**Runs the check you set after each edit, so the model sees the type errors it just made in the same turn; and, if you set one, your test command when a turn that edited is done.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | inert until you set `checksEdit` or `checksDone`, whatever the level | `checks`: `auto` · `on` · `off` | none |

## What you see

| Surface | What it shows |
|---|---|
| Failure note | On the Edit's result, for the model: ``checks: `npx tsc --noEmit -p .` exited 2 after this edit to src/a.ts. Its last 20 lines:`` then the errors |
| Timeout or start note | Once per command per session: ``checks: `npx eslint {file}` timed out after 20 s; the edit stands`` |
| Toast | Once at session start, a `checksEdit` that is not valid: `checks: the checksEdit setting is not JSON; no check runs until it is fixed.` (the same for `checksDone`) |
| Done toast | After each run of the done gate: ``checks: `npm test` passed.``, or ``checks: `npm test` failed (exit 1); follow-up turn 1 of 1 started (it costs tokens you did not type).`` |
| Follow-up turn | A turn the done gate starts, from the tare plugin: ``checks (done gate): the work was reported done, but `npm test` fails (exit 1). Its last 40 lines:`` then the output, and the ask to fix it or say in a line that it cannot |
| Still fails | Once per prompt you type, when the follow-ups are used up: ``checks: `npm test` still fails (exit 1) after 1 follow-up turn; over to you.`` |

A passing edit check adds nothing. No band, pane, status segment or command. The edit notes are for the model; you see them only in the transcript.

## What it saves

Not measured yet. What it aims at: the turn where the model edits, ends, and a later typecheck or test run (yours or its own) finds the error, costing a round trip to come back to it. The census counts tool errors and the calls spent on typecheck and lint commands; comparing them across sessions with `checksEdit` set and empty would measure it.

**What it costs.** Time, on every Edit or Write that matches: the call does not return until its checks have run. That is the command's own run time, at most `checksEditTimeoutSeconds` (20 s) per command. A whole-project `tsc --noEmit` on a mid-size project takes seconds; a per-file linter usually under one. Several matching entries run one after another, and parallel edits each run their own. Tokens: a failure adds up to 20 lines, each cut at 500 characters (a few hundred tokens for typical compiler output); a pass adds none.

**What the done gate costs: tokens you did not type.** Each follow-up turn is an ordinary turn of the session, on its model and at its price, and lands in the ledger: it reads the whole context once (a cached read of the session's prefix, or a full write when the cache has gone cold) and then works like any turn. At most `checksDoneRetries` (1) of them per prompt you type. A pass costs no tokens, only the command's run time after the turn ended (it never delays the answer: the run starts once the turn is over).

## Turn it on

It comes with Tare at the flow level (`/tare level flow`, or set the `checks` option to `on`), but it runs nothing until you set `checksEdit` under tare in `/config`. Nothing is detected for you: no command runs that you did not write there.

```json
{ "**/*.{ts,tsx}": ["npx", "tsc", "--noEmit", "-p", "."],
  "src/**/*.py":   ["ruff", "check", "{file}"] }
```

The done gate is separate and also off until you set `checksDone`, a command as an array:

```json
["npm", "test"]
```

## Commands

None.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while checks is on.

| Option | Default | What it does |
|---|---|---|
| `checksEdit` | empty | JSON: a glob to a command as an argv array, `{file}` standing for the edited file. Empty: nothing runs |
| `checksEditTimeoutSeconds` | `20` | Each check's time limit, 1 to 600 seconds; past it the edit stands and the model is told once |
| `checksDone` | empty | JSON: a command as an argv array. Run when a turn that edited a file ends with an answer; a failure starts a follow-up turn, which costs tokens you did not type. Empty: nothing runs |
| `checksDoneTimeoutSeconds` | `120` | The done check's time limit, 1 to 600 seconds; past it you are told once per session and no turn starts |
| `checksDoneRetries` | `1` | Follow-up turns per prompt you type, 0 to 5; 0 makes a failure a toast only |

**Globs** are relative to the session's folder (the one it started in). `**` spans folders, none included (`**/*.ts` matches `a.ts` and `src/x/a.ts`); `*` and `?` stay inside one folder; `{ts,tsx}` picks one. A glob with no slash matches the file name in any folder (`*.py`). Case is ignored on Windows paths. Every entry that matches runs, in the order written.

**The command** is an array: the program first, then each argument. `{file}` is replaced inside any argument (`--file={file}` works) with the edited file's path as the tool gave it. An entry with no `{file}` runs as written, for a whole-project check. A setting that is not a JSON object of glob to non-empty string array runs nothing at all and says so in a toast at session start.

</details>

<details><summary><b>How it works</b></summary>

- **When.** A `tool.call` hook on Edit and on Write, after the tool ran. Only an edit that succeeded: a refused call, or one that came back as an error (a missed `old_string`), runs nothing. An Edit that papercut rescues is checked once, on the retry that landed.
- **Main thread only.** A subagent's edits run no check: its result goes back to the agent that dispatched it, which is not the turn the person is watching, and a fan-out of writing agents would run one check per edit each. The done gate (below) checks the main turn as a whole.
- **Where.** The command runs with the session's folder as its working directory, through the engine's `$.process.run`: an argument vector, never a shell (on Windows a `.cmd` or `.bat` program is the one exception: see Limits). The file name is one argument however it is spelled; quotes, spaces and `;` in it reach the program as they are.
- **Which files.** Only files inside the session's folder. A path outside it, a sibling folder with the same prefix (`demo2` beside `demo`), or a path that climbs out with `..` matches no glob and runs nothing.
- **Outcomes.** Exit 0: nothing. Any other exit: one note with the command, the exit code, the file and the last 20 lines of standard output then standard error. A command that runs past `checksEditTimeoutSeconds`, or cannot start (a wrong name, not on `PATH`): one short line, once per command per session, and the edit's result is otherwise as it was. A new session, or `/clear`, tells it again.
- **Fails open.** Whatever goes wrong inside checks, the edit's own result reaches the model unchanged; the failure goes to the debug log as `tare/checks: ...`.

**The done gate** (`done.ts`, its own hooks, none while `checksDone` is empty):

- **When.** At a main-thread `turn.complete` whose reason is `answer`, when that turn made at least one Edit, Write or NotebookEdit that succeeded on the main thread. The gate counts those itself from `tool.call`: the engine's turn end does not say what the turn touched. The command runs after the turn has ended, never inside it, with the session's folder as its working directory and no shell.
- **What runs nothing.** A turn interrupted, refused or ended by an API error; a subagent's turn, and a main turn whose only edits were a subagent's; a turn whose answer's last line ends in a question mark, read as a question to you (the engine does not say a turn asked the person something, so the gate reads the answer); a turn that ended while the gate's previous run was still going.
- **Follow-up turns.** A failure starts one turn through `$.prompt.submit` carrying the last 40 lines (each cut at 500 characters). At most `checksDoneRetries` per prompt you type, counted across the follow-ups themselves: a follow-up that edits and still fails can start the next only while the count allows. The gate's own prompt never counts as yours, nor do turns from radar, inbox-batcher, peers or schedules. When the count is spent, one toast says it still fails, once per prompt you type. If you type while the command is still running, its failure is only a toast: you have moved on.
- **Timeouts and commands that cannot start** are one toast each, once per session, and never start a turn.
- **Fails open.** Whatever goes wrong inside the gate, the turn ends as it would have; nothing is held in flight.

**Checks.** `claude plugin test tare` runs `tare/tests/checks/checks.test.ts`: the setting's parsing, globs, the folder rule, the argv, the tail, and the hook against a recorded `process.run` (fail, pass, Write, several entries, refused and subagent edits, timeouts and a command that cannot start told once, a broken setting, a throw inside), `tare/tests/checks/winshell.test.ts`: which heads need `cmd` on Windows, the escaping of one argument, the argv the runner starts there and elsewhere, and the edit check through a recorded `process.run` on both, and `tare/tests/checks/done.test.ts`: the done setting, the question reading, and the gate against a recorded `process.run` and `prompt.submit` (a pass, no edit, each other way a turn ends, subagents, the follow-up's tail, the retry count across follow-ups and its reset by a typed prompt, `doneRetries` 0, timeouts and a command that cannot start, one run at a time, a broken setting, a throw inside).

</details>

<details><summary><b>Limits</b></summary>

- A slow check slows every matching edit, up to its limit. Prefer a per-file command where one exists, and a narrow glob.
- `tsc` given a file name ignores `tsconfig.json`, so `tsc --noEmit {file}` checks that file with default options and can report errors the project does not have. Use `tsc --noEmit -p .` (the whole project, no `{file}`), or a tool that reads its config per file.
- Windows: Node cannot start a `.cmd` script without a shell (`npx` is ENOENT, `npx.cmd` is EINVAL), so a rule whose program is `npx`, `npm`, `pnpm`, `yarn`, `tsc`, `eslint` or `prettier`, or any name ending `.cmd` or `.bat`, runs as `cmd /d /c <program> <arguments>`. Write the program as the bare name or its `.cmd` name; a path such as `./node_modules/.bin/eslint.cmd` works if it has no space. The file name is made safe for cmd (`& ^ ( ) | < > % !` escaped; a name with spaces is quoted for you), and a file whose name has a double quote or a line break, or spaces with a `%` or `!`, is not checked: the note says it could not start. A `.exe` and every other platform run as written. Checked against Node's own spawn; not on a live session.
- NotebookEdit, and files written by a shell command, a formatter or a subagent, run no edit check. The done gate counts NotebookEdit, but a turn that changed files only through a shell command (`sed -i`, a generator) is not seen as an edit and runs nothing.
- The done gate reads a question from the answer's last line: a turn that ends "Want me to push?" runs nothing, and an answer whose last line is a statement runs the command even if it asked something higher up.
- A follow-up turn's tokens are not yours to approve turn by turn: `checksDoneRetries` 0 keeps the gate to toasts.
- Windows: `npm`, `npx` and the other script programs above go through `cmd /d /c` for the gate too, so `["npm", "test"]` and `["npm.cmd", "test"]` both work.
- Parallel edits each run their own check, at the same time; a whole-project command then runs once per edit.
- The model reads the note; it is not obliged to act on it. A check's output is the program's own and is not filtered.
- Desktop app: nothing is drawn; the notes reach the model the same way there.

</details>

---
<sub>← <a href="papercut.md">papercut</a> &nbsp;·&nbsp; <b>flow</b>: <a href="radar.md">radar</a> · <a href="turf.md">turf</a> · <a href="fanout.md">fanout</a> · <a href="papercut.md">papercut</a> · <b>checks</b> · <a href="shadow-undo.md">shadow-undo</a> · <a href="condense.md">condense</a> · <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <a href="shadow-undo.md">shadow undo</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
