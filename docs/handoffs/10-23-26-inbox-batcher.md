# Handoff 10-23-26: phase 3 idea 13, inbox-batcher 0.1.0

## State

- Branch `master`, no remote, not pushed. Commit `4976af6`: `mods/inbox-batcher` and its marketplace entry; this handoff in the next commit.
- **Not installed yet**: installing at user scope waits for the user's go-ahead in this session. Then `claude plugin install inbox-batcher@generic-build-tools --scope user`, and `/lean on inbox-batcher all` (lean-gate hides new mods).
- Checks: `claude plugin test` 12 pass; `claude plugin validate` passes (only warning: no icon; `scripts/icons/make-icons.mjs` is shared, left alone); `scripts\typecheck-mod.ps1 mods\inbox-batcher` clean; marketplace validates.

## What it does

See `mods/inbox-batcher/README.md`. Short: `/inbox on` marks a manager; peer messages that arrive while it is idle are held (`session.receive` → `{ consumed }`, kept in `$.state`), one digest goes through `$.prompt.submit` when the oldest reaches 10 minutes, at once on urgent/blocked or 4 held; a prompt you type carries what is held as context; band with Deliver now; status entry. In any non-manager session, `session.send` checks a lane message (a `LANE:` or `ASK:` line) against lean-lane-message and appends `[inbox-batcher check: ...]` with git's branch and full head, plus a one-time hint to the lane's model.

## Checked live (10-23-26, two throwaway sessions)

1. Manager: `claude --plugin-dir mods\inbox-batcher --model haiku --permission-mode auto "/inbox on"` in the Terminal panel. Not judged by lean-gate (an inline `--plugin-dir` module registers before the installed ones).
2. A non-urgent lane message from this session: held, no wake; band `inbox-batcher: 1 message held (test-a), digest in 10m. Deliver now`, status `inbox 1 held · digest 10m`.
3. An `ASK: blocked` message: both delivered at once as one digest turn; Haiku replied to each (one wake for two messages).
4. A headless `claude -p --plugin-dir ...` lane sent `LANE / HEAD: abc1234 / ASK: blocked on a ruling`: it arrived with `[inbox-batcher check: missing BRANCH, OPTIONS; HEAD abc1234 is not a full sha. git: BRANCH master, HEAD 627acf9...]`, delivered at once, and the manager asked for a resend.

Not seen live: the 10-minute hold delivery and `/inbox now` (unit-tested), the desktop band, a resume keeping the mark.

## Learned about the mod API (engine 2.1.308)

- A cross-session message from a desktop or CLI session reaches `session.receive` as a peer origin (matched by `peer` or `peer-send-message`), its `text` the whole `<cross-session-message from="uds:..." from-session=... from-name="..." from-mode=...>` envelope. Holding it with `{ consumed }` keeps the sender's address in the text, so the digest's model can still reply to each `from`.
- `$.prompt.submit` from a `command.run` hook is refused by the host check ("it would wait on the turn this hook is holding"): defer with `$.clock.after(0, ...)`.
- The first plugin prompt in the CLI showed as `› Prompt from the inbox-batcher plugin`; a later one as `The inbox-batcher plugin sent a message:` inside the prompt.
- The test kit's `$` has no `$.store`; `mock.store(on, entries)` seeds it. `SessionStartInput` needs `surface` and `isInteractive`, no `source`.
- A message sent from a non-manager CLI session with the batcher loaded went through `session.send` with origin `model`; the rewrite (`next({ ...e, text })`) is what the receiver gets, with no new approval.

## Open

1. Install at user scope (user's go-ahead), `/lean on inbox-batcher all`, then try it in a real manager-and-lanes run.
2. Polish: an icon; the band's countdown redraws only on change; a `/inbox` pane listing held messages.
3. Measure after a real run: wakes saved per manager (usage-meter's ledger, manager turns started by `plugin` origin against peer origin).
