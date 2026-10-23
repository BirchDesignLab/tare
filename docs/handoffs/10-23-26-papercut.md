# Handoff 10-23-26: papercut 1.0.0 (phase 3, idea 9)

## State

- Branch `master`, no remote, not pushed. Commits: `5e8156a` (the mod, its README, the sweep script, the marketplace entry) and the commit with this handoff and a README note.
- **papercut 1.0.0 is installed at user scope** (the user asked the ideas session directly: "install them plese"), read from `mods/papercut`. lean-gate hides new mods: **the user runs `/lean on papercut all`**.
- Checks: `claude plugin test` 38 pass; `claude plugin validate` passes (only warning: no icon); `scripts\typecheck-mod.ps1 mods\papercut` clean.
- No icon (the shared `scripts/icons/make-icons.mjs` was off limits for this session): add an entry there when polishing.

## What it does

| Rule | Setting | Seen live (fresh headless 2.1.308 sessions, `--plugin-dir mods/papercut`, Haiku) |
|---|---|---|
| Edit rescue (line endings, then whitespace; unique match only; note to the model) | `editRescue` | Control without the mod: "String to replace not found". With it: applied, note says trailing blanks, a tab and indentation differed. |
| `PYTHONIOENCODING=utf-8` once | `pythonEncoding` | Not seen (needs a Python run); unit-tested |
| Bash command over 7,500 chars refused (write it to a file) | `bashMaxChars` | Unit-tested; 191 refusals / 179 real failures in history |
| Bash command ending inside a quote refused | `bashQuotes` | `echo it's here` refused with the hint |
| git outside a repository refused, naming the cwd | `gitRepo` | `git status` in a non-repo cwd refused; after a `cd` that did not stick (the shell resets to the session cwd) it refused again, correctly |
| PowerShell `&&` `\|\|` `??` refused with the 5.1 form | `powershell51` | `Get-Date && Get-Date` refused |
| Same error 3 times in a turn: hint (default) or stop | `loopBreaker`, `loopLimit` | Hint arrived on the third missing-file Read. `stop` is unit-tested only. |

Every refusal names its setting; Bash and PowerShell also take a trailing `# papercut-ok`.

## Found on the way

- **Most bash "unexpected EOF" errors are the Bash tool cutting long commands, not unbalanced quotes.** Of 228 failures in history, commands past about 7,500 characters fail (7,000-7,500: 2 of 40; 7,500-8,000: 16 of 29; past 8,000: 110 of 111), heredoc or not. A few 31k to 46k commands ran fine, so the limit is a band, not a rule. This session hit it twice (a 9k and a 12k heredoc). The length rule plus the quote scan would have refused 210 of the 228. `scripts/probes/papercut-sweep.mjs` replays the rules over the transcripts (needs `node --experimental-strip-types`).
- Engine 2.1.308 already matches an LF `old_string` against a CRLF file; the line-endings step rarely fires.
- The whitespace re-indent applies only when every line differs by the same prefix. A model old_string whose indent differs by a different amount per line (live test: closing brace at column 0, body indented 2 against 4) keeps `new_string` as written; the note says so.
- Windows PowerShell 5.1 splits a `-p "..."` prompt with double quotes at the quotes: pipe the prompt through stdin (`Get-Content -Raw f | claude -p`) for live checks.
- A mod's `tool.call` hook can call `$.tool.call` for the retry; the in-flight set stops it rescuing its own retry. The retry returns `{ result, context }` (not the inner `ref`), and `context` carries the note to the model.
- Test kit: every `$` call the module makes needs a stand-in (`session.cwd`, `env.get`, `env.set` answers `{ value: {} }`, `fs.read`, `process.run`, `turn.start` answers `{ turnId }`, `turn.abort`); call `mock.store(on)` once per test.
- The Bash tool's commands in this repo's own sessions: a heredoc body with an odd apostrophe is fine; length is the trap.

## Open

1. User: `/lean on papercut all`.
2. Counts per rule are not shown anywhere (no status entry, by design: the footer is crowded). If wanted, a `/papercut` line with this session's counts.
3. Not covered: wrong-directory `ls` and `Read` paths (~120 errors), the hidden Browser pane (~140), "File has not been read yet" (25). The loop breaker catches repeats.
4. Measure before claiming savings: rerun `node scripts/analysis/waste-census.mjs` after a few weeks and compare the tool-error section (1,833 errors, $260 before).
5. Icon, screenshot.
