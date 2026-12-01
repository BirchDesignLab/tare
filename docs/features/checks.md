**Runs the check you set after each edit, so the model sees the type errors it just made in the same turn.**

Level: **flow** · inert until you set `checksEdit`, whatever the level · override with the `checks` option (`auto`, `on`, `off`)

## What you see

| Surface | What it shows |
|---|---|
| Failure note | On the Edit's result, for the model: ``checks: `npx tsc --noEmit -p .` exited 2 after this edit to src/a.ts. Its last 20 lines:`` then the errors |
| Timeout or start note | Once per command per session: ``checks: `npx eslint {file}` timed out after 20 s; the edit stands`` |
| Toast | Once at session start, a `checksEdit` that is not valid: `checks: the checksEdit setting is not JSON; no check runs until it is fixed.` |

A passing check adds nothing. No band, pane, status segment or command. The notes are for the model; you see them only in the transcript.

## What it saves

Not measured yet. What it aims at: the turn where the model edits, ends, and a later typecheck or test run (yours or its own) finds the error, costing a round trip to come back to it. The census counts tool errors and the calls spent on typecheck and lint commands; comparing them across sessions with `checksEdit` set and empty would measure it.

**What it costs.** Time, on every Edit or Write that matches: the call does not return until its checks have run. That is the command's own run time, at most `checksEditTimeoutSeconds` (20 s) per command. A whole-project `tsc --noEmit` on a mid-size project takes seconds; a per-file linter usually under one. Several matching entries run one after another, and parallel edits each run their own. Tokens: a failure adds up to 20 lines, each cut at 500 characters (a few hundred tokens for typical compiler output); a pass adds none.

## Turn it on

It comes with Tare at the flow level (`/tare level flow`, or set the `checks` option to `on`), but it runs nothing until you set `checksEdit` under tare in `/config`. Nothing is detected for you: no command runs that you did not write there.

```json
{ "**/*.{ts,tsx}": ["npx", "tsc", "--noEmit", "-p", "."],
  "src/**/*.py":   ["ruff", "check", "{file}"] }
```

## Commands

None.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while checks is on.

| Option | Default | What it does |
|---|---|---|
| `checksEdit` | empty | JSON: a glob to a command as an argv array, `{file}` standing for the edited file. Empty: nothing runs |
| `checksEditTimeoutSeconds` | `20` | Each check's time limit, 1 to 600 seconds; past it the edit stands and the model is told once |

**Globs** are relative to the session's folder (the one it started in). `**` spans folders, none included (`**/*.ts` matches `a.ts` and `src/x/a.ts`); `*` and `?` stay inside one folder; `{ts,tsx}` picks one. A glob with no slash matches the file name in any folder (`*.py`). Case is ignored on Windows paths. Every entry that matches runs, in the order written.

**The command** is an array: the program first, then each argument. `{file}` is replaced inside any argument (`--file={file}` works) with the edited file's path as the tool gave it. An entry with no `{file}` runs as written, for a whole-project check. A setting that is not a JSON object of glob to non-empty string array runs nothing at all and says so in a toast at session start.

</details>

<details><summary><b>How it works</b></summary>

- **When.** A `tool.call` hook on Edit and on Write, after the tool ran. Only an edit that succeeded: a refused call, or one that came back as an error (a missed `old_string`), runs nothing. An Edit that papercut rescues is checked once, on the retry that landed.
- **Main thread only.** A subagent's edits run no check: its result goes back to the agent that dispatched it, which is not the turn the person is watching, and a fan-out of writing agents would run one check per edit each. The done gate that comes later checks the turn as a whole.
- **Where.** The command runs with the session's folder as its working directory, through the engine's `$.process.run`: an argument vector, never a shell. The file name is one argument however it is spelled; quotes, spaces and `;` in it reach the program as they are.
- **Which files.** Only files inside the session's folder. A path outside it, a sibling folder with the same prefix (`demo2` beside `demo`), or a path that climbs out with `..` matches no glob and runs nothing.
- **Outcomes.** Exit 0: nothing. Any other exit: one note with the command, the exit code, the file and the last 20 lines of standard output then standard error. A command that runs past `checksEditTimeoutSeconds`, or cannot start (a wrong name, not on `PATH`): one short line, once per command per session, and the edit's result is otherwise as it was. A new session, or `/clear`, tells it again.
- **Fails open.** Whatever goes wrong inside checks, the edit's own result reaches the model unchanged; the failure goes to the debug log as `tare/checks: ...`.

**Checks.** `claude plugin test tare` runs `tare/tests/checks/checks.test.ts`: the setting's parsing, globs, the folder rule, the argv, the tail, and the hook against a recorded `process.run` (fail, pass, Write, several entries, refused and subagent edits, timeouts and a command that cannot start told once, a broken setting, a throw inside).

</details>

<details><summary><b>Limits</b></summary>

- A slow check slows every matching edit, up to its limit. Prefer a per-file command where one exists, and a narrow glob.
- `tsc` given a file name ignores `tsconfig.json`, so `tsc --noEmit {file}` checks that file with default options and can report errors the project does not have. Use `tsc --noEmit -p .` (the whole project, no `{file}`), or a tool that reads its config per file.
- Windows: with no shell, a program that is a `.cmd` script (`npx`, `eslint` from `node_modules/.bin`) may need its full name, `npx.cmd`, as radar does for `az.cmd`. Not checked on a live session yet.
- NotebookEdit, and files written by a shell command, a formatter or a subagent, run no check.
- Parallel edits each run their own check, at the same time; a whole-project command then runs once per edit.
- The model reads the note; it is not obliged to act on it. A check's output is the program's own and is not filtered.
- Desktop app: nothing is drawn; the notes reach the model the same way there.

</details>

---
<sub>Part of <a href="../../README.md">Tare</a> · flow level: <a href="radar.md">radar</a> · <a href="papercut.md">papercut</a> · <a href="shadow-undo.md">shadow-undo</a> · <a href="handoff.md">handoff</a> · <a href="check-and-doctor.md">check and doctor</a></sub>
