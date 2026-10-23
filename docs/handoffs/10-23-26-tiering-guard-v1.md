# Handoff 10-23-26: tiering-guard v1 (phase 1, P1-C)

## State

- Branch `master`, no remote. Commit `dbb61da`: `mods/tiering-guard` and its entry in `.claude-plugin/marketplace.json`. Then this handoff.
- **Installed at user scope** 10-23-26 with the user's go-ahead (read from `mods/tiering-guard`; userConfig left at defaults). lean-gate refused the whole mod until `/lean on tiering-guard all` (the `mod:` group) and `/lean on plugin:tiering-guard all` (its agents); both now on everywhere. Fresh headless session after that: Explore with no model ran on haiku, all 8 `tiering-guard:*` types listed.
- Checks: `claude plugin test mods\tiering-guard` 10 pass; `claude plugin validate` passes (directory-profile notes only: no icon); `scripts\typecheck-mod.ps1 mods\tiering-guard` clean.

## What it is

| File | Holds |
|---|---|
| `hooks/policy.ts` | Pure rules: the type table (`Explore`, `claude-code-guide`, `statusline-setup`: haiku; `Plan`, `general-purpose`, `*`: sonnet), `decideSpawn`, `highEffortOf`, `lowered`, the mix and status text |
| `hooks/register.ts` | `agent.spawn` (default or refuse, Fable, counts the mix; fails open), `tool.call` on Agent (xhigh and max: `$.ui.ask` Run it, Use high, Refuse; fails open), `session.start` (status after a reload) |
| `agents/*.md` | `haiku`, `sonnet-low/medium/high`, `opus-low/medium/high/xhigh`, generic bodies (no push, shas from git) |
| `types/index.d.ts` | `$.state` `mix`: models by family, defaulted, refused |
| `.claude-plugin/plugin.json` | `userConfig`: `noModel` (default, refuse, allow), `typeModels` (JSON over the table; `keep` defers to the type's definition), `blockFable` (false; set true at work), `highEffort` (ask, allow, refuse) |

## Verified live (headless 2.1.308, `--plugin-dir`)

1. **Explore with no model**: with the mod it ran on Haiku 5.5 (684 output tokens on haiku, the sonnet main thread 153); without it, on the main model (Sonnet 5.5 only).
2. **xhigh under `-p`**: `tiering-guard:opus-xhigh` refused with `tiering-guard: effort xhigh refused for "..."` (nobody to ask, so refuse).
3. **The agent types load** (all 8 listed) only with lean-gate disabled for the run. **lean-gate hides `plugin:tiering-guard`'s agents**, and installed it will likely refuse `mod:tiering-guard` itself: after install the user runs `/lean on tiering-guard all`. Note left for P1-B in the shared notes folder (suggest adding both keys to lean-gate's `DEFAULT_ON`).

Not seen yet: the status entry and the ask dialog in the terminal and the desktop (needs the install and the user's eyes).

## API learnings (engine 2.1.308)

- `agent.spawn` has no `effort`; the Agent tool's input has (`tool.call` on `Agent`, `e.effort`, `e.subagent_type`). So the effort check lives on `tool.call` and does not see workflow agents' effort.
- `agent.spawn`'s `model` is the Agent call's parameter only; undefined means the definition's, then `CLAUDE_CODE_SUBAGENT_MODEL`, then the parent's. A hook cannot read a definition's model, so a table entry `keep` trusts it, and the plugin's own `tiering-guard:` types always pass.
- `next(e)`'s result carries the resolved model (an alias when a hook set one): the mix counts that.
- Test kit: `$.agent.spawn` needs the full input (`tool_use_id`, `provider`, `parentModel`, `background`, `fork`); `$.ui.ask` is answered by a `tool.call` hook on `AskUserQuestion` returning `{ result: { questions, answers: { [question]: label } } }`; options per test with `test(name, { options }, body)`.
- A `.catch` that throws after `next` ran keeps the last `next`'s answer (fail open without a double spawn).
- A plugin's `agents/` loads for a hooks-module mod too (named `<plugin>:<file>`).

## Next steps

1. Done except the eyes check: check in a fresh desktop and terminal session: status entry `agents haiku 1 · 1 defaulted` after an Explore dispatch, the effort dialog on `tiering-guard:opus-xhigh`.
2. Work setup (P1-E's `docs/work-setup.md`): `blockFable: true`, consider `noModel: refuse`.
3. Phase 3 (P3-4): the classifier router and the prefix stagger.

## Resume prompt

```
Continue genericBuildTools: tiering-guard v1 follow-up. Read docs/handoffs/10-23-26-tiering-guard-v1.md. It is installed and on in lean-gate; check the status entry and the xhigh dialog live in the desktop and a terminal. Don't push.
```
