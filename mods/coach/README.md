# coach

**One line on the tool result where waste starts.** When a wasteful pattern begins, the mod appends a short hint to the result that showed it, before the row is stored: the prompt cache is untouched, and the model reads the line with the result. Rate-limited, one setting per hint, every hint logged.

Aimed at what our transcripts show most (`node scripts/analysis/waste-census.mjs --detail "poll|sleep|read/search"`, 417 main threads, $10.6k): status polls and waits (Bash status poll 4,951 calls and $964, sleep/wait 741 calls and $91 of reacting calls), `sed -n` slices (2,229 calls, $209), lone Edits (7,567 Edit results, $1,048 of calls). Unproven: the ledger below is how to find out whether a hint changes anything.

## What you see

Nothing in the interface. The first session after install says once, in a toast, that it is on. The model sees a line like this at the end of a tool result:

| Pattern | Starts at (setting) | The line |
|---|---|---|
| **Waits** | The 3rd `sleep` / `Start-Sleep` call in a turn, alone or inside an until/while loop (`sleepAt`) | With radar loaded: *radar watches git, the PR and CI and starts a turn when CI finishes or a review lands: end your turn instead of polling.* Without: *make one wait that exits when the condition holds (run_in_background or Monitor), or end the turn and say what you wait for.* |
| **Slices** | The 4th `sed -n 'A,Bp' file` of one file in a turn (`sliceAt`); a Read of the file starts the count again | *Read the span you need in one Read (offset and limit), or grep for it, instead of more slices.* |
| **Lone Edits** | The 3rd Edit in a row that came in a response of its own (`editAt`); a Read, a shell call or a parallel batch in between ends the streak | *Independent edits go in one response, as parallel Edit calls.* |
| **Quick git status** | A `git status` within 30 seconds of the last one, with only reads in between (`statusSeconds`) | *Nothing you ran since writes files. Reuse the last result* (with radar: *radar watches git and reports a change*). |

Every hint is one line of about 30 tokens, starting `coach: `. A subagent's results get the hints for the subagent's own calls. The model decides what to do with it.

## Rate limits

- The same kind of hint waits `cooldownMinutes` (10) before it comes again.
- At most `maxHints` (12) hints in a session, all kinds together.
- Counts start over with each turn of a loop (main thread or one subagent); the status memory is session-wide, and any call that may write (an Edit, a Write, a shell command that is not on the read-only list) clears it.

## The ledger

`~/.claude/coach/<YYYY-MM>/<session id>.json`, rewritten every 30 seconds while something changed and at session end:

```json
{ "session": "...", "started": 1792784228862,
  "seen":       { "sleep": 3, "slice": 4, "edit": 0, "status": 1 },
  "suppressed": { "sleep": 0, "slice": 0, "edit": 0, "status": 0 },
  "hints": [ { "at": 1792784238214, "kind": "sleep", "n": 3, "detail": "", "agent": "main", "again": 0 } ] }
```

- `seen`: calls that matched a pattern, hinted or not (waits and slices: every call; lone edits: the 2nd and later in a streak; status: the quick ones).
- `suppressed`: a hint that was due but held back by the cooldown or the cap.
- `again`: calls of the same pattern by the same loop after that hint, until the next hint. A hint that works leaves `again` at 0.

To judge the mod: compare `seen` per session, and the census categories above, between sessions with coach on and the weeks before.

## Settings

In `/plugin`, coach's configuration, or under `pluginConfigs["coach"]` in settings. A number of 0 turns that hint off.

| Key | Default | Meaning |
|---|---|---|
| `sleepAt` | 3 | Hint on the Nth wait in a turn |
| `sliceAt` | 4 | Hint on the Nth `sed -n` slice of one file |
| `editAt` | 3 | Hint on the Nth lone Edit in a row |
| `statusSeconds` | 30 | Hint on a `git status` this soon after the last |
| `cooldownMinutes` | 10 | Before the same hint comes again |
| `maxHints` | 12 | Per session |
| `ledger` | on | Keep the ledger |

## How it works

`tool.call` observes every call (never changes it, never denies it; a failure in the mod lets the call through) and counts the patterns. When one is past its threshold and the limiter agrees, the hint waits under the call's `tool_use_id`. A `session.append` hook on the tool-result door adds it to that result's text block before the row is stored, so the transcript, the next request and the cache all see one stable row. radar counts as loaded when a `/radar` command exists.

A "response of its own" is told by timing: calls that start while another runs, or within 1.2 s of one ending, belong to one response; a model step takes longer than that.

## Install

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install coach@generic-build-tools --scope user
```

lean-gate hides new mods: `/lean on coach all` turns it on.

## Limits

- The hint is a suggestion in text; the model may ignore it (that is what `again` counts).
- Each hint adds about 30 tokens to the context from then on; the cap keeps that under 400.
- Lone-edit detection is by timing and counts a serial batch of edits that the engine runs one after another as one response only when they start within 1.2 s of each other.
- Read-only shell commands are a short list (git status/log/diff/show, ls, cat, grep, sed -n, gh views, ...); anything else counts as writing and clears the git status memory, so some quick repeats go unhinted.
- Only `sed -n` slices of one file count; `grep -n`, `head`/`tail` and PowerShell slices do not.
- No icon yet (the shared icon script is another session's file).
