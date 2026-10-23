# Handoff 10-23-26: lean-gate v1 (phase 1 session P1-B)

## State

- Branch `master`, no remote, nothing pushed. Commits: `91faa33` (v1 code), then the commit holding this handoff, the deferred-names fix, the pane test, the two check scripts and the README figures.
- lean-gate is **1.0.0**, still installed at user scope and read from `mods/lean-gate/` (`claude plugin list`: `Version: 1.0.0`, `Read from: C:\git\genericBuildTools\mods\lean-gate`). New sessions load v1 now. Running sessions keep v0.1 until `/reload-plugins` (the user's to run; it is green).
- Checks: `claude plugin test mods\lean-gate` 22 pass; `claude plugin validate` passes (one warning: no icon); `scripts\typecheck-mod.ps1 mods\lean-gate` clean.
- One slip: for a few minutes during the build `register.tsx` did not load (a shadowed `on`). A session started in that window ran with no gate at all (a module that does not load gates nothing; it blocks nothing either). From then on edits went through a scratch copy, tested, then copied in.

## What v1 adds (the v0.2 list in the P1-B row)

1. **Deferral of heavy built-in tools, opt-in, per repo or everywhere.** `tool:<name>` keys; a built-in is in front unless deferred (`off` in the on-list's new `off` lists). `/lean defer Artifact [all]`, `/lean front Artifact [all]` (aliases of `off`/`on`). `/lean list` and the pane show built-ins of 5,000 characters or more (Artifact, PowerShell). It applies from the next session only (a mid-session tool-list change rewrites the whole cache). The engine names only what it deferred itself, so lean-gate adds the deferred built-ins to each loop's first `deferred_tools_delta`.
2. **Per-repo off-list.** `on: { global, repos, off: { global, repos } }`; a repo's word beats the global one, which beats the default. `/lean off <group>` now means this repo (it meant everywhere in v0.1), `/lean off <group> all` everywhere; the pane has On here, On everywhere, Off here, Off everywhere. A v0.1 store parses with empty off-lists.
3. **A classic plugin's hook context** (`hook_additional_context`, `hook_success`, origin `hook`) goes with its `plugin:<name>` group. The attachment does not say whose hook wrote it, so the owner comes from `~/.claude/plugins/installed_plugins.json` and each plugin's `hooks/hooks.json` or `plugin.json` `hooks` (the events it hooks), then the text: the one candidate it names, else the only candidate where no settings hook is on that event. A text it cannot place is left alone. Held, so turning the plugin on mid-session tells the model the text.
4. **Held texts, pending changes and every answer kept in `$.state`** (`held`, `pending`, `answers`), so a reload answers each ask (an attachment by its text's fingerprint, a tool by name, the n-th ask the n-th answer) as before and changes no prompt. A `/clear` or a new session starts afresh.
- Hook contexts and built-in deferral apply only to a conversation lean-gate v1 saw from its first prompt (`answers.isFresh`), so loading v1 into a running v0.1 session changes nothing it already sent.
- `DEFAULT_ON` now holds `mod:tiering-guard` and `plugin:tiering-guard` (P1-C's note: a guard off by default defeats itself). It seeds only a new store.

## Checked live (10-23-26, CLI 2.1.308, Haiku 5.5, `mods\lean-gate\scripts\check-live.ps1`)

- First request: **53.0k input tokens with no gate, 38.9k with installed v1** (v0.1 was 41.4k), **27.1k with Artifact deferred too** (inline copy on its own store; the user's list untouched). The three hook contexts (caveman SessionStart 3.3k, superpowers 3.4k, caveman per-prompt 0.2k characters) were answered empty.
- With Artifact deferred, asked to load it, the model replied `LOADED` (it found the name in the deferred-tools notice and loaded it through ToolSearch).
- Reload (`check-reload.ps1 -Mode toggle|gate|nogate|noreload`, a stream-json session running `/lean on skills:user all`, `/reload-plugins`, a prompt): headless, the engine asked no turn-1 attachment or tool again after the reload, so the reload's whole cost was lean-gate's announcement (8,198 tokens written after toggle and reload, 7,223 after a reload alone, 7,041 with no reload). The replay path is covered by tests only; it matters where an engine asks again (the interactive or desktop case was not measured).
- The second request of any of these sessions re-writes turn 1 (about 6-20k tokens), with or without lean-gate, v0.1 or v1: the engine's own, not a lean-gate cost (the deferred tool count also moves 83 to 109 there).
- Terminal, interactive, this repo: `lean-gate: 12 extensions off, about 6.0k tokens a call kept out (last session). Manage Hide` above the prompt, `⚠ lean-gate: 12 off · ~6.0k tok kept out` below. The pane's new buttons are tested on both surfaces; the desktop itself was not looked at (it needs the user's eyes).

## For the user

- **caveman and superpowers are off in your on-list**, so from v1 their hook contexts leave new sessions: no caveman mode, no superpowers preamble. If you want caveman mode, `/lean on caveman all`. superpowers loads even though `enabledPlugins` says false; its 3.4k preamble is the biggest single hook text.
- Your store predates the new default: `/lean on tiering-guard all` once tiering-guard is installed, or it will be refused at load and its agents hidden.
- Optional: `/lean defer Artifact all` saves about 5.4k tokens a request in sessions that do not make artifacts (40 Artifact calls in 64,785, per the census).
- Run `/reload-plugins` in running sessions when convenient (they keep v0.1 until then; v1 changes nothing they already sent).

## Learned about the mod API (2.1.308)

- `fs.read` hands the path to hooks in the platform's form (backslashes on Windows), whatever the caller wrote.
- A test hook on `state.get` can stand for state written before the load (a v0.1 view): `{ value: { value, version } }`.
- `--allowedTools` swallows every word after it: give a `-p` prompt on stdin.
- prompt-probe records the engine's attachment text (`head`, `full`) and lean-gate's answered length (`chars`).
- A plugin's `isDeferred: true` on a built-in moves it behind ToolSearch, and ToolSearch loads it, but the engine's deferred-tools notice does not name it.
- `/reload-plugins` works in a stream-json `-p` session (`Reloaded: 12 plugins · ...`).

## Next steps

1. Phase 2 (polish) per `docs/handoffs/10-23-26-ideas.md`. For lean-gate: the band and status still say "extensions" while a deferred built-in counts among them; the pane row can hold four buttons; an icon.
2. Measure a reload in an interactive or desktop session (does the engine ask attachments again there?), with usage-meter's per-call rows.
3. Phase 3 P3-8 (lean-gate extras: description trimming, idea 10).

## Resume prompt

Phase 1 sessions hand off to phase 2 once all have finished; the P2 prompt is in `docs/handoffs/10-23-26-ideas.md`. For lean-gate follow-up alone:

```
Continue genericBuildTools: lean-gate after v1. Read docs/handoffs/10-23-26-lean-gate-v1.md, then mods/lean-gate. Load the plugin-authoring skill first. lean-gate is live everywhere: edit in a scratch copy, test, then copy in; /reload-plugins only when green. Next: measure /reload-plugins in an interactive session with usage-meter's rows, and whatever the user picks from the For the user list. Commit your paths. Don't push.
```

## Addendum (10-23-26): tiering-guard on by default, existing stores too

- The user approved it ("have the lean-gate session add tiering-guard to lean-gate's default on-list, so the guard works without /lean on. lean-sessions and sdd-kit stay gated").
- `DEFAULT_ON` holds `mod:tiering-guard` and `plugin:tiering-guard` (its tiered agent types group under the plugin). A one-time migration (`migrateDefaults`, `ADDED_DEFAULTS`, store key `defaults`, now 2) turns them on everywhere in a store made before, unless a key is off somewhere on purpose; once `defaults` is 2 a later `/lean off tiering-guard all` sticks. lean-sessions and sdd-kit stay off.
- Checks: 24 tests pass (2 new), validate and type-check clean. Live: one headless load set this machine's store to `defaults: 2`; its list already held tiering-guard (turned on since v1), so nothing else changed; `/lean list` shows `on mod:tiering-guard`.
- The "For the user" note about `/lean on tiering-guard all` no longer applies.
