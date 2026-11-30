# Porting a mod into tare

tare is one plugin with one hooks module (`tare/hooks/register.tsx`). Each feature is a folder here; the entry
module imports every ported feature statically and calls its `register` only when the feature is on. A porting
agent touches **only its own feature folder** and **its own test folder** (`tare/tests/<name>/`), then runs the
generator. Everything outside those two folders is shared or generated: do not edit it; say what you need instead.

| Feature folder   | From                                   | Level |
| ---------------- | -------------------------------------- | ----- |
| `usage-meter`    | `mods/usage-meter`                     | core  |
| `lean-gate`      | `mods/lean-gate`                       | core  |
| `tiering-guard`  | `mods/tiering-guard` (+ `agents/*.md`) | core  |
| `radar`          | `mods/radar`                           | flow  |
| `papercut`       | `mods/papercut` + `mods/coach`         | flow  |
| `shadow-undo`    | `mods/shadow-undo`                     | flow  |
| `handoff`        | `mods/handoff`                         | flow  |
| `inbox-batcher`  | `mods/inbox-batcher`                   | fleet |
| `fleet-skills`   | `plugins/lean-sessions` (skills only)  | fleet |
| `sdd`            | `plugins/sdd-kit` (workflows, scripts) | fleet |
| `_probe`         | placeholder for tests (level `manual`) | -     |

`mods/suite` became the entry module's `/tare check` (hooks/check.ts, checkpane.tsx); `/tare doctor` is new
(hooks/doctor.ts).

## 1. File layout

```
tare/hooks/features/<name>/
  feature.json      already there: name, title, level, order, blurb[, skills, band]. Do not change level or order.
  options.json      the mod's userConfig object, field names bare (section 2). Optional.
  state.d.ts        the mod's $.state types plus `export interface State { ... }`. Optional.
  index.ts(x)       the hooks module: `export const register: Feature = ...`. Its presence marks the feature ported.
  *.ts(x)           the mod's other hooks files (watch.ts, policy.ts, ...), moved as they are.
tare/tests/<name>/  the mod's tests, ported (section 6).
```

Then run `node scripts/build/manifest.mjs` (writes `tare/.claude-plugin/plugin.json` options, `hooks/catalog.ts`,
the generated blocks of `hooks/register.tsx`, `types/index.d.ts`). Never edit those by hand.

## 2. options.json and option names

One rule, applied by the generator: **a field in options.json is bare, and the generator always puts the feature id
(the folder name in camelCase) in front**. radar's `gitSeconds` becomes `radarGitSeconds`, titled
`Radar: git status every (seconds)`; handoff's `dir` becomes `handoffDir`. The generator refuses a field that already
starts with the id (`handoffDir` in handoff's options.json would come out `handoffHandoffDir`). The entry module strips
the prefix again, so **your code reads the bare names**: `register(on, options, ctx)` gets `options.gitSeconds`,
defaults filled in. The feature id itself (`radar`) is the feature's `auto|on|off` override; do not declare a field
named like it. Rows of a feature that is off at the level in force are hidden from `/config` (the entry module's
`config.describe` hook sets `isHidden`).

**Shared options.** A setting several features read lives once, in `hooks/shared/options.json`, under its bare name in
the manifest too, with `usedBy` naming the features (kept out of the manifest). Each of those features gets it in
`options` by that name. Today: `cacheTtl` (usage-meter and handoff). Its row shows while any feature in `usedBy` is on.
Do not declare a shared field in a feature's options.json (the generator refuses it).

papercut takes coach's fields too: put both mods' fields in `papercut/options.json` (no name clashes today).

## 3. index.ts(x): the register signature

```ts
import type { Feature } from '../../shared/feature'

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options) // as the mod did
  on('session.start', {}, async ($, e, next) => { ... })
}
```

`ctx` is `{ plugin: 'tare', feature: '<name>', level, isOn(name) }`. It carries no function that takes `$`: see 3c.

What to change in the mod's code, in order:

a. **Every hook gets a matcher.** Where the mod wrote `on('session.start', hook)`, write
   `on('session.start', {}, hook)`. tare is one module, and two matcherless hooks on one event refuse it at load
   ("registered twice without a matcher"), whatever branch would run. `{}` is a matcher, and identical matchers
   repeat fine. The generator's lint fails on a matcherless `on(...)`. Keep passing `on` itself (never a wrapper):
   that is how `claude plugin validate` sees your hooks.
b. **Hook order.** Features register in catalog order (core first, then `order`), first outermost; the entry
   module's own hooks are outermost of all. A hook that answers without calling `next` hides the event from every
   feature after it (radar answering `git status` in place means shadow-undo and papercut never see that call).
c. **`$` goes only into function declarations across files.** The engine's static scan follows `$` past an import
   only into a `function name($, ...)` declaration; a `const f = ($) => ...` exported from another file, a closure
   or an object's method refuses the module. Within one file a top-level const arrow is fine. Before you finish,
   any helper in another file that takes `$` must be `export function` / `export async function`.
d. **Status entry.** `$.ui.status(text)` becomes `status($, ctx, text)` (`import { status } from
   '../../shared/status'`). The text is your segment, unchanged; `undefined` clears it. The composer joins the
   segments with ` | ` into the plugin's one status entry in `STATUS_RANK` order, most important first (usage-meter,
   radar, inbox-batcher, tiering-guard, lean-gate; any other after, in catalog order), and cuts the line at 240
   characters from the right, so a footer that truncates loses the least important segment first.
