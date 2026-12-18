<img src="assets/tiering-guard/banner.svg" alt="tiering-guard, core level">

[Tare](../../README.md) › [docs](../README.md) › core › tiering-guard · [next: sessions →](sessions.md)

**Every subagent runs on the model and effort you meant, not silently on your main model.**

| Level | Default | Option | Command |
|---|---|---|---|
| **core** | on at core and above | `tieringGuard`: `auto` · `on` · `off` | `/tiering` |

<img src="assets/tiering-guard/demo.svg" alt="Three subagents dispatched with no model are routed to haiku and sonnet by their task, each row tagged with its route and the weight of its report, and the status entry counts the mix." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Status segment | Its part of Tare's one status entry: `haiku×3 · sonnet×1 · 2 routed · 1 defaulted` |
| Toast at launch | Where a dispatch with no model went: `find loader: haiku (lookup)` |
| Agent row | A routed agent's description says how it was classified: `review the diff [research: sonnet medium]`. When its report lands, the row shows the report's weight: `report 2.4k` |
| Effort dialog | A fan-out at xhigh or max asks first: `10 agents × ~46k cold prefix ≈ $2.30 on opus` |
| Agent types | Nine types, each with its own model and effort, from `tare:haiku` to `tare:opus-xhigh`, plus `tare:session`. |

## What it saves

Not measured yet. A month of usage-meter ledgers before and after turning it on, split by subagent model, would measure the router. For the stagger, `tare/scripts/tiering-guard/stagger-probe.mjs` dispatches three sibling subagents and reads each one's first call from usage-meter's ledger: a follower that shared the leader's prefix shows a large cache read and a small cache write.

## Turn it on

It comes with Tare; there is nothing separate to install. It is in the core level, the default, so it is on from the first session. Set `tieringGuard` to `off` to drop it, or to `on` to keep it whatever the level.

## Commands

| Command | Does |
|---|---|
| `/tiering` | This session's subagent mix (the status segment's text) and the active settings. |
| `/tiering demo dialog` | Shows the effort dialog with a sample price, marked `(demo)`. Nothing is dispatched; the pick is toasted. |
| `/tiering demo off` | Clears demo state. `/tiering demo` alone lists the ids. |

<details><summary><b>Settings</b></summary>

In `/config`, under tare. The rows show while the tiering guard is on.

| Option | Default | What it does |
|---|---|---|
| `tieringGuard` | `auto` | `auto` follows the level (on from core); `on` or `off` whatever the level |
| `tieringGuardNoModel` | `default` | `default`: the table's model; `refuse`: refuse the dispatch; `allow`: let the engine decide (often the main model) |
| `tieringGuardTypeModels` | empty | JSON merged over the type table, e.g. `{"Explore":"sonnet","my:agent":"keep"}`; `keep` lets the type's definition decide; `*` is every other type |
| `tieringGuardBlockFable` | `false` | Refuse Fable and Mythos models for subagents |
| `tieringGuardHighEffort` | `ask` | Effort xhigh and max: `ask` (a fan-out asks, one agent runs), `allow` or `refuse` |
| `tieringGuardFanOutAsk` | `10` | Under `ask`, how many agents launched together make a fan-out; `1` asks every time |
| `tieringGuardRouter` | `true` | Route a dispatch with no model by a classification of its task; off, the type table alone |
| `tieringGuardRouteModels` | empty | JSON merged over the routes, e.g. `{"judgment":"sonnet high","research":"haiku"}` |
| `tieringGuardStagger` | `true` | Hold siblings until the first has written the shared prefix |

A bad JSON value keeps the built-in table or routes and says why in the debug log.

</details>

<details><summary><b>How it works</b></summary>

**What the caller gave stands.** A model the call names is never changed. An effort the call gives is never lowered, and an effort of high, xhigh or max with no model is taken as the caller saying the task is deep: it goes to the judgment model with no classification.

**A dispatch with no model is routed by its task.** Haiku classifies the description and the head of the prompt as one of four kinds, and `tieringGuardRouteModels` maps each to a model and effort:

| Kind | Built-in route |
|---|---|
| lookup | haiku |
| research | sonnet medium |
| mechanical edit | sonnet low |
| judgment | opus high |

