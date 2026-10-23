# Check 3: a fork-written handoff at 300k against the hand-written one (10-23-26)

Session `1e2e2252` (phase 2 polish, Opus 5.5 high, desktop) wrote `docs/handoffs/10-23-26-polish.md` at 300k context.
`truncate.mjs 1e2e2252-c2d2-468d-bbf6-0a7dae14e130 1332` copied it up to just before that Write (new id
`bd4896fb-b000-4db5-b474-2b6fd6f9a207`). Then:

```
claude -p "Pause here: reply with the single word ok and nothing else. Call no tools." --resume bd4896fb-b000-4db5-b474-2b6fd6f9a207 --model claude-opus-5-5 --max-turns 1 --plugin-dir scripts/probes/handoff-fork/mod --output-format json
```

The probe mod forks once after that first turn with the handoff prompt in `mod/hooks/register.ts`.

## Numbers (Opus 5.5: in $4, out $20, read $0.20 per M; 1h write $8)

| Call | Read | Wrote | Out | Cost |
|---|---|---|---|---|
| Resumed turn (cold: the session's own 246k was not cached; 56k shared prefix was) | 56,280 | 245,786 | 4 | ~$1.98 |
| Fork handoff, 41 s | 288,808 | 13,261 | 4,551 | ~$0.26 |
| Hand-written handoff's Write call, original session | 295,615 | 4,179 | 4,258 (994 thinking) | ~$0.18 (plus 3 earlier calls of that turn reading sources, ~$0.06 each) |

- A fork after a resume needs one main turn first (`nothing-to-fork` before it): a cold resume cannot be handed off by fork without paying the rebuild. The cold-resume door therefore uses a cheaper path (a condensed transcript to `$.model.complete`), not a fork.
- The fork wrote 13k of cache it never reuses (the request differed from the main turn's tail by more than the prompt); still cheap.
- `claude -p` ended with `Error: No messages returned from query` after the hook (it held `turn.complete` for 41 s); the fork had answered and its files were written.

## Quality (`mod/fork-handoff.md` against `hand-written-at-cut.md`, the session's own first Write)

- Same facts: versions, test counts (20, 25, 11), validate and icon state, the costBase fix, the rows/inline-pane fix, toast prefixes, Use high first, the 24% estimate gap, the same Learned items.
- The fork is more exact on state: "nothing committed" (true at the cut; the hand-written one said "One commit" ahead of the commit), the last edit tested but not re-validated, and other sessions having touched the same READMEs (a real commit risk).
- The fork missed the hand-written one's "Conventions for phase 3" section and "sdd-kit untouched". Its resume prompt was self-contained and correct (P3-1, the checks, the scratch-copy rule).
- Verdict: **pass**. The mod's prompt adds "conventions or decisions the next session must follow" and keeps the review pane mandatory before a fresh start.