e. **Welcome toast.** Delete it and the `welcomed` store key. The entry module toasts once for every feature
   newly on and `/tare` shows each feature's blurb (feature.json).
f. **Shared helpers.** Delete the mod's copy and import from `../../shared/`:
   - `paths.ts`: `configDir($)`, `dataDir($, '<folder>')`, `storeDir($)`. Keep the mod's data folder name
     (`usage-meter`, `handoff`, `coach`) so existing ledgers are found.
   - `slash.ts`: `slash(path)` (backslashes to `/`, no trailing slash).
   - `guard.ts`: `log($, ctx, text)` writes `tare/<name>: text` to the debug log; `await guard($, ctx, 'what',
     work)` runs work, logs and swallows a throw, never rejects (use `void guard(...)` for fire-and-forget).
   - `tz.ts`: `readTzOffset($, now)`; it keeps the store key `tz` (same shape as usage-meter, handoff, coach).
   - `demo.ts`: `parseDemo(args, IDS)`, `demoWords`, `demoHelp(command, IDS, ask)`, `DEMO_TAG`.
   - `prices.ts`: the generated price block (`LIST_PRICES`, `FALLBACK`, `modelFamily`, `ALIASES`); keep any
     helper the mod built on it in your folder.
g. **`$.state`.** Every atom ref says `plugin: 'tare'` (lint enforces). Keys keep their names, except these
   clashes, renamed with the feature id: `demo` becomes `usageMeterDemo`, `handoffDemo`, `inboxBatcherDemo`,
   `shadowUndoDemo`; `held` becomes `leanGateHeld`, `inboxBatcherHeld`. The generator fails on any other clash.
h. **`$.store`.** One store for the plugin now. Keep every key name. Known clash: `welcomed` (dropped, see e).
   `tz` is shared on purpose. lean-gate's `on`, `defaults`, `modes`, `toldHidden`, `last:<repo>`, `late:<repo>`,
   inbox-batcher's `managers`, usage-meter's `hours`, `learnedTtl` are unique. Old values sit in the old
   plugins' store files (`<configDir>/plugins/store/<mod>_<marketplace>-<hash>.json`, a JSON object of key to
   value); `$.fs.list`/`$.fs.read` reach them. The entry module's one-time migration (shared/migrate.ts) carries
   lean-gate's `on`, `defaults`, `modes` and usage-meter's `learnedTtl`, `hours` at the first session, before any
   feature's session.start; do not write one per feature.
i. **Names of other plugins.** Grep your folder for every old mod name (`'usage-meter'`, `'tiering-guard'`,
   `'radar'`, ...). `next.origin.plugin === '<old>'` becomes `'tare'`. A check whether another mod is loaded
   (`command.list` for `/handoff`, `c.plugin === 'radar'`) becomes `ctx.isOn('handoff')`.
j. **One per plugin.** Besides the status entry: the band above the prompt is one row per plugin, and tare ranks it
   (shared/band.ts). A feature that draws a band does not hook `AbovePrompt`: it sets `"band": <priority>` in its
   feature.json and exports `export async function band($, e): Promise<tree | undefined>` from its index (undefined:
   nothing to show). The generator writes the entry module's one `AbovePrompt` hook, which asks the offers of the
   features that are on, highest priority first, and draws the first that is not undefined; dismissed, the next one
   draws. Priorities: usage-meter 30, inbox-batcher 20, lean-gate 10. Rows are never stacked. A toast replaces only
   its own plugin's toast, so features' toasts now replace each other's (the store migration's line rides in the
   welcome toast for that reason).
k. **Tools and agent types change name.** `$.tool.register` names become `mcp__tare__<name>` (handoff's recall
   tool); agent types become `tare:<name>`. tiering-guard: register the nine types with `$.agent.register(spec)` in
   its session.start (spec = the agent file's frontmatter fields plus `prompt` = its body; confirmed live to answer
   `{ agent: '<plugin>:<name>' }`), never as `tare/agents/*.md` (those load whatever the level), and change every
   `tiering-guard:` literal to `tare:`.
