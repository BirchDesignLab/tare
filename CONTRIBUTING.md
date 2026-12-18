# Contributing

Tare is maintained by one person, on their own schedule, so replies can take a while and the scope stays narrow on purpose.

**Bug reports and ideas are welcome as issues.** A reproduction, your Claude Code version and the output of `/tare doctor` make a report much easier to act on.

**If you want a change, open an issue first**, so nobody spends effort on something that does not fit. A pull request that arrives without one may sit for a long time or be closed, however good it is. That is about scope and time, not about you.

**Forks are welcome.** Tare is [MIT licensed](LICENSE): take it somewhere it fits better.

## If a pull request is agreed

Every change to `master` lands through a pull request; direct pushes are blocked by repository rules.

Run these before you open it:

```
claude plugin validate tare
node scripts/test/changed.mjs
node scripts/build/manifest.mjs --check
node scripts/pricing/sync.mjs --check
.\scripts\typecheck-mod.ps1 tare
```

`node scripts/test/changed.mjs` runs only the plugin tests your change touches (`--list` shows which and why; `--base <ref>` compares with another ref). The full suite, `claude plugin test tare`, is CI's job: about 970 tests that mount the whole module time out on a busy machine. Run it yourself with `node scripts/test/changed.mjs --all` only on a quiet one.

CI runs the plugin's checks three times: on a pinned Claude Code version (`plugin (pinned)`, the gate), on the latest (`plugin (latest)`, advisory), and on 2.1.331, the oldest version Tare says it loads on (`plugin (floor)`). A red floor means the change uses an API that version lacks: keep to the older API, or raise the stated minimum in doctor and the READMEs. If only the latest one is red, the engine changed, not your pull request; say so in the description and carry on.

- A feature lives in `tare/hooks/features/<name>/` and its tests in `tare/tests/<name>/`. How one is built, and the rules the engine enforces, are in [tare/hooks/features/README.md](tare/hooks/features/README.md).
- Files marked as generated (`tare/hooks/catalog.ts`, `tare/types/index.d.ts`, the generated blocks of `tare/hooks/register.tsx` and `tare/.claude-plugin/plugin.json`, `tare/hooks/shared/prices.ts`) come from `node scripts/build/manifest.mjs`; never edit them by hand.
- Bump the version in `tare/.claude-plugin/plugin.json` (patch for a fix, minor for a feature or a changed default), run the generator again, and add a line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md).
- onetool's engine shows every seat before a paid run. From 1.7.3 a repo or `--to` install writes `dispatch.mjs`, which the engine asks first, so a bump needs nothing there; the harness keeps `dispatch.mjs` true to the workflows. Only a `--repo` or `--user` install (no `dispatch.mjs`) falls back to the engine's `KIT_VERSIONS` table: when that matters, run onetool's `scripts/probes/kit-roles-diff.mjs` against the new version and add it there.
- When what a user sees, types or configures changes, update the feature's page in `docs/features/`, and the root README if a level's list or a sample line changes.
- A number in a doc says how it was measured. Sample figures in images and demos are invented; never commit real spend, ledgers or transcripts.

In the description, say what changed, why, and how you checked it, including whether you looked in the terminal, the desktop app or both. Tare is built on Windows, so a check on macOS or Linux is especially useful.
