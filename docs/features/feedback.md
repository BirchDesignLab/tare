<img src="assets/feedback/banner.svg" alt="feedback, core level">

[Tare](../../README.md) › [docs](../README.md) › core › feedback · [next: radar →](radar.md)

**Writes what went wrong in a session as small records on your machine, and `/gripe` notes a complaint. Nothing is sent anywhere.**

| Level | Default | Option | Command |
|---|---|---|---|
| **core** | on at core and above | `feedback`: `auto` · `on` · `off` | `/gripe` |

## What you see

| Surface | What it shows |
|---|---|
| Toast | `Noted.`, after `/gripe <words>` |
| Files | One JSON line per signal under `<config>/tare/feedback/`; nothing on screen when one is written |

Everything else the feature does is silent. A record is written when something goes wrong or is worth counting:

| Signature | When | From |
|---|---|---|
| `gripe` | You typed `/gripe <words>` | feedback |
| `compaction` | The context was compacted (`detail.auto`: true for the engine's own) | feedback |
| `permission:denied` | A tool call was denied (`detail.tool` names the tool) | feedback |
| `keeper:<result>` | Keep warm did not hold: `nothing-to-fork`, `missed`, `busy` or `error` | usage-meter |
| `cache:<miss>` | A rebuild that cost $0.50 or more: `resume`, `ttl` or `model-switch` | usage-meter |
| `toast:compact-refused` | A Compact the engine refused | usage-meter |
| `papercut:<rule>` | An edit rescue (`edit-rescue`), a refused shell call (`bash-length`, `bash-quotes`, `git-repo`, `powershell-51`) or a loop-breaker trip (`loop-breaker`) | papercut |

The file format is in [docs/feedback-format.md](../feedback-format.md); a digest that reads these files is not part of the plugin.

## What it saves

Nothing by itself: it only records. It makes a count of how often each slip happens, so a fix can be judged by whether the count falls.

## Turn it on

It comes with Tare; there is nothing separate to install. The core level includes it. Set the `feedback` option to `off` to stop every record, `/gripe` included.

## Commands

| Command | Does |
|---|---|
| `/gripe <words>` | Writes one `gripe` record with your words (first 200 characters) and says `Noted.`. The words stay in the local file. Without words it says what to type |

## Settings

None. The `feedback` option above is the switch, and every feature that writes a record honours it.

<details><summary><b>How it works</b></summary>

- One file per part and session: `<config>/tare/feedback/<YYYY-MM>/<part>-<session id>.jsonl`, for example `tare-papercut-<id>.jsonl`; the month (UTC) is the one the file was first written in, kept for the session. One process writes a file, so nothing locks.
- A record is appended when the event happens, so a session that dies still leaves what it saw. The writer cannot append, so it keeps each file's text in memory and writes it whole, one write at a time per file.
- Each line holds the format version, an id (`<session>:<process>.<n>`), the time, the part (`tare/papercut`), Tare's version, the session, the signature, the project (the origin remote's `owner/name`, else the repository folder's name, else `null`), and optionally a count, one short sentence and a flat `detail`.
- The writer enforces the privacy rules: the sentence is cut at 200 characters, and `detail` keeps only numbers, true/false and words of 40 characters or fewer with no slash, backslash or space. Anything else is dropped key by key. A command, a path or a file's content is never put in a record.
- A failure to write is logged to the debug log and never reaches the tool call, the hook or the command that caused it.

</details>

<details><summary><b>Limits</b></summary>

- `permission:denied` rides on Claude Code's own `PermissionDenied` hook, which a built-in guard skips on a Team or Enterprise seat; there it is not written. `compaction` rides on `session.compact`, skipped there too.
- `project` is written as it is, so a local file names the repository. A reader that files or shares anything must alias it first.
- Nothing is pruned: a file per part and session stays under the config folder.
- Desktop app: `/gripe` has not been checked there yet; see [`/tare check`](check-and-doctor.md).

</details>

---
<sub>← <a href="look.md">look</a> &nbsp;·&nbsp; <b>core</b>: <a href="usage-meter.md">usage-meter</a> · <a href="lean-gate.md">lean-gate</a> · <a href="tiering-guard.md">tiering-guard</a> · <a href="sessions.md">sessions</a> · <a href="look.md">look</a> · <b>feedback</b> &nbsp;·&nbsp; <a href="radar.md">radar</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
