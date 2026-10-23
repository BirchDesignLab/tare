# suite

**Check every surface of the suite by eye, in one sitting.** `/suite` opens a pane with one row per surface the suite's mods draw: bands, panes, asks, toasts, status entries, receipts, notifications. **Show** has the owning mod draw it now with sample data (its own `demo`), so the sitting does not wait for a 150k context or an expiring cache. **OK** or **Wrong** records what you saw, kept apart per surface (terminal, desktop), so the same pane drives the terminal check and the desktop one.

Why: computer use cannot look at the Claude app, so every desktop check needs the user's eyes, and most surfaces only show past real thresholds. See [docs/desktop-parity-10-23-26.md](../../docs/desktop-parity-10-23-26.md).

## What you see

| Where | What |
|---|---|
| **Pane** (`Suite check`) | `Suite check · desktop · 12 of 28 checked · 2 wrong`, then each plugin and its rows: `✓` / `✗` / `·` and the surface, **Show** (runs the mod's demo or real command), **OK**, **Wrong**. A row with nothing to run says where to look. A plugin whose command is not listed says `not loaded: /lean on <plugin> all, then /reload-plugins`. **Write results**, Refresh, Clear, Close. |
| **Beside your next prompt** | After Write results, the results as Markdown, once: Claude reads what was wrong without you retyping it. |

## Commands

| Command | Does |
|---|---|
| `/suite` (or `/suite demo`) | Opens the pane. |
| `/suite results` | Writes `checks-<date>.md` to the results folder and hands it to Claude with your next prompt. |
| `/suite clear` | Forgets every result. |

## How it works

- The catalog is `hooks/catalog.ts`: each row is a plugin, its command and how to bring the surface up: `demo` runs `/<command> demo <id>`, `open` runs the real command (`/meter`, `/lean`, `/radar`), `look` has no Show and only a hint.
- Each mod answers `/<command> demo <id>` itself and draws the surface through its real code with sample figures marked `(demo)`. A demo never changes real state: buttons on a demo surface only toast what they would do. `/<command> demo off` clears that mod's demo; `/<command> demo` lists its ids.
- Results are kept in the store, by check and surface, so a sitting can span sessions and reloads.

## Settings

| Option | Default | Does |
|---|---|---|
| `resultsDir` | empty: `<Claude config dir>/suite` | Where `/suite results` writes. |

## Install

```
claude plugin install suite@generic-build-tools --scope user
```

With lean-gate on: `/lean on suite all`.

## Limits

- Show runs the command when the session is idle, as if typed: its line shows in the transcript.
- A surface that only real use can bring up (a wake-up turn when CI finishes, a routed agent) is a `look` row: do the thing, then mark it.
