<picture><source media="(prefers-color-scheme: dark)" srcset="assets/papercut/banner-dark.svg"><img src="assets/papercut/banner-light.svg" alt="papercut, flow level"></picture>

[Tare](../../README.md) › [docs](../README.md) › flow › papercut · [next: checks →](checks.md)

**Stops the shell and Edit slips that fail every time, and flags waste where it starts.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | on at flow and above | `papercut`: `auto` · `on` · `off` | none |

<img src="assets/papercut/demo.svg" alt="A Bash command with an unclosed quote is refused before it runs, and the refusal names the fix and the setting that turns the rule off." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Refusal | A doomed command never runs; the model gets the fix: `A single quote opened on line 3 is never closed` |
| Edit note | A missed Edit, retried once and applied: `new_string indented by 4 to match` |
| Loop note | One error, third time this turn: `papercut: this same error has come back 3 times in this turn.` |
| Waste hint | One line on the result where waste starts: `papercut: wait #3 this turn. Each wait costs a whole call` |

No band, pane or status segment. Nothing shows until a rule fires; the notes and hints are for the model.

## What it saves

The refusal rules, measured on 5,700 past transcripts on Windows (92,000 shell commands) with `node --experimental-strip-types scripts/probes/papercut-sweep.mjs`. A refusal counts as right when the command did fail:

| Rule | Would refuse | Really failed | Ran fine |
|---|---|---|---|
| Command length over 7,500 | 191 | 179 | 12 |
| Bash quotes | 45 | 45 | 0 |
| PowerShell `&&` | 4 | 4 | 0 |

Together the length rule and the quote scan would have refused 210 of the 228 "unexpected EOF" failures in that history, each one a failed call plus the call that reacted to it. The git rule needs the working directory, which a transcript does not hold; 65 commands there failed with "not a git repository".

The waste hints: not measured yet. The hint ledger counts how often each pattern showed and how often it came back after a hint (`again`); comparing those counts across sessions with `papercutHints` on and off would measure it.

## Turn it on

It comes with Tare; there is nothing separate to install. The flow level includes it: `/tare level flow`, or set the `papercut` option to `on`.

## Commands

None.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while papercut is on.

| Option | Default | What it does |
|---|---|---|
| `papercutEditRescue` | on | Retry an Edit that missed only on line endings or whitespace |
| `papercutPythonEncoding` | on | Set `PYTHONIOENCODING=utf-8` once per session (Windows only) |
| `papercutBashMaxChars` | `7500` | Longest Bash command (Windows only); 0 turns the rule off |
| `papercutBashQuotes` | on | Refuse a Bash command that ends inside a quote |
| `papercutGitRepo` | on | Refuse git outside a repository (Bash and PowerShell) |
| `papercutPowershell51` | on | Refuse `&&`, `\|\|`, `??` where the PowerShell tool is 5.1 |
| `papercutPowershellEdition` | `auto` | `auto`, `5.1` or `7`; see How it works |
| `papercutLoopBreaker` | `hint` | Same error repeated: `hint`, `stop` or `off` |
| `papercutLoopLimit` | `3` | Repeats of one error before the loop breaker acts (2 or more) |
| `papercutHints` | on | The waste hints; off, none of the hint settings below apply |
| `papercutSleepAt` | `3` | Hint on the Nth wait in a turn; 0 turns it off |
| `papercutSliceAt` | `4` | Hint on the Nth `sed -n` slice of one file in a turn; 0 off |
| `papercutEditAt` | `3` | Hint on the Nth lone Edit in a row; 0 off |
| `papercutStatusSeconds` | `30` | Hint on a `git status` this soon after the last; 0 off |
| `papercutCooldownMinutes` | `10` | Before the same kind of hint comes again |
| `papercutMaxHints` | `12` | Hints per session, all kinds together |
| `papercutLedger` | on | Keep the per-session hint ledger |

Every refusal names the setting that turns its rule off, by its short name: "papercut's `bashQuotes` setting" is `papercutBashQuotes`. A Bash or PowerShell command that ends with `# papercut-ok` is never refused.

</details>

<details><summary><b>How it works</b></summary>

Hooks on `tool.call` check a command before it runs and read an Edit's result after; `session.start` sets the Python encoding; `turn.start` resets the counts. A failure inside papercut lets the call through unguarded.

**Guards.**

- **Edit rescue** (everywhere). An Edit that fails with "String to replace not found" is retried once: first with line endings ignored, then with whitespace ignored (trailing blanks, runs of spaces, indentation). It is applied only when exactly one place in the file matches; two matches, `replace_all`, or no match leave the engine's error as it was. When the indentation differs by one uniform shift, `new_string` moves by the same shift; otherwise it is kept as written, and the note says which. In indentation-significant files (`.py`, `.pyi`, `.yml`/`.yaml`, Makefile, `.haml`, `.pug`, `.coffee`, `.sass`, `.styl`, `.slim`, `.nim`, `.mk`) a whitespace match is applied only on a uniform shift.
- **Bash quotes** (everywhere). A Bash command that ends inside a quote is refused with the hint to put the text in a file. Heredoc bodies, comments, `$( )`, `${ }` and `$'...'` are read the way bash reads them; anything the scan cannot judge passes.
- **git outside a repository** (everywhere). `git status`, `git diff` and the like are refused when the session's working directory is in no repository, naming the directory and suggesting `git -C <path>`. Passed: `init`, `clone`, `config`, `version`, `help`, `ls-remote` and a few others; `-C`, `--git-dir`, `--work-tree`, `GIT_DIR=`; `--no-index`; any command that changes directory first. Only git's own "not a git repository" counts as outside; the answer is cached for 30 seconds per directory.
- **Command length** (Windows only). A Bash command over `papercutBashMaxChars` characters is refused: the Bash tool cuts long commands there and the shell fails with "unexpected EOF". The hint is to write the text to a file with the Write tool.
- **PowerShell 5.1** (5.1 only). `&&`, `||` or `??` in a PowerShell command is refused with the 5.1 form, such as `cmd1; if ($?) { cmd2 }`. Strings, here-strings and comments are skipped. On `auto`, papercut reads the edition from the PowerShell tool's own description; when that does not say, it assumes 5.1 on Windows and 7 elsewhere.
- **Python encoding** (Windows only). At session start, `PYTHONIOENCODING=utf-8` is set once, unless it is set already: Windows Python prints in the console's code page and fails on non-ASCII text.
- **Loop breaker** (everywhere). Each error is reduced to a signature (numbers, paths and quoted names blanked). The `papercutLoopLimit`-th repeat in one turn, and every third repeat after it, gets a note (`hint`), or ends the turn with a toast (`stop`, main thread only; a subagent gets the note). papercut's own refusals count; a user's "no" or a permission denial never does. Counts start over each turn.

