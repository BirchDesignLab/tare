# Contributing to Tare

Bug reports, fixes and new measurements are welcome. This page covers how to add or change a feature of the one plugin, the checks a change must pass, and what a pull request needs.

## Layout

- `tare/`: the plugin. One hooks module (`hooks/register.tsx`) that calls each feature only when it is on.
- `tare/hooks/features/<name>/`: one folder per feature: `feature.json`, `options.json`, `state.d.ts`, `index.ts(x)` and its other files. The contract is [tare/hooks/features/README.md](tare/hooks/features/README.md).
- `tare/tests/<name>/`: that feature's tests. `tare/tests/` also holds the entry module's tests and `solo.ts`.
- `tare/skills/` (the fleet skills) and `tare/sdd/` (the sdd workflows, inert until `/sdd install`).
- `scripts/build/manifest.mjs`: the generator. `scripts/pricing/`: the one price table. `scripts/brand/`, `scripts/screenshots/`: images and demo casts. `scripts/analysis/`: the waste census.
- `docs/features/`: one page per feature. `.claude-plugin/marketplace.json`: the marketplace, id `tare`.

## Adding or changing a feature

1. **Load the plugin-authoring skill** in your session first. It knows the hooks API and writes the type declarations the type check reads.
2. **Work on a scratch copy, not the live one.** If you installed from a local clone, every session on your machine runs tare from its folder, and a broken lean-gate blocks MCP and Skill calls everywhere (it fails closed). Copy `tare/`, `scripts/build/` and `scripts/pricing/` to a scratch folder, change and check there, then copy back.
3. **Stay inside your feature's folder and its test folder.** Everything else is shared or generated. A new feature starts with a `feature.json` (name, title, level, order, blurb; `skills` or `band` when it has them); its options go in `options.json` with bare names, and the generator prefixes them with the feature id (`gitSeconds` becomes `radarGitSeconds`). Follow the contract's rules on matchers, `$` across files, the status segment and the band.
4. **Run the generator**: `node scripts/build/manifest.mjs`. It writes the plugin's options in `tare/.claude-plugin/plugin.json`, `tare/hooks/catalog.ts`, the generated blocks of `tare/hooks/register.tsx` and `tare/types/index.d.ts`. Never edit those by hand.
5. **Write tests with `solo`.** `test(name, solo('<feature>', { <option>: <value> }), body)` loads tare with your feature on and every other off; options use the bare names. `also(...)` turns more features on beside it.
6. **Look at it.** `/reload-plugins` in a session; most features have a `demo` command (`/meter demo <id>`, `/radar demo <id>`, ...) that draws a surface with sample data, and `/tare check` lists every surface with a Show button.
7. **Bump the version** in `tare/.claude-plugin/plugin.json` (patch for a fix, minor for a feature or a changed default), run the generator again (it copies the version into `catalog.ts`), and add a line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md).
8. **Update the docs** when what a user sees, types or configures changes: the feature's page in `docs/features/`, and the root README if a level's list or a sample line changes.

## Checks

```
node scripts/build/manifest.mjs --check
claude plugin validate tare
claude plugin test tare
.\scripts\typecheck-mod.ps1 tare
```

All clean, and `/tare` lists the feature as on at its level. Also, when you touch them:

- Generator: `node --test scripts/build/manifest.test.mjs`.
- Prices: edit `scripts/pricing/prices.json`, run `node scripts/pricing/sync.mjs` to write the copies, and `node scripts/pricing/sync.mjs --check` to confirm none drifted.
- shadow-undo's git side: `node tare/tests/shadow-undo/check.mjs`. usage-meter's backfill: `node tare/scripts/backfill.check.mjs`.
- Brand assets: `node scripts/brand/build-all.mjs`. Demo casts: `node scripts/screenshots/build-casts.mjs`.

## Claims and numbers

- A number in a README or feature page says how it was measured and where, so anyone can run it again.
- Do not claim a saving the census has not shown: measure with `node scripts/analysis/waste-census.mjs` before and after.
- Sample figures in images and demos are invented. Never commit real spend, ledgers, transcripts or anything from `<Claude config dir>`.

## Pull requests

- One feature or one concern per pull request.
- Say what changed, why, and how you checked it: the checks you ran, and whether you looked in the terminal, the desktop app, or both. Say which you did not.
- Include the version bump and the CHANGELOG line.
- Keep the voice of the existing pages: plain, specific, no claims without a measurement.
- Tare is built on Windows, so a check on macOS or Linux is especially useful. Say which platform you checked on.

By contributing you agree your work is released under the [MIT license](LICENSE).
