# papercut

**Small guards against errors that cost a round trip.** An Edit that misses on line endings or whitespace is retried once; the Windows slips that fail every time (a command too long for the Bash tool, unbalanced quotes, git outside a repository, PowerShell 7 syntax on 5.1) are refused at once with the fix; the same error three times in a turn is hinted or stopped.

Measured on our 5,700 transcripts (92,000 shell commands, `node --experimental-strip-types scripts/probes/papercut-sweep.mjs`): tool errors were 1,833 calls (2.8%), $260 of reacting calls.

## What you see

Nothing, until a rule fires. There is no band, pane or status entry. The first session after install says once, in a toast, that it is on.

| Rule | When | What the model gets |
|---|---|---|
| **Edit rescue** | An Edit fails with "String to replace not found" | The Edit is retried once with line endings ignored, then whitespace (trailing blanks, spacing, indentation) ignored. Applied only when exactly one place matches; the result carries a note saying what was relaxed and how `new_string` was adjusted. Two matches, `replace_all`, or no match: the engine's error stands. |
| **Python encoding** | Session start | `PYTHONIOENCODING=utf-8` is set once, unless you set it already. |
| **Command length** | A Bash command over 7,500 characters | Refused: the Bash tool cuts long commands and the shell fails with "unexpected EOF"; write the text to a file with the Write tool. |
| **Bash quotes** | A Bash command that ends inside a quote | Refused with the same hint. Heredoc bodies, comments, `$( )` and `$'...'` are understood; anything the scan cannot judge passes. |
| **git outside a repository** | `git status`, `git diff` and the like where the working directory is in no repository | Refused, naming the directory, with `git -C <path>`. `git init`, `clone`, `config`, `-C`, `--git-dir`, a `cd` in the command, `--no-index` pass. |
| **PowerShell 5.1** | `&&`, `\|\|` or `??` in a PowerShell command | Refused with the 5.1 form (`cmd1; if ($?) { cmd2 }`). Strings, here-strings and comments are skipped. |
| **Loop breaker** | The same error (numbers, paths and quoted names blanked) the third time in one turn | `hint`: a note on that result, again every third repeat. `stop`: the turn ends with a toast (main thread; a subagent gets the hint). A user's "no" is never counted. |

Every refusal says which setting turns the rule off. The Bash and PowerShell refusals also accept a trailing `# papercut-ok` on the command.

## How well the rules aim

From the sweep over our history (a refusal counts as right when the command did fail):

| Rule | Would refuse | Really failed | Ran fine |
|---|---|---|---|
| Command length over 7,500 | 191 | 179 | 12 |
| Bash quotes | 45 | 45 | 0 |
| PowerShell `&&` | 4 | 4 | 0 |

Together the length rule and the quote scan would have refused 210 of the 228 "unexpected EOF" failures in history. The git rule needs the working directory, which a transcript does not hold: 65 commands failed with "not a git repository".

## Settings

In `/plugin`, papercut's configuration, or under `pluginConfigs["papercut"]` in settings:

| Key | Default | Meaning |
|---|---|---|
| `editRescue` | on | The Edit retry |
| `pythonEncoding` | on | Set `PYTHONIOENCODING` |
| `bashMaxChars` | 7500 | Longest Bash command; 0 turns the rule off |
| `bashQuotes` | on | Refuse unbalanced quotes |
| `gitRepo` | on | Refuse git outside a repository (Bash and PowerShell) |
| `powershell51` | on | Refuse `&&`, `\|\|`, `??`; turn off where the PowerShell tool is PowerShell 7 |
| `loopBreaker` | `hint` | `hint`, `stop` or `off` |
| `loopLimit` | 3 | Repeats before the loop breaker acts |

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install papercut@generic-build-tools --scope user
```

lean-gate hides new mods: `/lean on papercut all` turns it on.

## Limits

- Edit rescue retries through the tool path again, so a mode that asks before each edit asks again for the retry.
- Engine 2.1.308 already matches an LF `old_string` against a CRLF file, so the line-endings step rarely fires; the whitespace step (trailing blanks, tabs against spaces, indentation) is the one that rescues. When the indentation differs by a different amount on different lines, `new_string` is kept as written and the note says so.
- The git rule reads the session's working directory; a command that `cd`s first is left alone.
- The length limit is a measurement, not a documented number: 7,000 to 8,000 characters is the band where commands start to fail, and a few long commands (31k, 46k) ran fine.
- Not covered: a missing path or wrong directory for `ls` and `Read` (about 120 errors), the Browser pane being hidden (about 140), "File has not been read yet" before an Edit (25). The loop breaker catches them when they repeat.
