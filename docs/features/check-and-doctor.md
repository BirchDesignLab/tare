<img src="assets/check-and-doctor/banner.svg" alt="check-and-doctor, every level">

[Tare](../../README.md) › [docs](../README.md) › every level › check-and-doctor · [next: usage meter →](usage-meter.md)

**Two commands that come with every level: bring up each surface Tare draws, and check the setup.**

| Level | Default | Option | Command |
|---|---|---|---|
| **every level** | on at every level, even with every feature off | none | `/tare check` · `/tare doctor` |

<img src="assets/check-and-doctor/demo.svg" alt="/tare doctor checks the setup line by line; the /tare check pane lists each feature's surfaces with Show, OK and Wrong, and marks the rows already checked." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| Check pane heading | Progress on the surface you are checking: `tare check · desktop · 12 of 30 checked · 2 wrong` |
| A row | Its mark, the surface, then Show, OK and Wrong: `✓ Rate-limit band  Show  OK  Wrong` |
| A feature that is off | Heading says so; no Show: `radar · off at this level: /tare level, or set it on in /config` |
| Results file | One table per surface checked: `## desktop: 26 ok, 2 wrong, 2 not checked` |
| Doctor | One line per finding, then what to look at: `tare 1.0.0 doctor: 1 to look at.` |

## What it saves

Not measured yet. Timing one full sitting of the check with Show against bringing each surface up for real (a 300k context, an expiring cache, a finished CI run) would measure it.

## Turn it on

It comes with Tare; there is nothing separate to install. Both commands work at every level, even with every feature off.

## Commands

| Command | Does |
|---|---|
| `/tare check` | Open the check pane |
| `/tare check results` | Write `checks-<date>.md` under `<Claude config dir>/tare/` and hand it to Claude with your next prompt |
| `/tare check clear` | Forget every result |
| `/tare doctor` | Print the self-check |

The pane's own buttons: **Write results** (same as `/tare check results`), Clear, Close.

## When Tare is not running

If `/tare` is not a command, Tare's hooks module is not loaded, so neither command can answer. Claude Code turns installed mods off, Tare among them, in these cases:

- **`--safe-mode` or `--bare`**: a session started with either runs no installed mod.
- **The hooks worker crashed three times**: installed mods share one worker. If it stops three times and Claude Code cannot trace the stops to one mod, it unloads every mod that is not built in, with the line `hooks: mods that run in the hooks worker are off for this session: it crashed 3 times`. `/reload-plugins` loads them again. A crash traced to one mod unloads that mod alone (`<mod> was unloaded: it crashed the hooks worker`).
- **The rollout switch**: Anthropic can turn installed mods off remotely. `claude plugin test`, run in your shell from a folder that holds no mod, says so (`the rollout switch served off`).
- **Settings and policy**: `disableAllHooks`, an organization's `allowManagedModsOnly` or `allowManagedHooksOnly`, or a folder whose trust prompt you have not answered.

To read the reason, start Claude Code with `--debug` and search the log for `hooks module tare`. [Troubleshoot a mod](https://code.claude.com/docs/en/plugins/mods/troubleshoot) lists every message.

<details><summary><b>Settings</b></summary>

None.

</details>

<details><summary><b>How it works</b></summary>

**The check catalog** is `tare/hooks/check.ts`: 30 rows, keyed by feature, across all ten features. Each row names the command that serves it and how Show brings it up:

- `demo` runs `/<command> demo <id>`: the feature draws the surface through its real code with sample figures marked `(demo)`. These rows come from each feature's own list of demo ids, so a new demo adds a row by itself.
- `open` runs the real command (`/meter`, `/meter waste`, `/lean`, `/radar answer`, `/sdd help`).
- `look` has no Show, only a hint saying where to look or what to do: the status segments, a routed agent, a papercut hint, the fleet skills in the typeahead.

Demos change nothing real: buttons on a demo surface only toast what they would do. `/<command> demo off` clears that feature's demo; `/<command> demo` lists its ids.

Results are kept in Tare's store by check and by surface (terminal or desktop, from where you pressed OK or Wrong), so one pane drives both checks and a sitting can span sessions and reloads. The file has one table per surface seen, each check marked `ok`, `WRONG`, `not checked` or `off`.

**The doctor** runs each probe on its own, so one failure never stops the rest. Each line is `ok`, `warn` (works, but something is off) or `FAIL`:

| Finding | What it checks |
|---|---|
| engine | Claude Code's version against 2.1.331, the oldest Tare loads on |
| features | The level, the features on, and any that failed to register |
| gh | Found and signed in; a warning only while radar is on |
| git | Found; radar, shadow-undo and the usage report need it |
| cache TTL | Known, and from where: the `cacheTtl` option, `CLAUDE_CODE_PROMPT_CACHE_TTL`, the `promptCacheTtl` setting, or what usage-meter learned |
| ledger | usage-meter's ledger folder (`usageMeterLedgerDir`, else `<Claude config dir>/usage-meter`) is writable |
| old plugins | The separately installed plugins Tare replaces: still enabled, their hooks run beside Tare's |
| prices | The date of the list-price table the cost figures use |
| work seat | Always `ok`: a pointer, not a probe. On a Team or Enterprise login, or with managed settings, some of Tare's hooks do not run, and a mod cannot tell; it points to [On a Team or Enterprise seat](../../README.md#on-a-team-or-enterprise-seat) |

</details>

<details><summary><b>Limits</b></summary>

- Show calls the feature's own answer for the command, not the engine's command runner (a pane button's `$.command.run` skips the plugin's own hooks). Nothing shows in the transcript; a toast carries the first line of the answer.
- A surface only real use can bring up (a routed agent, the status entry, a skill listing, a papercut hint) is a `look` row: do the thing, then mark it.
- The catalog is a fixed list; a surface a feature draws outside its demos needs a row there.
- The doctor writes a small `.tare-doctor` file into the ledger folder to test it, whether or not usage-meter is on.
- The doctor finds old plugins by their old marketplace name only.
- Desktop app: the pane is built so the desktop check can be done by eye. Show failed on every row in the terminal and the desktop app up to 1.3.3 (fixed in 1.3.4, checked by the test suite; a sitting with the fix is not yet done). VS Code draws no plugin UI, so the pane does not show there; `/tare doctor` is plain text and works anywhere.

</details>

---
<sub>← <a href="../README.md">all docs</a> &nbsp;·&nbsp; <b>every level</b>: <b>check-and-doctor</b> &nbsp;·&nbsp; <a href="usage-meter.md">usage meter</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