**Waste hints.** What they aim at, over 417 past main threads (`node scripts/analysis/waste-census.mjs --detail "poll|sleep|read/search"`): 4,951 Bash status polls, 741 sleep or wait calls, 2,229 `sed -n` slices and 7,567 Edit results.

- **Waits**: a `sleep` or `Start-Sleep` call, alone or inside an until/while loop, in Bash or PowerShell. With radar on, the hint says radar starts a turn when CI finishes or a review lands, so the model can end its turn instead of polling.
- **Slices**: `sed -n 'A,Bp' file` in Bash, counted per file; `cat file | sed -n ...` counts too. A Read of the file starts the count again.
- **Lone Edits**: an Edit that came in a response of its own, after another such Edit. A Read, a shell call or a parallel batch in between ends the streak. Calls that start while another runs, or within 1.2 s of one ending, belong to one response.
- **Quick git status**: a `git status` within `papercutStatusSeconds` of the last, when only reads ran in between. Any call that may write (an Edit, a Write, a shell command not on the read-only list) clears the memory.

The hints only observe; they never change or deny a call. When a pattern passes its threshold and the rate limit agrees, the hint waits under the call's `tool_use_id`, and a `session.append` hook adds it to that result's text before the row is stored, so the transcript, the next request and the prompt cache all see one stable row. A subagent's results get hints for its own calls. One kind of hint waits `papercutCooldownMinutes` before it comes again, with at most `papercutMaxHints` per session.

**The ledger.** One file per session at `<Claude config dir>/coach/<YYYY-MM>/<session id>.json`, rewritten every 30 seconds while something changed, and at session end:

```json
{ "session": "...", "started": 1792784228862,
  "seen":       { "sleep": 3, "slice": 4, "edit": 0, "status": 1 },
  "suppressed": { "sleep": 0, "slice": 0, "edit": 0, "status": 0 },
  "hints": [ { "at": 1792784238214, "kind": "sleep", "n": 3, "detail": "", "agent": "main", "again": 0 } ] }
```

- `seen`: calls that matched a pattern, hinted or not.
- `suppressed`: hints that were due but held back by the cooldown or the cap.
- `again`: calls of the same pattern by the same loop after that hint, until the next one. A hint that works leaves it at 0.

</details>

<details><summary><b>Limits</b></summary>

- **Windows-only rules.** Command length and Python encoding fire only where the host's `OS` is `Windows_NT`. On macOS and Linux they never fire.
- **PowerShell 5.1 rule.** It fires only where the PowerShell tool is Windows PowerShell 5.1, by `papercutPowershellEdition` or by detection. If detection guesses wrong, set it to `7` or `5.1`.
- The 7,500 limit is a measurement on Windows, not a documented number: commands start to fail between 7,000 and 8,000 characters, and a few much longer ones ran fine.
- Edit rescue retries through the tool again, so a permission mode that asks before each edit asks again for the retry. The waste hints pass that retry by: a rescued Edit counts as the one Edit the model made (pinned by a test in `tare/tests/papercut/papercut.test.ts`).
- Claude Code already matches an LF `old_string` against a CRLF file, so the line-endings step rarely fires; the whitespace step is the one that rescues.
- The git rule reads the session's working directory; a command that `cd`s first is left alone.
- Not covered: a wrong path for `ls` or Read, "File has not been read yet" before an Edit. The loop breaker catches them when they repeat.
- A hint is a suggestion in text; the model may ignore it, and `again` counts how often it does. Each hint stays in the context, about 30 tokens; the default cap keeps that under 400.
- Lone-edit detection is by timing. The read-only list is short (git status/log/diff/show, ls, cat, grep, `sed -n`, gh views, ...), so some quick `git status` repeats go unhinted. Only `sed -n` slices in Bash count; `head`, `tail` and PowerShell slices do not.
- Hint lines start with `papercut:`; the ledger keeps its older `coach` folder name so earlier history stays readable.
- Desktop app: papercut draws nothing of its own; its notes and hints reach the model the same way there.

</details>

---
<sub>← <a href="fanout.md">fanout</a> &nbsp;·&nbsp; <b>flow</b>: <a href="radar.md">radar</a> · <a href="turf.md">turf</a> · <a href="fanout.md">fanout</a> · <b>papercut</b> · <a href="checks.md">checks</a> · <a href="shadow-undo.md">shadow-undo</a> · <a href="condense.md">condense</a> · <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <a href="checks.md">checks</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
