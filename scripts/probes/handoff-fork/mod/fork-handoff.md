# Handoff 10-23-26: phase 2, polish and wow (first pass)

## State

- Branch `master`, no remote. **Nothing from this session is committed.** HEAD at start was `85998a4`. Commit only the paths below, after checking each one's diff: other sessions edited some of the same files after this session wrote them (see Open 1).
- Versions: usage-meter, lean-gate and tiering-guard **1.1.0**; lean-sessions **0.1.1**. All four are installed at user scope and read from their folders (`claude plugin list` showed the new versions). Running sessions keep the old modules until `/reload-plugins`; new sessions load these.
- Checks at the end of this session's edits:
  - `claude plugin test`: usage-meter 20 pass, lean-gate 25 pass, tiering-guard 11 pass.
  - `claude plugin validate` passes for all three mods, for `plugins/lean-sessions` and for the marketplace (`.`), with no ICON_MISSING warning.
  - `scripts/typecheck-mod.ps1` is clean for all three mods.
  - `node mods/usage-meter/scripts/backfill.check.mjs` passes.
  - The last edit (usage-meter's `/meter refresh` text) was tested (20 pass) but not re-validated.
- Every mod edit went through a scratch copy, was tested there, then copied in. No mod was left unloadable.

## What this session changed (uncommitted)

| Mod / file | Change |
|---|---|
| usage-meter `hooks/format.ts` | `dur` reads `1h`, `1h 5m` (was `1h00`). A session with no call yet says `no call yet`, not `cache ?` or `· 0 ·`. Live rows read `44k ctx`. The TTL row reads `cache TTL main 1h (learned) · agents 5m (default) · <cache state>`. New `paneRows` |
| usage-meter `hooks/register.tsx` | `$.ui.open` passes `rows` (the whole tree) so the inline pane is not cut to a third of the screen. `currentSections`. A first-run toast, once per store (`welcomed`). Command texts dropped their doubled name (`pane opened.`, `ledgers read again.`). A resumed session keeps the engine's earlier cost as `costBase`. `VERSION` is `'1.1.0'` |
| usage-meter `hooks/ledger.ts`, `types/index.d.ts` | `engine.costBase`; `withEngine` adds it to the engine's figure |
| lean-gate `hooks/register.tsx` | Before the first listing, last session's groups count too (`lastRows`), so the count no longer jumps 12, 13, 16. Plurals (`1 skill`). Deferred built-ins are counted apart (`N built-in tools deferred`). A built-in tool row drops its doubled `built-in tool`. On here shows only when off. The pane header is reordered and has no blank row between groups. `rows` is passed to `$.ui.open`. Toasts are no longer prefixed twice. `argumentHint` is `[on \| off \| defer \| front <group> [all] \| list]` |
| tiering-guard `hooks/register.ts` | The effort dialog's options are **Use high**, `Run at <level>`, Refuse, with the safe pick first so Enter lowers the effort. The question names the cost. A first-run toast, once per store |
| Tests | usage-meter +2 (fresh-session pane and `paneRows`, resume `costBase`), lean-gate +1 (last session's groups, deferred named apart), tiering-guard +1 (welcome toast once) |
| Icons | `scripts/icons/make-icons.mjs` writes a 512 px `.claude-plugin/icon.png` for the three mods and lean-sessions (no dependencies) |
| Screenshots | `scripts/screenshots/term-to-svg.mjs` renders a tagged text capture to SVG. Captures and SVGs: `docs/screenshots/suite-terminal.*`, `mods/usage-meter/screenshots/pane-terminal.*`, `mods/lean-gate/screenshots/pane-terminal.*`, `mods/tiering-guard/screenshots/effort-dialog-terminal.*` |
| READMEs | Rewritten with the same layout for the three mods and lean-sessions (lead line, screenshot, What you see, Commands, Settings, Install, Limits). New root `README.md`: the suite table, install, a first session, developing |

## Checked live (terminal, CLI 2.1.308, interactive, from the desktop's Terminal panel)

- **usage-meter `/meter`**: before the fix the pane was cut after "Live sessions" and the month section never showed. After the fix it shows all live rows. The engine-versus-estimate line shows on this session and on live rows (live gaps: matches, 4-9%, one 17%, one 24% above). The TTL row was seen.
- **Status entries** (all three under the prompt): `tiering-guard: agents haiku 1 · 1 defaulted` after an Explore dispatch with no model; lean-gate `24 off · ~9.8k tok kept out`; usage-meter `44k ctx · $0.02/call · session $0.06 · ...`.
- **Resume bug found and fixed**: `claude --resume <id> "/meter"` showed `engine $0.00` against `est. $0.06`. After the fix it showed `engine $0.05`.
- **tiering-guard xhigh dialog** in the terminal: the old options, then the new ones (Use high first).
- **lean-gate `/lean` pane and band**: re-checked after the fix.
- **First-run toast**: seen once in the terminal footer, cut to one line; its text was then shortened.
- `claude -p "/lean list"` and `claude -p "/meter refresh"` loaded the new builds.
- **Not checked by this session**: anything in the desktop app (the `/meter` pane, lean-gate's pane buttons, the dialog, the band), lean-sessions' skills in a fresh session, and `/reload-plugins` measured in an interactive session. The READMEs now name `docs/screenshots/desktop-status.png` and `mods/tiering-guard/screenshots/effort-dialog-desktop.png`, which another session added; this session never saw them.

## Learned

- The engine prefixes a plugin's name on its command output, toasts and status entry. The `⚠` in front of a status entry is the engine's own. Never write the name into the text.
- An inline pane opens a third of the screen tall unless `$.ui.open({ rows })` asks for more. The person's own size still wins.
- The engine's session cost restarts at 0 in a resumed process: carry the earlier figure.
- `$.ui.ask`'s first option is Enter's answer. Put the cheap pick first.
- A toast in the terminal footer shows one line, truncated.
- Scenes for screenshots: `claude --resume <id> "/meter"` reopens a session that has calls. Ask Explore to use only Glob, or in manual mode it stops on a PowerShell permission prompt.
- Before its first listing lean-gate knew only the groups the command list named, so its count rose during startup (12, 13, 16). Fixed with last session's rows.
- In SVG, box-drawing glyphs drift: pin full-width lines with `textLength`.

## Open

1. **Commit carefully.** After this session wrote them, other sessions changed root `README.md` (a desktop screenshot), `mods/tiering-guard/README.md` (router, stagger, Workflow check, new settings) and `mods/usage-meter/README.md`. tiering-guard's code may have changed too. Re-run the three mods' test, validate and typecheck, read each diff, and commit only this session's paths.
2. **Desktop eye-check with the user**: the `/meter` pane, lean-gate's pane buttons, the effort dialog, the band and the first-run toasts. Their sizing in the desktop was never seen.
3. **lean-sessions**: confirm `/lean on lean-sessions` lists the skills in a fresh session.
4. Find the cause of the 17-24% estimate-above-engine gaps on some live sessions before making any cost claim.
5. Phase 3 adds to usage-meter's band and pane (the cache pack). Plan a short polish pass after it, with the screenshots re-rendered by `term-to-svg.mjs`.

## Resume prompt

```
Continue genericBuildTools: phase 3, session P3-1, the cache pack in usage-meter (ideas 1, 5, 6 and 8's waste view in docs/ideas-10-23-26.md). Read docs/handoffs/10-23-26-ideas.md (phase 3), docs/ideas-10-23-26.md sections 2, 5 (ideas 1, 5, 6, 8) and 6, then the newest phase 2 handoff in docs/handoffs/ and mods/usage-meter. First check that phase 2's work is committed (its Open 1); if it is not, ask me before committing it. Load the plugin-authoring skill first. usage-meter is live in every session on this machine: edit in a scratch copy, test, validate and typecheck, then copy it in; /reload-plugins only when green. Before building, run the checks in ideas section 6: a $.model.fork ping 50 minutes into an idle 1h session, then a real call at 70 minutes (cache_read_input_tokens must cover the context, and the fork's output must stay small), and the seat's TTL. Then build cache-keeper, the sentinel's cold-send guard and causes, the switchboard pane and the waste view. Never run at the same time as P3-6, which also edits usage-meter. End with docs/handoffs/<date>-cache-pack.md holding the P3-2 resume prompt, and commit your paths. Don't push.
```