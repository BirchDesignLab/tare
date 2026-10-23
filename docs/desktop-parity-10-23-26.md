# Desktop parity 10-23-26: as useful in the desktop as in the terminal

The suite was built and checked mostly in the terminal (headless runs, the Terminal panel) and draws in both. The aim from here: every plugin as useful in the desktop app's Code tab as in the CLI. Most of the gap is polish and eye checks, not new features. This doc is the map and the backlog; the newest file in [handoffs/](handoffs) says where the work stands.

## 1. How the desktop differs

What we know so far, each from a handoff or an issue:

| Difference | Effect on us | Source |
|---|---|---|
| Status entries sit side by side in the footer, cut with `...` and `+N`; a popover ("Plugin status lines") shows each in full | With usage-meter, lean-gate, tiering-guard, radar and inbox-batcher on, the footer is unreadable without the popover | polish handoff |
| The band sits above the composer | Works; one band per mod competes for the same strip | polish handoff |
| `$.ui.notify` answers `no-surface`; only the user's own Notification hooks see it | radar's idle notification and usage-meter's budget-stop notice never reach the user unless a toast stands in | radar, usage-meter-extras handoffs |
| A session's engine starts with its first prompt, and after an app restart a session has no process until then | lean-gate's band shows only at the second prompt; usage-meter's keeper cannot ping such a session (`keeper off (no process)`) | lean-gate README, usage-meter README |
| The status line command never runs (#41456), and the October 14 update removed the usage card, stats view and context ring (#102264) | No other tool shows usage in the desktop; usage-meter is the only usage display there | ideas doc 3.1 |
| Built-in tool descriptions are worded differently (Bash, Agent) | lean-gate's trims skip cuts that do not match, so desktop sessions trim less than measured | lean-gate-extras handoff |
| claude.ai connectors are named by UUID | lean-gate labels them from their instructions or first tools | lean-gate README |
| The model picker is not a command | No price tag before a model switch; the rebuild is still named afterwards | usage-meter README |
| Pane bugs (#99395, #99211) | Not yet reproduced with our panes | ideas doc 3.5 |
| Computer use cannot look at the Claude app | Every desktop check needs the user's eyes | lean-gate handoff |
| The app has its own session tools: PR and CI monitoring with Auto-fix, `hand_off_to_session`, linked-session notes, the next-step box | radar, handoff and inbox-batcher partly overlap them; in the desktop the suite should complement them, not duplicate them | this session's app |

Out of scope: VS Code draws no mod UI at all (#99045).

## 2. Each plugin in the desktop

✓ seen in the desktop · ○ built, not seen in the desktop · ✗ known gap

| Plugin | Surfaces | Desktop state |
|---|---|---|
| usage-meter | Status entry, band, `/meter`, `/meter waste`, asks, toasts, turn receipts | ✓ status entry (popover), band, `/meter` sections. ○ cache band's Keep warm / Let it go, switchboard buttons, sentinel and cold-send asks, receipts, waste pane. ✗ budget-stop notice (notify), keeper on a session with no process, no price tag on the model picker |
| lean-gate | Band, status entry, `/lean` pane | ✓ `/lean` On here / Off here. ○ the band and status entry by eye. ✗ band only from the second prompt; trims match fewer desktop texts |
| tiering-guard | Status entry, effort dialog, routed tag in the agent description | ✓ status entry, xhigh dialog with Refuse. ○ routed tag on an agent row, `N routed`, the dialog's price line |
| handoff | Pane, Hand off on usage-meter's band, Hand off instead in the cold-send ask, toasts, `recall` tool | ○ all of it: the pane, Start fresh (`/clear` then the box filled), Write again, the fork path. Overlap: the app's own hand-off to a new session |
| radar | Status entry, notes beside the prompt and on tool results, wake-up turns, `/radar` | ○ status entry, `/radar`, a wake-up turn. ✗ idle notification (notify). Overlap: the app's PR and CI monitor |
| papercut | None (toast once); rules on tool calls | Hooks only, same in both. ○ the welcome toast |
| shadow-undo | `/snapback` pane, question, toasts | ○ all of it |
| coach | None (toast once); lines on tool results | Hooks only, same in both |
| inbox-batcher | Band, status entry, digest turns | ○ all of it, and no real manager-and-lanes run yet. Overlap: the app's linked-session notes |
| lean-sessions | Skills | ○ the skill listing after `/lean on lean-sessions` |
| sdd-kit | Workflows | ✓ real runs in the desktop (the install moved into the repo because the desktop will not add a folder under `~/.claude`) |

## 3. Backlog

In order. Each item ends checked in the desktop by the user, with a screenshot in the plugin's README.

1. **Desktop check sitting.** One session, the user's eyes, every ○ above. *Tooling built 10-23-26*: the [suite](../mods/suite) mod's `/suite` pane lists 28 surfaces with Show / OK / Wrong; Show runs each mod's own `/<command> demo <id>` (usage-meter 1.4.0, lean-gate 1.3.0, tiering-guard 1.3.0 with a new `/tiering`, handoff, radar, shadow-undo, inbox-batcher 0.2.0), and Write results hands the outcome to Claude. Seen in a terminal; the sitting itself is next. Record each result in the table above.
2. **Footer placement.** One combined suite status entry (context, cost, limits, cache, then the loudest of the rest), the other mods' entries off by default and their detail in the popover or `/meter`. Decide what goes in the footer, the band, a pane or a toast.
3. **Notify fallback.** Every `$.ui.notify` checks `isSent` and falls back to a toast (done 10-23-26: radar 0.2.0 added it; usage-meter's budget stop had it). Better still: tell the user once that a Notification hook brings these to the desktop.
4. **Bands.** One strip for the suite: at most one band at a time, ranked (handover, cold cache, budget, rate limit, lean-gate's count), so mods do not stack.
5. **Work with the app's own tools.** radar: in the desktop, stand back where the app's PR monitor already watches the PR (keep git and the in-place answers). handoff: Start fresh can offer the app's hand-off to a new session. inbox-batcher: check how linked-session notes arrive before holding them.
6. **Trims for desktop texts.** Dump a desktop session's descriptions (the describe-dump mod via `CLAUDE_CODE_PLUGIN_DIRS`) and add cuts where the wording differs.
7. **Cold desktop sessions.** The switchboard and keeper say plainly that a session with no process waits for its first prompt; look for a way to wake it.
8. **Desktop screenshots** for every README beside the terminal ones.
9. **Wording pass** after all the above, on the polish handoff's conventions.

## 4. What does not change

- Terminal behavior stays as checked; desktop fixes must not break it (`claude plugin test` per mod, a terminal check through the Terminal panel).
- Mod changes go through a scratch copy, then tests, validate and typecheck, then the installed folder (README's Developing section).
