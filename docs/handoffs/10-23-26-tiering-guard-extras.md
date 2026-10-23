# Handoff 10-23-26: tiering-guard 1.2.0, the router and the prefix stagger (phase 3, P3-4)

## State

- Branch `master`, no remote, not pushed. One commit: `mods/tiering-guard` and this handoff.
- tiering-guard **1.2.0**. Installed sessions load it from `mods/tiering-guard` (the debug log reads `hooks.json` there): new sessions run it; open sessions keep 1.1.1 until `/reload-plugins` (green: 19 tests, validate, type-check). `claude plugin update tiering-guard@generic-build-tools` was also run (cache `1.2.0`; `installed_plugins.json` had said 1.0.0): harmless, the folder is what loads.
- Checks: `claude plugin test mods\tiering-guard` 19 pass; `claude plugin validate` passes; `scripts\typecheck-mod.ps1 mods\tiering-guard` clean.

## What it does now

| Piece | How |
|---|---|
| **Router** | `agent.spawn`: a dispatch with no model (one the type table would default; not a workflow agent, teammate, fork, resume, `keep` or own tiered type) is classified by `$.model.classify` on Haiku (description + first 4,000 chars of the prompt) as lookup, research, mechanical edit or judgment, then mapped through `routeModels` (built in: haiku; sonnet medium; sonnet low; opus medium). Explore, Plan, claude-code-guide capped at sonnet. Fable under `blockFable`, an unknown label or a failed call: the type default. |
| **Visible** | The description gets `[research: sonnet medium]` (`, read-only cap` when capped); the status entry counts `N routed`. |
| **Effort** | Kept per `agentId` from the spawn's answer; a `turn.step` hook sets it on each of the agent's requests (models with effort only). An Agent call that gave its own `effort` keeps it (keyed by `tool_use_id`). |
| **Fan-out price** | The xhigh/max ask now names the price: `3 agents × ~46k cold prefix ≈ $0.69 on opus` (sibling count: the Agent calls in the parent's last step, from `turn.step`'s `toolUses`; 1.25x input per agent). |
| **Workflow** | `tool.call` on Workflow reads `script` (or `scriptPath` via `$.fs.read`; a named workflow passes): Fable named → refused under `blockFable`; `effort: 'xhigh'/'max'` → the same ask, `agent(` call sites as a floor for the count; Use high rewrites the script's efforts. |
| **Stagger** | `agent.spawn`: siblings with the same parent, type and model: the first leads; followers wait (`Promise.race` of the leader's first streamed chunk, seen by `turn.step`, and `$.clock.sleep`, cap 7 s from the leader's start, inside the 10 s hook budget). |
| **Settings** | `router` (true), `routeModels` (JSON, `"<model> [effort]"` per kind), `stagger` (true). |

Files: `hooks/route.ts` (new, pure: kinds, routes, price, script scan, `Stagger`), `hooks/policy.ts` (config, `routed` count), `hooks/register.ts`, `types/index.d.ts` (`routed?`), `scripts/stagger-probe.mjs` (the live check).

## Verified live (headless 2.1.308)

1. **Stagger** (`node mods/tiering-guard/scripts/stagger-probe.mjs`, three `general-purpose` sonnet siblings, each run in a fresh temp folder; first calls from usage-meter's `.calls.json`):

   | Run | Leader write / read | Followers write / read (each) |
   |---|---|---|
   | 1.1.1 installed | 28,258 / 0 | 28,258 / 0 (all cold) |
   | 1.2.0 `--plugin-dir` | 3,505 / 24,753 | **0 / 28,258** |

   Followers read the whole prefix. In an empty folder the prefix is 28k; in this repo it is ~46k. Followers started ~6 s after the leader (tSec 7 vs 13-14): that is the hold's cost in wall time.
2. **Router**: `list files` → `[lookup: haiku]`, ran on Haiku (`model (inherit) -> haiku by a hook`, status `agents haiku 1 · 1 routed`), installed and `--plugin-dir`. `explain a.py` → `[research: sonnet medium]`.
3. **Effort**: with `routeModels` `{"research":"sonnet low"}`, the subagent's requests carried `output_config.effort: "low"` while the main thread ran `medium`.

Not live-checked: the Workflow ask and the price line in the dialog (test kit only), the stagger with background agents.

## Learned (engine 2.1.308)

- `$.model.classify(text, labels, { model: 'haiku' })` ~1.1 s; a test answers it with `on('model.classify', () => ({ value: label }))`.
- A `turn.step` stream in a test must be read to its end (`for (;;) await s.next()`), `.result` alone never runs the hooks.
- `$.clock.now` needs `mock.clock(on)` in every test that spawns now.
- Concurrent Agent calls run their `agent.spawn` hooks concurrently; a module-level promise resolved from another dispatch (`turn.step`) releases a waiting hook.
- `claude plugin details` shows the folder's manifest version; `installed_plugins.json`'s `installPath` was stale and unused.

## Next steps

1. Eyes check in the desktop: the routed tag in the agent row, `N routed` in the footer status, the price in the xhigh dialog.
2. Tune `routeModels` at work (`blockFable: true`; consider `judgment: "sonnet high"` for the monthly limit).
3. Measure over a week with `scripts/analysis/waste-census.mjs`: workflow and Agent followers' first-call cache writes should drop.

## Resume prompt

```
Continue genericBuildTools: tiering-guard 1.2.0 follow-up. Read docs/handoffs/10-23-26-tiering-guard-extras.md. Check in the desktop the routed tag, the status entry and the xhigh dialog's price line; then measure the stagger's saving over real sessions with scripts/analysis/waste-census.mjs. Don't push.
```
