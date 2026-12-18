# How a feature is built

tare is one plugin with one hooks module (`tare/hooks/register.tsx`). Each feature is a folder here; the entry module imports every feature statically and calls its `register` only when the feature is on at the level in force (or its override says on). To add or change a feature you touch **its own folder** and **its own test folder** (`tare/tests/<name>/`), then run the generator. Everything else is shared or generated, and says so in its header: do not edit generated files by hand.

| Feature folder  | Level  | Also holds                                      |
| --------------- | ----- | ----------------------------------------------- |
| `usage-meter`   | core  |                                                 |
| `lean-gate`     | core  |                                                 |
| `tiering-guard` | core  | the nine tiered agent types, registered in code |
| `sessions`      | core  | the presence files; `shared/peers.ts` reads them for other features |
| `radar`         | flow  | branch overlap (`overlap.ts`), the PR and CI published to sessions |
| `turf`          | flow  | needs `sessions`; publishes what this session touched |
| `fanout`        | flow  | a ledger of report sizes                        |
| `papercut`      | flow  | the waste hints (`hints.ts`)                    |
| `checks`        | flow  | the edit check and the done gate (`done.ts`)    |
| `shadow-undo`   | flow  |                                                 |
| `condense`      | flow  | the runner table (`patterns.ts`); off until `condenseMode` is `on` |
| `handoff`       | flow  | rulings (`/rule`) and the compaction-loop breaker |
| `inbox-batcher` | fleet |                                                 |
| `board`         | fleet | two deferred tools, `board_post` and `board_read` |
| `fleet-skills`  | fleet | the skills under `tare/skills/`                 |
| `sdd`           | fleet | the workflows under `tare/sdd/`                 |
| `_probe`        | manual | a placeholder the tests turn on                 |

`/tare`, `/tare check` and `/tare doctor` belong to the entry module (`hooks/tare.ts`, `hooks/check.ts`, `checkpane.tsx`, `hooks/doctor.ts`), not to a feature.

## 1. File layout

```
tare/hooks/features/<name>/
  feature.json      name, title, level, order, blurb[, skills, band]. Required. Level and order place the feature.
  options.json      the feature's userConfig object, field names bare (section 2). Optional.
  state.d.ts        the feature's $.state types plus `export interface State { ... }`. Optional.
  index.ts(x)       the hooks module: `export const register: Feature = ...`. Without it the feature is only listed.
  *.ts(x)           the feature's other files (watch.ts, policy.ts, ...).
tare/tests/<name>/  the feature's tests (section 6).
```

After any change to `feature.json`, `options.json` or `state.d.ts`, run `node scripts/build/manifest.mjs`. It writes `tare/.claude-plugin/plugin.json` (the options), `hooks/catalog.ts`, the generated blocks of `hooks/register.tsx`, `types/index.d.ts` and the top of `hooks/shared/prices.ts`. `node scripts/build/manifest.mjs --check` exits 1 naming whatever drifted, and also reports a fragment error (a name clash, a matcherless hook, a `$.state` ref to another plugin, a contract that imports).

## 2. options.json and option names

