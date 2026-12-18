# Feedback format

**DRAFT v1, reviewed by the Centimanus side on 2026-12-18. Nothing builds against it until the developer says go.**

Tare and Centimanus each write what went wrong (and what went right, where it is measured) as signal records. One digest, in tare, reads both, groups the records, proposes issues for the developer to approve, and checks whether a fix moved its count. This page is the only contract between the two tools: neither imports the other, and either one works without the other.

The loop: **capture** (each tool writes records) → **digest** (group, count, compare with the last digest) → **file** (the developer approves a proposed issue) → **verify** (the next digest shows whether the count dropped after the fix).

## Where records live

| Writer | Folder |
|---|---|
| tare | `~/.claude/tare/feedback/` |
| Centimanus | `$CENTIMANUS_DATA/feedback/`, or `data/feedback/` in its main checkout when the variable is unset |

Inside a folder: `YYYY-MM/<emitter>-<session or run id>.jsonl`, where `YYYY-MM` is the UTC month the file was opened and `<emitter>` is the `source` with `/` replaced by `-` (`tare-papercut-4f1c….jsonl`, `centimanus-engine-<run id>.jsonl`). Session and run ids contain no `/`. Each file has one writer, so no file is ever appended by two processes and no lock is needed. A long session that crosses a month boundary keeps writing to the file it opened.

Writers append as events happen, not only at the end, so a session or run that dies still leaves its records. Centimanus writes one file per run: the engine process is the only writer (seats never write), and `continue` starts a new run id and so a new file. When `clear` finds a dead run, it writes `run:died` into that run's file, and only once the run's process is gone.

## The record

One JSON object per line, UTF-8, LF line ends.

| Field | Required | Type | Meaning |
|---|---|---|---|
| `v` | yes | `1` | Format version. A reader skips a line whose `v` it does not know. |
| `id` | yes | string | Unique per record, e.g. `<session>:<seq>`. The digest counts a repeated `id` once. |
| `at` | yes | string | ISO 8601 UTC, when it happened. |
| `source` | yes | string | The emitting part: `tare/papercut`, `tare/usage-meter`, `tare/gripe`, `centimanus/engine`, `centimanus/conductor`, … |
| `version` | yes | string | The emitting tool's build: its release version (`1.7.24`), or for a tool that does not release versions, its package version plus the short commit (`0.1.0+29f0c5c`). |
| `session` / `run` | one of them | string | The Claude session id (tare) or the run id (Centimanus). |
| `signature` | yes | string | The grouping key: `<area>:<what>`, lowercase, `[a-z0-9:-]` only. No free text, no counts, no ids. Two records about the same problem carry the same signature. |
| `project` | yes | string \| null | Where it was seen: the origin remote's `owner/name`, else the repo root's folder name, else `null`. Written raw; see Privacy. |
| `tool` | no | `tare` \| `centimanus` \| `kit` \| null | Who should fix it. Absent: the digest takes it from `source`. `kit` is the SDD kit (`tare/sdd`). |
| `vendor` | no | `claude` \| `codex` \| null | The model vendor involved, where it matters. Optional for both tools. |
| `count` | no | integer ≥ 1 | The record stands for this many events (a session-end summary instead of one line per event). Default 1. |
| `text` | no | string ≤ 200 | One public-safe sentence. |
| `detail` | no | object | Flat, short, structured facts: numbers, enums, short codes. No free text. |
| `ref` | no | string | Local evidence pointer (a transcript path, a run id plus journal line, a ruling id). Never leaves the machine. |

A reader ignores fields it does not know, skips a line that does not parse or lacks a required field (and counts the skips), and treats a missing folder as nothing known. None of these is an error.

Example:

```json
{"v":1,"id":"7c2e…:14","at":"2026-12-18T12:51:58Z","source":"tare/usage-meter","version":"1.7.24","session":"7c2e…","signature":"keeper:nothing-to-fork","project":"BirchDesignLab/mardiGras","tool":"tare","vendor":"claude","text":"Keep warm could not ping: no snapshot to fork after a resume.","detail":{"ttlMin":60,"idleMin":58}}
```

## Privacy

Both repos are public, and the tools run on paid client projects. So:

- **`text` and `detail` never hold** prompt text, file contents, file paths, branch names, repo names, people's names, or secrets. `project` is the only field that names a repo.
- **An enum in `detail` comes from the emitter's own fixed list**, never from command text or output: `detail.gate` is `test`, never the command the gate ran.
- **`project` is written raw** so local files stay useful for debugging. The digest aliases it when it files: a project on the allowlist keeps its name, and any other appears as `private-<n>`, with `n` assigned on first sight and kept in the config.
- **The allowlist, the alias map and the digest's settings** live in `~/.claude/tare/feedback.json`, outside both repos:
  ```json
  {
    "public": ["BirchDesignLab/tare", "BirchDesignLab/centimanus"],
    "aliases": { "acme/site": "private-1" },
    "dirs": ["C:/git/onetool/data/feedback"],
    "thresholds": { "events": 3, "sessions": 2 }
  }
  ```
