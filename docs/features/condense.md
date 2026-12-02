<picture><source media="(prefers-color-scheme: dark)" srcset="assets/condense/banner-dark.svg"><img src="assets/condense/banner-light.svg" alt="condense, flow level"></picture>

[Tare](../../README.md) › [docs](../README.md) › flow › condense · [next: handoff →](handoff.md)

**A long test, lint or build run that passed reaches the model as its first and last lines; the whole output waits in a file.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | off until you set `condenseMode` to `on`, even at flow and above | `condense`: `auto` · `on` · `off` | none |

## What is hidden from the model, and when

Only when all of these hold:

- `condenseMode` is `on`;
- the call is Bash or PowerShell, and the whole command is a recognised runner (below);
- the run passed: the tool reported no error (a non-zero exit is an error), no special exit code, not interrupted, not sent to the background, not already saved to a file by Claude Code;
- no line in it reads like a failure or a warning (`FAIL`, `1 failed`, `warning:`, `error[E0308]:`, `✖ 3 problems`, `3 Warning(s)`);
- stdout and stderr together run past `condenseMinLines` lines (60);
- the command does not end with `# condense-off`.

Then the model sees, of each stream longer than 26 lines, the first 5 and the last 20, with one line between them saying how many lines were left out and where they are. One more line, after the result, gives the counts and the file. Nothing else is ever condensed: no failing run, no git output, no listing, nothing unrecognised.

| Surface | What it shows |
|---|---|
| Tool result (model) | `... 287 lines left out by tare condense; full output: ~/.claude/tare/condense/<session>/3.txt ...` between the head and the tail |
| Context line (model) | `condense: this Bash run passed and printed 312 lines; the result keeps the first 5 and last 20. The full output is in <path>: Read it (with offset and limit) if you need the middle. To get a run uncut, end the command with "# condense-off".` |
| Debug log | `tare/condense: Bash run of 312 lines condensed; full output in <path>` |

The transcript keeps the condensed result too: that is what the model read.

## How to get it back

- **This run:** the full output is in `~/.claude/tare/condense/<session id>/<n>.txt` (under `CLAUDE_CONFIG_DIR` when set), the command on its first line, then stdout, then stderr. The model can Read it; so can you.
- **One command uncut:** end it with `# condense-off`.
- **Everything uncut:** set `condenseMode` back to `off` (the default), or the `condense` option to `off`.

The files are not pruned: delete the folder when you no longer want them.

## Recognised runners

The table is `tare/hooks/features/condense/patterns.ts`, tested in `tare/tests/condense/patterns.test.ts`.

| Runner | Forms |
|---|---|
| npm, pnpm, yarn, bun | `test`, `t`, and scripts named `test`, `build`, `lint`, `typecheck` (with a `:suffix`), `run <script>`, pnpm's `-r` and `--filter`; `bun test`, `bun build` |
| Node | `node --test` |
| JavaScript | `vitest` (run), `jest`, `tsc`, `eslint`, also through `npx`, `bunx`, `pnpm exec`, `yarn <bin>`, `node_modules/.bin/` |
| Python | `pytest`, `python -m pytest`, `uv run`, `poetry run`, `pipenv run` |
| Rust | `cargo test`, `build`, `check`, `clippy`, `nextest run` |
| Go | `go test`, `build`, `vet` |
| .NET | `dotnet test`, `dotnet build` |
| Claude Code | `claude plugin test` |

It is conservative: when in doubt, the run passes whole. A command is a runner only when every `&&` link is a runner or a `cd`/environment step and the last link is a runner. A pipe, `||`, `;` after a runner (it would hide the runner's exit status), backgrounding, `$(...)`, a heredoc or a redirect to a file all say no; so do flags that make a listing or a watcher (`--list...`, `--show...`, `--print...`, `--watch`, `--collect-only`, `--help`). `npm run dev`, `cargo run`, `npm install` are not runners.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while condense is on at the level in force.

| Option | Default | What it does |
|---|---|---|
| `condenseMode` | `off` | `on` condenses as above; `off` touches nothing |
| `condenseMinLines` | `60` | Runs at or under this many lines (stdout and stderr together) pass whole; under 30 counts as 30 |

</details>

<details><summary><b>How it works</b></summary>

- **Where.** A `tool.call` hook at order 65, after the tool ran (`next`). Hooks outside it (papercut, shadow-undo, radar) see the condensed result; radar's in-place `git status` answers never reach it.
- **The result.** A copy of the tool's own record with `stdout` and `stderr` shortened and every other field kept, plus one `context` line after any that hooks beneath it added. On Claude Code 2.1.311 a copy like this was checked live against the Bash tool's output schema: it passes, and the model read the cut output and the context line. A record that does not fit the schema would reach the model as an error, which is why condense never builds one of its own.
- **Numbering.** `<n>` counts up per session, starting after the highest number already in the folder.
- **Fails open.** If the file cannot be written, or anything else throws, the model gets the untouched result and the debug log says why.

**Checks.** `claude plugin test tare` (`tare/tests/condense/`).

</details>

<details><summary><b>Limits</b></summary>

- Exit 0 is read from the result: Claude Code's shell tools report a non-zero exit as an error and carry no exit code. A runner that prints a failure and still exits 0 is caught only by the failure-line check.
- Outputs too large for Claude Code to inline (it saves those to a file of its own and keeps a head and tail) are left as Claude Code made them.
- Warnings in a passing run keep the whole output; a project that always warns gets little from condense.
- A condensed shell result loses its read-only flag (Claude Code sets it only on its own results, never on a hook's), so radar counts that call as a write; the runs condense cuts (tests, lints, builds) are rarely held read-only in the first place.
- Savings are unmeasured. The census of shell calls by class (test and build runs) before and after would measure it.

</details>

---
<sub>← <a href="shadow-undo.md">shadow undo</a> &nbsp;·&nbsp; <b>flow</b>: <a href="radar.md">radar</a> · <a href="turf.md">turf</a> · <a href="fanout.md">fanout</a> · <a href="papercut.md">papercut</a> · <a href="checks.md">checks</a> · <a href="shadow-undo.md">shadow-undo</a> · <b>condense</b> · <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <a href="handoff.md">handoff</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