One rule, applied by the generator: **a field in options.json is bare, and the generator always puts the feature id (the folder name in camelCase) in front**. radar's `gitSeconds` becomes `radarGitSeconds`, titled `Radar: git status every (seconds)`; handoff's `dir` becomes `handoffDir`. The generator refuses a field that already starts with the id (`handoffDir` in handoff's options.json would come out `handoffHandoffDir`). The entry module strips the prefix again, so **your code reads the bare names**: `register(on, options, ctx)` gets `options.gitSeconds`, defaults filled in. The feature id itself (`radar`) is the feature's `auto|on|off` override; do not declare a field named like it. Rows of a feature that is off at the level in force are hidden from `/config` (the entry module's `config.describe` hook sets `isHidden`).

**Shared options.** A setting several features read lives once, in `hooks/shared/options.json`, under its bare name in the manifest too, with `usedBy` naming the features (kept out of the manifest). Each of those features gets it in `options` by that name. Today: `cacheTtl` (usage-meter and handoff). Its row shows while any feature in `usedBy` is on. Do not declare a shared field in a feature's options.json (the generator refuses it). A feature made of two parts keeps one options.json: papercut's hints settings sit beside its own.

## 3. index.ts(x): the register signature

```ts
import type { Feature } from '../../shared/feature'

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options)
  on('session.start', {}, async ($, e, next) => { ... })
}
```

`ctx` is `{ plugin: 'tare', feature: '<name>', level, isOn(name) }`. `ctx` is plain data: it carries no function that takes `$` (see c). `ctx.isOn('handoff')` is how a feature asks whether another is on; never look for another feature's command or plugin.

The rules, in the order you meet them:

a. **Every hook gets a matcher.** Write `on('session.start', {}, hook)`, never `on('session.start', hook)`. tare is one module, and two matcherless hooks on one event refuse it at load ("registered twice without a matcher"), whatever branch would run. `{}` is a matcher, and identical matchers repeat fine. The generator's lint fails on a matcherless `on(...)`. Pass `on` itself to anything that registers (never a wrapper): that is how `claude plugin validate` sees your hooks.

b. **Hook order.** Features register in catalog order (core first, then `order`), first outermost; the entry module's own hooks are outermost of all. A hook that answers without calling `next` hides the event from every feature after it (radar answering `git status` in place means shadow-undo and papercut never see that call).

c. **`$` goes only into function declarations across files.** The engine's static scan follows `$` past an import only into a `function name($, ...)` declaration; a `const f = ($) => ...` exported from another file, a closure or an object's method refuses the module. Within one file a top-level const arrow is fine. Any helper in another file that takes `$` must be `export function` / `export async function`, and so must every same-file helper it passes `$` on to (rule 7). This is why `ctx` holds data only.

d. **Status entry.** `status($, ctx, text)` (`import { status } from '../../shared/status'`) sets your segment; `undefined` clears it. The composer joins the segments with ` | ` into the plugin's one status entry in `STATUS_RANK` order, most important first (usage-meter, radar, inbox-batcher, tiering-guard, lean-gate; any other after, in catalog order), and cuts the line at 200 characters from the right (the VS Code panel's own cut is 200 characters or two rows), so a footer that truncates loses the least important segment first.

e. **No welcome toast.** The entry module toasts once for every feature newly on (the `welcomed` store key is its own), and `/tare` shows each feature's blurb (feature.json).

f. **Shared helpers**, all under `../../shared/`:
   - `paths.ts`: `configDir($)`, `dataDir($, '<folder>')`, `storeDir($)`. A feature keeps its data folder's name (`usage-meter`, `handoff`, and papercut's `coach`) once ledgers exist there.
   - `slash.ts`: `slash(path)` (backslashes to `/`, no trailing slash).
   - `guard.ts`: `log($, ctx, text)` writes `tare/<name>: text` to the debug log; `await guard($, ctx, 'what', work)` runs work, logs and swallows a throw, never rejects (use `void guard(...)` for fire-and-forget).
   - `tz.ts`: `readTzOffset($, now)`; it keeps the store key `tz`, shared on purpose.
   - `demo.ts`: `parseDemo(args, IDS)`, `demoWords`, `demoHelp(command, IDS, ask)`, `DEMO_TAG`.
   - `prices.ts`: the generated price block (`LIST_PRICES`, `FALLBACK`, `modelFamily`, `ALIASES`); keep any helper built on it in your own folder. The table's source is `scripts/pricing/prices.json` (`node scripts/pricing/sync.mjs`, then `--check`).

g. **`$.state`.** Every atom ref says `plugin: 'tare'` (the lint enforces it). One state, so a key two features want is prefixed with the feature id. Known clashes, already resolved: `demo` is `usageMeterDemo`, `handoffDemo`, `inboxBatcherDemo`, `shadowUndoDemo`; `held` is `leanGateHeld`, `inboxBatcherHeld`. The generator fails on any other duplicate key.

h. **`$.store`.** One store for the plugin, so a key must be unique to its feature unless sharing is the point. `tz` is shared on purpose. `welcomed` and `migrated` belong to the entry module. lean-gate's `on`, `defaults`, `modes`, `toldHidden`, `last:<repo>`, `late:<repo>`, inbox-batcher's `managers`, usage-meter's `hours`, `learnedTtl` are unique. The entry module's one-time migration (`shared/migrate.ts`) carries lean-gate's `on`, `defaults`, `modes` and usage-meter's `learnedTtl`, `hours` from the standalone plugins' store files at the first session, before any feature's session.start; a feature does not write its own.