Explore and claude-code-guide only look things up, so they are capped at sonnet (the tag says `read-only cap`); Plan is not, because a plan is judgment. The effort is set on each of the agent's requests. A classification that fails or names no kind falls back to the type table.

**The type table** (when the router is off, fails, or for workflow agents and teammates): Explore, claude-code-guide and statusline-setup get haiku; Plan, general-purpose and every other type get sonnet. `tieringGuardNoModel: refuse` refuses instead. A forked or resumed agent is left alone.

**Agent types.** While the feature is on, Tare registers nine types at session start: `tare:haiku`, `tare:sonnet-low`, `tare:sonnet-medium`, `tare:sonnet-high`, `tare:opus-low`, `tare:opus-medium`, `tare:opus-high`, `tare:opus-xhigh` and `tare:session`. Each sets its own model and effort, so the router leaves it alone. No repo needs `.claude/agents`. The older `tiering-guard:<tier>` names are still recognised as tiered types.

**The session's own model, on purpose.** A dispatch with no model cannot be told from one that forgot to pick, so it is routed. `tare:session` is how to mean the session's model: it inherits it, with a brief that leaves room. Under `tieringGuardBlockFable` it is refused on a Fable session.

**Siblings are staggered.** Subagents spawned together with the same parent, type and model share a ~46k prompt prefix (system prompt and tools) that each would write cold. The first starts at once; the others wait until its first reply streams (the prefix is cached by then), at most 7 seconds, and read the prefix from cache.

**Fable refused** under `tieringGuardBlockFable` (for setups where Fable is not allowed): by name, by `inherit`, by a fork of a Fable session. Mythos ids such as `claude-mythos-5-2` count as Fable.

**A fan-out at xhigh or max asks first**, with its cold-prefix price: **Use high** (the first pick, so Enter is the cheap answer), **Run at xhigh**, or **Refuse**. One deep agent is the caller's choice and runs. What asks is the same choice paid many times: `tieringGuardFanOutAsk` or more Agent calls in one step, or a Workflow script at xhigh or max that loops, maps, or uses `parallel` or `pipeline` (Use high rewrites the script's efforts). A script naming Fable is refused under `tieringGuardBlockFable`. With nobody to answer (`claude -p`, or the dialog dismissed) the fan-out is refused, and the refusal tells the model to go on at high or ask you first.

**Launch toasts**: one or two dispatches each say their route; three or more launched together say it once for the lot.

**Fails open**: a guard that breaks lets the dispatch through unguarded rather than stop every subagent.

</details>

<details><summary><b>Limits</b></summary>

- The router costs one Haiku call per routed dispatch and about a second before the spawn.
- A type under `keep` with no model of its own inherits the main model; `tieringGuardBlockFable` cannot see that in advance.
- A workflow agent's effort is read from the script's text (`effort: 'xhigh'`): an effort computed at run time, or a named workflow, passes unasked. The agent count in its price is the script's `agent(` call sites, a floor. A script that fans out some other way, with fewer than `tieringGuardFanOutAsk` call sites, passes unasked.
- A fan-out through Agent calls is counted per step: ten deep agents launched one step at a time are ten single agents, and none asks.
- The stagger helps only siblings sharing type and model; a leader that never streams holds its followers the full 7 seconds.
- The status segment counts dispatches, not tokens: [usage-meter](usage-meter.md) has the cost.
- The fan-out price uses Tare's list prices; a model no row matches is priced as Opus 5.5 and marked `est.`.
- The agent types are registered only while the feature is on: with it off, no `tare:<tier>` type is offered.
- Desktop app: the status entry and the xhigh dialog with Refuse were seen working before the guard joined Tare; the routed tag on an agent row and the dialog's price line are not yet checked by eye (`/tare check` walks them).
- VS Code draws no mod UI.

</details>

---
<sub>← <a href="lean-gate.md">lean gate</a> &nbsp;·&nbsp; <b>core</b>: <a href="usage-meter.md">usage-meter</a> · <a href="lean-gate.md">lean-gate</a> · <b>tiering-guard</b> · <a href="sessions.md">sessions</a> · <a href="look.md">look</a> · <a href="feedback.md">feedback</a> &nbsp;·&nbsp; <a href="sessions.md">sessions</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