l. **Commands** keep their names (`meter`, `lean`, `tiering`, `radar`, `snapback`, `handoff`, `inbox`); `tare` and
   `probe` are taken.

## 4. state.d.ts

```ts
// radar's $.state values.
export type Told = { noted: boolean; remoteKey: string }

/** The keys this feature adds to tare's $.state. */
export interface State {
  told: Told
}
```

The validator refuses a contract that imports, so the generator inlines every fragment into `tare/types/index.d.ts`
and puts each `State` member under `PluginState['tare']`. Rules: no `import`, `export ... from`, `declare module` or
`/// <reference>`; exported type names unique across all features (known clash: `Demo` in inbox-batcher and
shadow-undo: name them `InboxBatcherDemo` and `ShadowUndoDemo`). Your code imports its types from `./state`.

## 5. Skills and workflows (fleet-skills, sdd)

Skills go under `tare/skills/<skill>/SKILL.md`; list the skill names in feature.json `skills`. They load whatever the
level (a plugin's `skills/` load even when its module does not), and become `tare:<skill>`. sdd's workflows ship
inert under `tare/sdd/` (never a root `workflows/`, which would list them at every level). Hiding the fleet skills
while fleet-skills is off is the entry template's call to lean-gate's `gateFleetSkills(on, { level, isOn }, SKILLS)`,
made before any feature registers: while lean-gate is on, its own skill-listing filter and Skill deny do it (one Skill
gate per plugin, see 7); while lean-gate is off, `gateFleetSkills` registers the same two hooks.

## 6. Tests

Move the mod's tests to `tare/tests/<name>/`. Change:

- every mount or press site `plugin: '<old>'` to `plugin: 'tare'`;
- `test(name, body)` to `test(name, solo('<name>'), body)` (`import { solo } from '../solo'`): tare with your
  feature on and every other off;
- `test(name, { options: { gitSeconds: 10 } }, body)` to `test(name, solo('radar', { gitSeconds: 10 }), body)`
  (unprefixed names; extra test options go in the third argument);
- `$.state` refs to `plugin: 'tare'` and the renamed keys (3g);
- import paths: `../hooks/x` to `../../hooks/features/<name>/x`;
- status assertions stand: with one feature on, the entry is your segment as is (cut past 240 characters);
- delete welcome-toast tests; the entry's own `session.start` registers `/tare` and may toast, so a test that
  counts `command.register` or toasts should expect `tare` among them.

`tests/solo.ts` also exports `world(on)` (store, commands, status, toasts, log) and `START`, `CMD`.

## 7. Engine rules learned the hard way

- **Atoms are declared where they are used.** An atom passed to `read($, atom)` or `update($, atom, fn)` must be
  declared with `atom(...)` in the same file; an atom imported from another file is not followed by the scan.
- **`$` crosses files only into function declarations, transitively.** A helper another file calls with `$` must be
  `export function` / `export async function`, and so must every same-file helper it passes `$` on to: once `$` came
  in through an import, the scan refuses a `const f = ($) => ...` anywhere down that chain (handoff's `startHandoff`,
  called by usage-meter, made all of handoff's `$` helpers declarations; the same for each feature's `band`).
- **An inner hook's throw reaches the outermost hook's `.catch`.** Within one module, a hook that throws is answered by
  the `.catch` of the outermost registration on that event (with `next.called` as it stood there), not by its own. So
  one plugin must not stack two fail-closed gates on one event: lean-gate's fleet gate stands down while lean-gate is
  on for this reason.
- **A scratch copy needs scripts/pricing as well as scripts/build.** manifest.mjs imports `../pricing/sync.mjs` and
  reads prices.json: copy both folders beside `tare/` to run the generator elsewhere.
- **Every test mounts the whole module.** A test loads all features' code (its first `$` call costs about three times
  a single mod's), and the suite runs its files in parallel, CPU-bound. Keep features free of idle timers
  (usage-meter arms its ledger flush on a change instead of polling) and timer-heavy tests lean.

## 8. Done means

```
node scripts/build/manifest.mjs
node scripts/build/manifest.mjs --check
claude plugin validate tare
claude plugin test tare
.\scripts\typecheck-mod.ps1 tare -Tsc <path to tsc.js>
```

all clean, and `/tare` lists your feature as on (not "not ported yet") at its level. Also clean:
`node --test scripts/build/manifest.test.mjs`, `node scripts/pricing/sync.mjs --check`,
`node tare/tests/shadow-undo/check.mjs`, `node tare/scripts/backfill.check.mjs`.