i. **Names of other plugins.** Code that asks who owns a call says `next.origin.plugin === 'tare'`; whether another feature is there is `ctx.isOn('<feature>')`. The standalone plugins' ids (`<name>@generic-build-tools`) appear only in the migration and in `/tare doctor`, which look for them on a user's disk.

j. **One per plugin.** Besides the status entry, the band above the prompt is one row per plugin, and tare ranks it (`shared/band.ts`). A feature that draws a band does not hook `AbovePrompt`: it sets `"band": <priority>` in its feature.json and exports `export async function band($, e): Promise<tree | undefined>` from its index (undefined: nothing to show). The generator writes the entry module's one `AbovePrompt` hook, which asks the offers of the features that are on, highest priority first, and draws the first that is not undefined; dismissed, the next one draws. Priorities: usage-meter 30, inbox-batcher 20, lean-gate 10. Rows are never stacked. A toast replaces only its own plugin's toast, so features' toasts replace each other's (the migration's line rides in the welcome toast for that reason).

k. **Tools and agent types are named for the plugin.** `$.tool.register` names are `mcp__tare__<name>` (handoff's recall tool; board's `board_post` and `board_read`, registered deferred); agent types are `tare:<name>`. tiering-guard registers its nine types with `$.agent.register(spec)` in its session.start (spec = the agent file's frontmatter fields plus `prompt` = its body), never as `tare/agents/*.md`: those would load whatever the level. Its older `tiering-guard:<tier>` names are still recognised as tiered.

l. **Commands** are `meter`, `lean`, `tiering`, `sessions`, `radar`, `snapback`, `handoff`, `rule`, `inbox`, `board`, `sdd`; `tare` and `probe` are taken. Where another plugin already lists `sessions`, `rule` or `board`, the command is `lanes`, `ruling` or `tareboard`.

## 4. state.d.ts

```ts
// radar's $.state values.
export type Told = { noted: boolean; remoteKey: string }

/** The keys this feature adds to tare's $.state. */
export interface State {
  told: Told
}
```

The validator refuses a contract that imports, so the generator inlines every fragment into `tare/types/index.d.ts` and puts each `State` member under `PluginState['tare']`. Rules: no `import`, `export ... from`, `declare module` or `/// <reference>`; exported type names unique across all features (known clash: `Demo` in inbox-batcher and shadow-undo, named `InboxBatcherDemo` and `ShadowUndoDemo`). Your code imports its types from `./state`.

## 5. Skills and workflows (fleet-skills, sdd)

Skills go under `tare/skills/<skill>/SKILL.md`; list their names in feature.json `skills`. They load whatever the level (a plugin's `skills/` load even when its module does not), and become `tare:<skill>`. sdd's workflows ship inert under `tare/sdd/` (never a root `workflows/`, which would list them at every level). Hiding the fleet skills while fleet-skills is off is the entry template's call to lean-gate's `gateFleetSkills(on, { level, isOn }, SKILLS)`, made before any feature registers: while lean-gate is on, its own skill-listing filter and Skill deny do it (one Skill gate per plugin, see 7); while lean-gate is off, `gateFleetSkills` registers the same two hooks.

## 6. Tests

A feature's tests live in `tare/tests/<name>/`. Mount tare with only your feature on:

- `test(name, solo('<name>'), body)` (`import { solo } from '../solo'`) loads tare with your feature on and every other off;
- options take the bare names: `test(name, solo('radar', { gitSeconds: 10 }), body)`; extra test options go in the third argument; `also(solo('papercut'), 'radar')` turns more features on beside it;
- `$.state` refs say `plugin: 'tare'` and use the prefixed keys (3g); mount and press sites say `plugin: 'tare'`;
- import from `../../hooks/features/<name>/x`;
- status assertions stand: with one feature on, the entry is your segment as is (cut past 200 characters);
- the entry's own `session.start` registers `/tare` and may toast, so a test that counts `command.register` or toasts expects `tare` among them.

`tests/solo.ts` also exports `world(on)` (store, commands, status, toasts, log) and `START`, `CMD`.

**Demo ids.** A feature with a surface to look at gives its command a `demo <id>` form and exports `DEMO_IDS` from its index or demo module; `/tare check` lists a row per id (`hooks/check.ts`), so a new demo id is a new row without an edit there. A feature without a demo gets a `look` row saying where to look. Demo output ends with `DEMO_TAG` (` (demo)`) so sample data is never mistaken for real.

## 7. Engine rules learned the hard way

- **Atoms are declared where they are used.** An atom passed to `read($, atom)` or `update($, atom, fn)` must be declared with `atom(...)` in the same file; an atom imported from another file is not followed by the scan.
- **`$` crosses files only into function declarations, transitively.** A helper another file calls with `$` must be `export function` / `export async function`, and so must every same-file helper it passes `$` on to: once `$` came in through an import, the scan refuses a `const f = ($) => ...` anywhere down that chain (handoff's `startHandoff`, called by usage-meter, made all of handoff's `$` helpers declarations; the same for each feature's `band`).
- **An inner hook's throw reaches the outermost hook's `.catch`.** Within one module, a hook that throws is answered by the `.catch` of the outermost registration on that event (with `next.called` as it stood there), not by its own. So one plugin must not stack two fail-closed gates on one event: lean-gate's fleet gate stands down while lean-gate is on for this reason.
- **Running the generator elsewhere needs scripts/pricing too.** manifest.mjs imports `../pricing/sync.mjs` and reads prices.json: copy `scripts/build/` and `scripts/pricing/` beside `tare/` to run it on a copy.
- **Every test mounts the whole module.** A test loads all features' code and the suite runs its files in parallel, CPU-bound. Keep features free of idle timers (usage-meter arms its ledger flush on a change instead of polling) and timer-heavy tests lean.
- **Work on a copy if tare is installed from this clone.** Every session on the machine then runs tare from this folder, and a broken lean-gate blocks MCP and Skill calls everywhere (it fails closed). Change and check on a copy of `tare/`, `scripts/build/` and `scripts/pricing/`, then copy back.
- **Where the built-in guard loads, some hooks never run.** On a Team or Enterprise `/login`, or with managed settings or `managed-mcp.json`, `cc-plugin-sec-default` passes a user-installed mod's hooks by on `classic.*`, `prompt.compose`, `prompt.section`, `prompt.context`, `prompt.attachment`, `skill.prompt`, `attribution.text`, `telemetry.log`, `session.compact`, `settings.read` and `session.append` filtered to the `attachment`, `hook-context` or `compaction` door, and on `tool.describe` for the organization's tools (mods admin docs, "Know which hooks of a user's mod don't run"). No API tells a mod so. A feature that hooks one of these must still work without it, and the README's "On a Team or Enterprise seat" names what stops.
- **A blocking hook can unload everything.** Installed mods share one worker: a hook that blocks it (a loop that never awaits) unloads tare (`tare was unloaded: it crashed the hooks worker`), and three crashes Claude Code cannot trace to one mod unload every mod that is not built in until `/reload-plugins`.
- **Installed mods can be off for the whole session.** `--safe-mode` and `--bare` load none, and Anthropic's remote rollout switch can turn them off (`claude plugin test` from a folder with no mod says so). docs/features/check-and-doctor.md, "When Tare is not running", is the user's side of this.

## 8. Checks

```
node scripts/build/manifest.mjs
node scripts/build/manifest.mjs --check
node scripts/pricing/sync.mjs --check
claude plugin validate tare
node scripts/test/changed.mjs
.\scripts\typecheck-mod.ps1 tare [-Tsc <path to tsc.js>]
```

`changed.mjs` runs only the tests your change touches (`--list` says which and why); the full `claude plugin test tare` is CI's job, and `--all` runs it locally on a quiet machine. All clean, and `/tare` lists the feature as on at its level. Also, when you touch them: `node --test scripts/build/manifest.test.mjs` (the generator), `node --test scripts/test/changed.test.mjs` (the changed-only runner), `node tare/tests/shadow-undo/check.mjs` (shadow-undo's git side), `node tare/scripts/backfill.check.mjs` (usage-meter's backfill), `node tare/scripts/collect-handoffs.check.mjs` (the fleet skills' handoff collector), `node tare/sdd/test/harness.mjs` (the sdd workflows).
