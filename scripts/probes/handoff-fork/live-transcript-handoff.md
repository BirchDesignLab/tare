# Handoff 10-23-26: phase 2, polish and wow (terminal half done, desktop half not)

## State

- Branch `master`, no remote, not pushed. **Nothing was committed as of the transcript's end.** The edits sit in the working tree. Commit only these paths: `mods/usage-meter`, `mods/lean-gate`, `mods/tiering-guard`, `plugins/lean-sessions`, `scripts/icons`, `scripts/screenshots`, `docs/screenshots`, the root `README.md` and this file. `plugins/sdd-kit` was not touched.
- Versions in the repo: usage-meter, lean-gate and tiering-guard 1.1.0 (usage-meter's `VERSION` constant in `hooks/register.tsx` too); lean-sessions 0.1.1. All four are installed at user scope and read from their folders under `C:\git\genericBuildTools`.
- Checks after the version bump, run on the repo folders: `claude plugin test` gave usage-meter 20 pass, lean-gate 25 pass, tiering-guard 11 pass. `claude plugin validate` passes for all four with no icon warnings. `scripts\typecheck-mod.ps1` showed no errors on the three mods. `node mods/usage-meter/scripts/backfill.check.mjs` passed after the resume fix, before the version bump.
- A fresh `claude -p "/lean list"` and `claude -p "/meter refresh"` both loaded and answered, so the installed mods load.
- **Unverified:**
  - The last edit changed the `/meter refresh` reply, which came out as `usage-meter: Usage meter: ledgers read again.`. It was made in the scratchpad copy (`...\scratchpad\work\usage-meter`) and tested there, and the output ended `20 pass` twice (the command was cut). The transcript does not show it reaching `mods/usage-meter`. Check `hooks/register.tsx` near line 730.
  - The same goes for lean-gate's `argumentHint` change (see below), made in the scratchpad copy and tested there (25 pass).
  - After either check, rerun test, validate and typecheck.
- The installed mods are live in every session. Sessions already open run the old modules until `/reload-plugins`. No reload was run.

## Eye-check, phase 1 leftovers

Done in the terminal, by me, in tabs I opened and closed:
- `/meter`: the pane opens, but was cut off after "Live sessions", so the month section never showed.
- `/lean`: the pane opens, but was also cut off, because blank lines between rows used up the height.
- tiering-guard: after an Explore dispatch the status entry read `agents haiku 1 · 1 defaulted`.
- The `tiering-guard:opus-xhigh` dialog appeared with Run it / Use high / Refuse.

**Not done: nothing in the Claude desktop app was looked at with the user.** That covers the `/meter` pane (engine-versus-estimate line, live rows, TTL row), the status entry beside the statusLine, lean-gate's pane buttons, the xhigh dialog, and lean-sessions' skills in a fresh session. Computer use cannot see the app.

## What changed

| Mod | Change |
|---|---|
| usage-meter | Pane rows are sized to the pane's height (`paneRows` in `hooks/format.ts`) so the month section shows. `dur` reads `1h 5m` or `1h`. Doubled `name:` prefixes on the band and toasts were removed. A first-run welcome toast was added. |
| usage-meter | **Resume fix.** The engine's cost restarts at 0 in a resumed process, so a resumed session showed `engine $0.00`. The ledger's earlier engine figure is now carried as a base (`hooks/ledger.ts`, `hooks/register.tsx`, `types/index.d.ts`, and a test, 20 tests). Checked live: session `a3bf3a2c-8313-4d9f-bd5f-8a0bc6782072` had ledger `engine.costUsd` 0.0462395 and `totals.cost` 0.0542749, and resumed with `/meter` it showed `engine $0.05`. |
| lean-gate | Before the first listing, last session's groups count too, so the text reads e.g. `16 extensions off, about 8.2k tokens a call kept out (last session)`. Deferred built-in tools are named apart. The pane is compact, and a row with no counts says `built-in tool`. `argumentHint` became `[on \| off \| defer \| front <group> [all] \| list]`. A new test covers the pre-listing case (25 tests). |
| tiering-guard | The effort dialog puts **Use high** first (Enter is the safe pick) and says why xhigh costs more. A first-run welcome toast was added, with a toast test (11 tests). |
| icons | `scripts/icons/make-icons.mjs` writes `.claude-plugin/icon.png` for the four plugins, which cleared validate's only warning. |
| screenshots | `scripts/screenshots/term-to-svg.mjs` renders captured terminal text to SVG, pinning full-width lines to the character grid. Produced: `docs/screenshots/suite-terminal.{txt,svg}`, `mods/usage-meter/screenshots/pane-terminal.*`, `mods/lean-gate/screenshots/pane-terminal.*`, `mods/tiering-guard/screenshots/effort-dialog-terminal.*`. I viewed the lean-gate SVG and then the usage-meter SVG in the browser pane, and both looked right. The suite and tiering-guard SVGs were not viewed. |
| READMEs | The four mod and plugin READMEs were rewritten and a suite `README.md` was added at the root. `plugins/sdd-kit/README.md` was left alone. |

## Learned

- The `⚠` before each status entry in the terminal is the engine's own styling. The engine also puts the plugin's name in front of toasts and command results, so do not add either (that caused `usage-meter: Usage meter: ...`).
- The engine's session cost restarts at 0 on `--resume`, so any ledger that stores it must carry a base.
- Edit an installed mod safely in a scratchpad copy: run `claude plugin test`, `validate` and `typecheck-mod.ps1` there, then copy into the repo, so the live mod is never unloadable.
- Python heredocs through Git Bash are fine for plain replacements but fragile for text with apostrophes. An apostrophe inside a single-quoted string in tiering-guard's toast broke the parse until fixed by hand.
- To find the session behind a terminal tab for `claude --resume <id>`, grep the prompt text in `~/.claude/projects/C--git-genericBuildTools/*.jsonl`.
- A mod's per-session ledger sits at `~/.claude/usage-meter/2026-10/<session id>.json`. lean-gate's store is `~/.claude/plugins/store/lean-gate_generic-build-tools-45743a15ea0a.json`.

## Open

1. Desktop eye-check with the user (the list under "Eye-check" above). Fix whatever it finds, then take desktop screenshots for the READMEs. Only terminal SVGs exist now.
2. Confirm the two scratchpad-only edits reached the repo (usage-meter reply text, lean-gate `argumentHint`), rerun the checks, run `/reload-plugins` only when green, then commit the paths above.
3. The first-run experience was changed in code (welcome toasts) but never seen as a first run on a clean store.
4. The suite-wide wording audit was done by reading what I touched, not by a diff across all READMEs and status texts.
5. Phase 3, P3-1, the cache pack. I read idea 1 (cache-keeper) in `docs/ideas-10-23-26.md` only partly (the output was cut), and I did not read the phase 3 section of `docs/handoffs/10-23-26-ideas.md` closely, so read both in full.

## Resume prompt

```
Continue genericBuildTools (C:\git\genericBuildTools, branch master, no remote; never push, commit only your own paths). Read docs/handoffs/10-23-26-polish-terminal-half.md first, then phase 3 in docs/handoffs/10-23-26-ideas.md and idea 1 (cache-keeper) in docs/ideas-10-23-26.md, then the usage-meter README and docs/handoffs/10-23-26-usage-meter-v1.md, since the cache pack builds on its ledger and TTL data.

First: check whether the phase 2 working tree was committed (git status). If not, finish open item 2 of the handoff: verify that the usage-meter reply text (hooks/register.tsx, around line 730) and lean-gate's argumentHint are in the repo, rerun test, validate and typecheck for the three mods, /reload-plugins only when green, then commit the paths the handoff lists. Ask the user whether they have done the desktop eye-check (open item 1); do not start it yourself, since the Claude app cannot be seen by computer use.

Then build P3-1, the cache pack: the cache ideas in phase 3 of the ideas handoff, starting with cache-keeper (ping an idle big-context session with $.model.fork just before its cache lapses, with the policies the ideas doc lists). Load the plugin-authoring skill first. Work in a scratchpad copy, keep the installed mods loadable at all times, and run /reload-plugins only when test, validate and typecheck are green. Install at user scope only with the user's go-ahead, and expect lean-gate to gate any new mod. Do not add a name prefix or a warning sign to toasts or status text; the engine adds them. Done looks like: the new mod (or mods) green with tests, a README with terminal screenshots (scripts/screenshots/term-to-svg.mjs, scripts/icons/make-icons.mjs for the icon), a marketplace entry, checks run live in a terminal, what only the desktop can show listed as open, a handoff in docs/handoffs/, and your own paths committed.
```