- **`ref` never goes into an issue.** An issue cites the signature, counts, versions and tool.
- **The digest never files `text` verbatim.** It shows each group's texts in the local digest; the issue body is drafted from the signature and counts, and the developer edits it before approving.

## Signatures

The starting set. Either side adds its own under its own area prefixes; the digest needs no list.

**tare** (session signals):

| Signature | When |
|---|---|
| `gripe` | The developer flags something from the band or `/gripe`. `text` stays local (see Privacy). |
| `correction` | A memory of `type: feedback` was saved: the developer corrected how the agent works. |
| `permission:denied` | A tool call was denied. `detail.tool` names the tool. |
| `compaction` | The context was compacted (`detail.auto`: true or false). |
| `handoff:<step>` | A handoff step failed or was abandoned. |
| `papercut:<rule>` | An edit rescue, shell slip or repeat-error loop (`count` per session). |
| `keeper:<result>` | Keep warm: `nothing-to-fork`, `missed`, `busy`, `error`. |
| `cache:<miss>` | A cache miss that cost money: `resume`, `ttl`, `model-switch`. |
| `toast:<id>` | A failure toast was shown (`Compact refused`, `Couldn't keep warm`, …). |

**centimanus** (run signals). Each is derived mechanically from the run journal or the seat results, with no text matching:

| Signature | When |
|---|---|
| `gate:red` | A gate failed. `detail.gate`: `typecheck` \| `test` \| `build` \| `rules` \| `review`. |
| `task:retry` | A task was retried (`detail.attempt`). |
| `seat:failed` | A paid call failed. `detail.code`: `exit` \| `timeout` \| `unread` \| `refused-start`. |
| `seat:refused-tool` | Tool uses a seat was refused (`count`). Claude only: Codex does not report them. |
| `usage:wall` | A usage limit stopped a seat (`vendor` set). |
| `room:held` | A launch or call waited on, or was refused by, the window check (`detail.minutes`). |
| `context:peak` | A seat's context reached the runtime's warning line (`detail.pct`). |
| `review:fix-rounds` | A task took more than one fix round (`detail.rounds`). |
| `run:stopped` | The run stopped for the developer. `detail.why`: one of the engine's stop kinds. |
| `run:died` | A run was found dead and cleared. |
| `carry:<slug>` | A carried workaround, only where the kit gives the carry a stable slug. Free-text carries are left out. |

## The digest

`node scripts/feedback/digest.mjs [--since 30d] [--dirs <a>,<b>]`. By default it reads `~/.claude/tare/feedback` plus each folder in `feedback.json`'s `dirs`; `--dirs` replaces both. It also reads memory files of `type: feedback` under `~/.claude/projects/*/memory/` as `correction` records when no tool wrote one (local only).

1. **Group** by `(tool, signature)`. For each group: events (the sum of `count`), distinct sessions or runs, distinct projects, first and last seen, and versions seen. Rates are per active session (tare) or per run (Centimanus), so a busy week does not look like a regression.
2. **Compare** with the last digest's state (`digests/state.json`): new, rising, falling, gone.
3. **Propose** an issue for a group that has no open issue carrying its signature and that crosses a threshold: any `gripe` or `correction`, or ≥ 3 events across ≥ 2 sessions or runs (defaults in the digest's code; `feedback.json`'s `thresholds` overrides them). A proposal pre-fills the board fields: Kind `Bug`, Evidence `Seen by owner` for `gripe` and `correction` and `Lead in code` otherwise, Area from `source`, Surface where known. Priority is left to the developer.
4. **File** only what the developer approves, to the tool's board: `tare` and `kit` go to tare (project 11), and `centimanus` goes to centimanus (project 9). The issue body carries a line `feedback-signature: <signature>`, which is how the digest finds it again.
5. **Verify.** A fix adds one line to its issue: `fixed-in: <version>` for a tool that releases versions (tare), or `fixed-at: <ISO time the fix PR merged>` for one that does not (Centimanus ships by merging to main). Each later digest reports that signature's rate before and after that point, by version or by `at`. Records after the fix put the issue on a "not fixed" list for the developer.

The digest writes its report to `~/.claude/tare/feedback/digests/YYYY-MM-DD.md` and never posts anything without approval. Tare may show the latest digest's headline in a radar line or a board post.

## Decided in review

- Month folders use UTC.
- One file per run for Centimanus; one per session and emitter for tare.
- Thresholds default in the digest's code; `feedback.json` overrides them.
- `vendor` is optional for both tools (tare may see Codex sessions later).
