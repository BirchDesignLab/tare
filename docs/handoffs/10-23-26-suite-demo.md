# Handoff 10-23-26 (6): `/suite` check pane and every mod's `demo`; next is the desktop sitting

## State

- Branch `master`, not pushed. Desktop parity backlog item 1's tooling is built ([desktop-parity-10-23-26.md](../desktop-parity-10-23-26.md) section 3).
- New mod **suite 0.1.0** (`mods/suite`, in the marketplace, **not installed yet**): `/suite` opens a pane of 28 surfaces (`hooks/catalog.ts`), each with Show, OK, Wrong; results kept per surface (terminal, desktop) in the store; `/suite results` writes `<config dir>/suite/checks-<date>.md` and hands it to Claude beside the next prompt.
- Each mod answers `/<command> demo <id>` through its real drawing code, sample data marked `(demo)`, no real state touched; `demo off` clears, `demo` lists ids:

| Mod | Version | Ids |
|---|---|---|
| usage-meter | 1.4.0 | band-handover, band-cache, band-limit, band-budget, ask-price, ask-cold, toast-rebuild, receipt, notify |
| lean-gate | 1.3.0 | band |
| tiering-guard | 1.3.0 | dialog, under a new `/tiering` (mix and settings) |
| handoff | 0.2.0 | pane (Start fresh fills the box, skips `/clear`), toast-saved, toast-cold |
| radar | 0.2.0 | notify, status |
| shadow-undo | 0.2.0 | pane, ask (`demo` matched before any restore) |
| inbox-batcher | 0.2.0 | band, status |

- Real-path changes: radar's away notification now falls back to a toast when `$.ui.notify` is not sent; shared helpers factored out in usage-meter (band rows, asks), tiering-guard (`effortDialog`), shadow-undo (`askSnapBack`).
- Checks, all on the repo folders: `claude plugin test` usage-meter 52, lean-gate 38, tiering-guard 22, handoff 13, inbox-batcher 16, shadow-undo 14, radar 18, suite 7, all pass; `claude plugin validate` passes for all eight; `scripts\typecheck-mod.ps1` clean for all eight.
- Seen live: `/suite` in a terminal with `--plugin-dir mods/suite`: the pane draws, rows and buttons as designed. No Show pressed live yet (the Terminal panel cannot be typed into from here).

## Not checked

- Any demo fired live, in either surface. Asks fired from a command: run after the command returns (`$.clock.after(0)`), the pick toasted; tiering-guard's dialog toasts its pick rather than answering it.
- The pane in the desktop (button layout, its height: the terminal showed about 17 rows of 44 before scrolling).

## Next

1. ~~Install~~: done 10-23-26 (user scope, on everywhere in lean-gate; checked with a fresh `claude -p`).
2. The sitting (paused 10-23-26, nothing marked yet; steps per row in [desktop-check-steps.md](../desktop-check-steps.md)): in the desktop, `/suite`, Show / OK / Wrong down the list; tell Claude what was wrong; `/suite results`. Then the same in a terminal if wanted.
3. Fix what was wrong, then backlog item 2 (footer placement).

## Resume prompt

```
Continue genericBuildTools from docs/handoffs/10-23-26-suite-demo.md: the desktop check sitting. suite is installed and on; steps per row are in docs/desktop-check-steps.md. I will run /suite in the desktop and mark each surface. Read my results when I write them (they ride with my prompt), fix what is wrong per the polish conventions, and update docs/desktop-parity-10-23-26.md section 2. Load the plugin-authoring skill first. Don't push.
```
