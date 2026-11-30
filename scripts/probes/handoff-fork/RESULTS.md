# Check 3: a fork-written handoff at 300k against the hand-written one (10-23-26)

A polish session (Opus 5.5 high, desktop) wrote `docs/handoffs/10-23-26-polish.md` at 300k context.
`truncate.mjs <session-id> 1332` copied that session's transcript up to just before the handoff Write (as a new
session id). Then:

```
claude -p "Pause here: reply with the single word ok and nothing else. Call no tools." --resume <new-session-id> --model claude-opus-5-5 --max-turns 1 --plugin-dir scripts/probes/handoff-fork/mod --output-format json
```

The probe plugin (`mod/`) forks once after that first turn with the handoff prompt in `mod/hooks/register.ts`. It writes the
fork's usage to `log.json` and its text to `fork-handoff.md` beside its `plugin.json` (both git-ignored output of a
run, not kept).

## Numbers (token counts; Opus 5.5 prices: cache read is 1/20 of input, 1h cache write 2x input)

| Call | Cache read | Cache write | Output |
|---|---|---|---|
| Resumed turn (cold: the session's own 246k was not cached; a 56k shared prefix was) | 56,280 | 245,786 | 4 |
| Fork handoff (41 s) | 288,808 | 13,261 | 4,551 |
| Hand-written handoff's Write call, original session | 295,615 | 4,179 | 4,258 (994 thinking) |

- The fork costs about an eighth of the cold resume and about the same as the hand-written Write call (which also
  needed three earlier calls of that turn to read sources).
- A fork after a resume needs one main turn first (`nothing-to-fork` before it): a cold resume cannot be handed off by
  fork without paying the rebuild. The cold-resume door therefore uses a cheaper path (a condensed transcript to
  `$.model.complete`), not a fork.
- The fork wrote 13k of cache it never reuses (the request differed from the main turn's tail by more than the
  prompt); still cheap.
- `claude -p` ended with `Error: No messages returned from query` after the hook (it held `turn.complete` for 41 s);
  the fork had answered and its files were written.

## Quality (fork's handoff against the hand-written one, the session's own first Write)

- Same facts: versions, test counts (20, 25, 11), validate and icon state, the costBase fix, the rows/inline-pane fix,
  toast prefixes, Use high first, the 24% estimate gap, the same Learned items.
- The fork is more exact on state: "nothing committed" (true at the cut; the hand-written one said "One commit" ahead
  of the commit), the last edit tested but not re-validated, and other sessions having touched the same READMEs (a
  real commit risk).
- The fork missed the hand-written one's "Conventions for the next phase" section and its "workflows untouched" line. Its resume prompt
  was self-contained and correct (P3-1, the checks, the scratch-copy rule).
- Verdict: **pass**. handoff's prompt adds "conventions or decisions the next session must follow" and keeps the review
  pane mandatory before a fresh start.

The raw artefacts of this run (session transcripts, the two handoff texts, usage logs, a weekly cost baseline) came
from private sessions and are not in the repo. `context-bands.mjs` and `find-candidates.mjs` regenerate the baseline
and the candidate sessions from your own `~/.claude/projects`.
