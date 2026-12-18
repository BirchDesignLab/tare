<img src="assets/fanout/banner.svg" alt="fanout, flow level">

[Tare](../../README.md) › [docs](../README.md) › flow › fanout · [next: papercut →](papercut.md)

**Counts the main thread's subagents and what their reports cost the context, and warns before a fan-out floods it.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | on at flow and above | `fanout`: `auto` · `on` · `off` | none |

## What you see

| Surface | What it shows |
|---|---|
| Toast | Once, when the reports still out would pass the line: `fanout: 4 subagents out at ~9k each would take the context from ~270k to ~306k` |
| Line note | The same, for the model, on the next Agent result: `fanout: the main context is ~270k tokens and 4 subagents are out; ... past the 300k line (fanoutLineK).` |
| Agent row | When a subagent's report lands, its row shows the report's weight: `report 2.4k` |
| Report note | On a report over the size: `fanout: this subagent's report put ~8.2k tokens into the main context ... Next time ask it for a short summary plus a file path for the details.` |
| Refusal | Only with a cap set: `fanout: 3 subagents are still out, the most fanoutMaxConcurrent (3) allows at once.` |

No band, pane, command or status segment. Nothing shows until a note fires. A report is never cut or rewritten: the notes ride beside it.

## What it saves

Not measured yet. A subagent's report lands whole in the main context and is read again on every later request, so ten reports of 8k tokens are 80k tokens on each call after them. The numbers that would measure it: the subagent share in `scripts/analysis/session-costs.mjs`, and the census carry for `Agent` results (how many tokens of Agent results each later call pays for), before and after.

## Turn it on

It comes with Tare; there is nothing separate to install. The flow level includes it: `/tare level flow`, or set the `fanout` option to `on`.

## Commands

None.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while fanout is on.

| Option | Default | What it does |
|---|---|---|
| `fanoutLineK` | `300` | Warn when the context plus agents out times the median report would pass this many thousand tokens |
| `fanoutReturnWarnTokens` | `6000` | A report over this many tokens gets the summary-plus-path note; 0 turns it off |
| `fanoutMaxConcurrent` | `0` | Refuse a main-thread spawn while this many are still out; 0: no cap |
| `fanoutMaxPerTurn` | `0` | Refuse a main-thread spawn past this many in one turn; 0: no cap |

Every refusal names the option that set its cap.

</details>

<details><summary><b>How it works</b></summary>

A hook on `tool.call` for the `Agent` tool, inside tiering-guard's (whose routing it leaves alone): it counts the call as out until its result comes back, and as one more for the turn; `turn.start` on the main thread starts the turn's count again; `$.session.usage()` gives the context.

- **The line.** At each spawn: context now + agents out (this one included) × the median report. Past `fanoutLineK` thousand, one toast and one note waiting for the next Agent result to come back. It stays quiet until a spawn finds the sum back under the line (after a compaction, say), then can warn again.
- **The median.** The newest 50 reports of this session; before the first, 3,000 tokens (a guess).
- **Report size.** The result's text as the model reads it, in characters over four.
- **Caps.** Checked before the spawn counts; a refused spawn is not counted.
- **Only the main thread.** A subagent's own Agent calls pass by uncounted.

Every step fails open: a failure inside fanout lets the spawn run uncounted, and a failure after the spawn leaves its result as it was.

**The ledger.** One file per session at `<Claude config dir>/tare/fanout/<YYYY-MM>/<session id>.json`, rewritten after each report (the newest 500 kept); a resumed session reads its rows back:

```json
{ "v": 1, "session": "...", "started": 1795000000000,
  "returns": [ { "at": 1795000060000, "type": "Explore", "tokens": 4120 } ] }
```

</details>

<details><summary><b>Limits</b></summary>

- **Background agents are sized when they report, and count against `fanoutMaxConcurrent` until then.** An agent run in the background (the desktop app runs every agent that way) answers the Agent call at once with a launch notice and reports later. fanout keeps the launched agent's id. From the launch notice until its report (any status: completed, failed, stopped) the agent holds a slot, together with the foreground agents out; a launch over the cap is refused with the same text as a foreground one. An agent whose report never comes stops holding its slot 30 minutes after launch (long enough for a live research or review agent, short enough that a lost one does not block the session); a report that does arrive late is still sized. When the report arrives (`agent.report`), fanout writes the ledger row and adds the size note after the report's own text. Seen on CLI 2.1.334; an engine without `agent.report` leaves background reports unsized and never frees a slot early, so the 30 minutes applies. A remote agent's report is not in the ledger.
- **Not counted: Workflow agents.** A workflow script spawns its agents without an Agent call; they pass by fanout.
- Characters over four is a rough count: code and non-English text run more tokens per character.
- The line uses the context as the engine last measured it; with no figure (or the call failing), no line warning.
- The notes are text for the model; it may ignore them. A cap is the only thing that stops a spawn, and it is off until set.
- A cap counts this process's calls: a reload in the middle of a fan-out starts at zero.
- Desktop app: the toast and notes show the same way there.

</details>

---
<sub>← <a href="turf.md">turf</a> &nbsp;·&nbsp; <b>flow</b>: <a href="radar.md">radar</a> · <a href="turf.md">turf</a> · <b>fanout</b> · <a href="papercut.md">papercut</a> · <a href="checks.md">checks</a> · <a href="shadow-undo.md">shadow-undo</a> · <a href="condense.md">condense</a> · <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <a href="papercut.md">papercut</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
