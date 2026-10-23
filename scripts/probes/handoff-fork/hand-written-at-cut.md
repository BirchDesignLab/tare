# Handoff 10-23-26: phase 2, polish and wow

## State

- Branch `master`, no remote, not pushed. One commit: this session's paths (below).
- usage-meter, lean-gate, tiering-guard **1.1.0**; lean-sessions **0.1.1**. All installed at user scope, read from their folders here: new sessions load 1.1.0; open sessions keep the old module until `/reload-plugins` (green).
- Checks: `claude plugin test` usage-meter 20, lean-gate 25, tiering-guard 11, all pass; `claude plugin validate` passes for all four and the marketplace, **no icon warning left**; `scripts\typecheck-mod.ps1` clean for the three mods; `node mods/usage-meter/scripts/backfill.check.mjs` passes.
- sdd-kit untouched (its install and first real run wait for a session of their own, with the user's go-ahead).

## Checked by eye

**Terminal** (driven from the desktop app's Terminal panel: `run_in_terminal` starts `claude "<prompt or /command>"`, `read_terminal` reads the screen): all of what phase 1 left unseen.

| Item | Seen |
|---|---|
| usage-meter `/meter`: engine-versus-estimate line, live rows, TTL row | Yes, after the fixes below. Live sessions mostly within 0-9% engine versus estimate; one at 24% (cause still open) |
| usage-meter status entry beside the statusLine | Yes: `44k ctx · $0.02/call · session $0.05 · Oct $2,815 · 5h 22% · 7d 13% · cache 1h` |
| lean-gate band, status, `/lean` pane | Yes |
| tiering-guard status after an Explore dispatch | Yes: `agents haiku 1 · 1 defaulted` |
| tiering-guard dialog on `tiering-guard:opus-xhigh` | Yes: Use high, Run at xhigh, Refuse |

**Desktop: not yet seen.** Computer use cannot look at the Claude app, so it needs the user's eyes. The five checks asked for (none answered at handoff time): `/meter` shows all three sections and the status entry; `/lean` buttons flip a row; tiering-guard's entry after an Explore dispatch; the xhigh dialog; lean-sessions' skills listed after `/lean on lean-sessions`. Desktop screenshots for the READMEs wait on the same.

## What changed

| Found | Fix |
|---|---|
| Both panes cut off in the terminal: inline panes open a third of the screen tall unless asked (month section and most lean rows never showed) | `$.ui.open({ rows })` from the content (`paneRows` in usage-meter's `format.ts`; groups + 11 in lean-gate); lean-gate's group rows lose the blank line between them |
| The engine already puts the plugin's name in front of a **toast** and a **command's answer** (not the band, not the pane): `tiering-guard: tiering-guard: on.`, `lean-gate: Lean gate opened.`, `usage-meter: Usage meter: ledgers read again.` | Every toast and command answer drops the self-prefix; band rows keep it (lean-gate's band already had it) |
| A resumed session showed `engine $0.00` and `session $0.00`: the engine counts each process's cost from 0 | `engine.costBase` in the ledger, taken from the found ledger on resume; `withEngine` adds it. Checked live: a resumed session now shows `engine $0.05` |
| `cache ?`, `cache 1h00 left` on a session with no call, `· 0 ·` for context | `no call yet`, `1h`, `1h 5m`, `44k ctx` |
| lean-gate: `1 skills`; `Artifact (built-in tool) · built-in tool`; `On here` on a row already on everywhere; the count jumped from 13 before the first request to 25 after | Plurals; no duplicate; `On here` only on rows that are off; last session's groups this session has not seen yet are shown (as `last session`) until the first listing |
| lean-gate's band said `extensions` while deferred built-ins counted | `24 extensions off, 1 built-in tool deferred, about ...` |
| The xhigh dialog put Run it first (Enter spent the effort) | `Use high` first, `Run at xhigh`, `Refuse`; the question says xhigh spends several times high's tokens |
| No first-run hint | One welcome toast per mod, once per store (`welcomed`): usage-meter `on: cost in the status entry, /meter for the pane, /meter backfill for past sessions.`; tiering-guard `on: a subagent with no model gets its type default; xhigh and max ask first.` (lean-gate's band is its own) |
| No icons (validate's only warning) | `scripts/icons/make-icons.mjs`: 512 px rounded-square PNGs, one colour and glyph per plugin |
| READMEs uneven | One shape for all: tagline, screenshot, What you see (table), commands, how it works, settings, install, limits. New root `README.md`: the suite table, install lines, a first-session tour, developing notes |
| No screenshots | `scripts/screenshots/term-to-svg.mjs` renders a tagged terminal capture as SVG; captures and SVGs in `docs/screenshots/` and each mod's `screenshots/` |

## Learned

- `$.ui.open` takes `rows` (inline height wanted) and `columns` (dock width wanted); without them an inline pane opens a third of the screen tall and the rest scrolls only once focused.
- The engine prefixes toasts and command answers with the plugin's name; status entries get `⚠ <plugin>:` (the ⚠ is the engine's styling for pinned notices, not ours).
- A second command in an interactive session from the Terminal panel: run the first, close the tab, find the session id in `~/.claude/projects/<repo>/*.jsonl` (skip your own), then `claude --resume <id> "/meter"`.
- A tool-using Explore prompt may stop on a PowerShell permission prompt; "uses only the Glob tool" keeps it unattended.
- lean-gate's `last:<repo>` snapshot is last writer wins: every session in a repo (old modules included) overwrites it, so the pre-request estimate varies by which session wrote last. It is labelled `(last session)`.
- Python heredocs through Git Bash dropped a `\\'` escape once; the scratch copy caught it (the module did not parse there, never in the installed folder).

## Open

1. Desktop eye checks and desktop screenshots (above), with the user.
2. usage-meter's estimate runs 24% above the engine on one live session (most are within 9%). Find why before any cost claim from the pane.
3. Phase 3 adds to usage-meter's band and pane (the cache pack): a short polish pass after it, same conventions.

## Conventions for phase 3 (from this pass)

- Toasts and command answers: no plugin name (the engine adds it). Band rows: start with `<plugin>: `.
- Panes: ask for `rows`; keep rows one line where possible; headings bold, rows plain; buttons only where they change something.
- Words: *status entry*, *band above the prompt*, *pane*; `on here` / `on everywhere`; costs as `engine $X · est. $Y`.
- A mod change: scratch copy, test, validate, type-check, copy in; bump the version in `plugin.json` (and usage-meter's `VERSION`).

## P3-1 resume prompt

```
Continue genericBuildTools: phase 3 session P3-1, the cache pack in usage-meter (ideas 1 cache-keeper, 5 cache-sentinel, 6 switchboard, and idea 8's waste view). Read docs/handoffs/10-23-26-polish.md (state, conventions), docs/ideas-10-23-26.md sections 2, 5 (ideas 1, 5, 6, 8) and 6 (checks before building), and docs/handoffs/10-23-26-usage-meter-v1.md, then mods/usage-meter. Load the plugin-authoring skill first. First run the fork-refresh check from ideas section 6 (a $.model.fork ping 50 minutes into an idle 1h session, then a real call at 70 minutes: cache_read_input_tokens must cover the context, and the fork's own output must stay small); if it fails, stop and report before building the keeper. Then build in order: cache-keeper (with Keep warm and Let it go on the cache band), the sentinel's price tags, cold-send guard and miss causes, the switchboard on the pane's live sessions, then /meter waste. usage-meter is live in every session: change a scratch copy, test, validate, type-check, then copy it in; /reload-plugins only when green. Follow the polish handoff's conventions. Measure with scripts/analysis/waste-census.mjs before claiming a saving. End with docs/handoffs/<date>-cache-pack.md holding the P3-2 resume prompt (handoff autopilot, per docs/handoffs/10-23-26-ideas.md), and commit your paths. Don't push.
```
