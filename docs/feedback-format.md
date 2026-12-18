# Feedback format

**DRAFT v1. Under review by the centimanus side; nothing builds against it until the developer says go.**

Tare and Centimanus each write what went wrong (and what went right, where it is measured) as signal records. One digest, in tare, reads both, groups the records, proposes issues for the developer to approve, and checks whether a fix moved its count. This page is the only contract between the two tools: neither imports the other, and either one works without the other.

The loop: **capture** (each tool writes records) → **digest** (group, count, compare with the last digest) → **file** (the developer approves a proposed issue) → **verify** (the next digest shows whether the count dropped in the version that holds the fix).

## Where records live

| Writer | Folder |
|---|---|
| tare | `~/.claude/tare/feedback/` |
| Centimanus | `$CENTIMANUS_DATA/feedback/` |

Inside a folder: `YYYY-MM/<emitter>-<session or run id>.jsonl`, where `YYYY-MM` is the UTC month the file was opened and `<emitter>` is the `source` with `/` replaced by `-` (`tare-papercut-4f1c….jsonl`). Each file has one writer, so no file is ever appended by two processes and no lock is needed. A long session that crosses a month boundary keeps writing to the file it opened.

## The record

One JSON object per line, UTF-8, LF line ends.

| Field | Required | Type | Meaning |
|---|---|---|---|
| `v` | yes | `1` | Format version. A reader skips a line whose `v` it does not know. |
| `id` | yes | string | Unique per record, e.g. `<session>:<seq>`. The digest counts a repeated `id` once. |
| `at` | yes | string | ISO 8601 UTC, when it happened. |
| `source` | yes | string | The emitting part: `tare/papercut`, `tare/usage-meter`, `tare/gripe`, `centimanus/engine`, `centimanus/conductor`, … |
| `version` | yes | string | Version of the emitting tool (`1.7.24`). The verify step rests on it. |
| `session` / `run` | one of them | string | The Claude session id (tare) or the run id (Centimanus). |
| `signature` | yes | string | The grouping key: `<area>:<what>`, lowercase, `[a-z0-9:-]` only. No free text, no counts, no ids. Two records about the same problem carry the same signature. |
| `project` | yes | string \| null | Where it was seen: the origin remote's `owner/name`, else the repo root's folder name, else `null`. Written raw; see Privacy. |
| `tool` | no | `tare` \| `centimanus` \| `kit` \| null | Who should fix it. Absent: the digest takes it from `source`. `kit` is the SDD kit (`tare/sdd`). |
| `vendor` | no | `claude` \| `codex` \| null | The model vendor involved, where it matters. |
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
- **`project` is written raw** so local files stay useful for debugging. The digest aliases it when it files: a project on the allowlist keeps its name, and any other appears as `private-<n>`, with `n` assigned on first sight and kept in the config.
- **The allowlist and the alias map** live in `~/.claude/tare/feedback.json`, outside both repos:
  ```json
  { "public": ["BirchDesignLab/tare", "BirchDesignLab/centimanus"], "aliases": { "acme/site": "private-1" } }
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

**centimanus** (run signals, proposed by the Centimanus side):

| Signature | When |
|---|---|
| `gate:red` | A gate failed (`detail.gate`). |
| `task:retry` | A task was retried. |
| `vendor:refusal` | A seat refused. |
| `usage:wall` | A usage limit stopped a seat. |
| `context:peak` | A seat's context passed its line (`detail.pct`). |
| `review:fix-rounds` | Fix rounds on one task (`detail.rounds`). |
| `carry:<slug>` | A carried workaround, e.g. `carry:bare-test-glob`. A carry is a fix waiting to be made. |
| `lane:stop` | A lane stopped (`detail.why`). |
| `ruling:repeat` | The same ruling was made again. |

## The digest

`node scripts/feedback/digest.mjs [--since 30d] [--dirs <a>,<b>]`. By default it reads `~/.claude/tare/feedback` and, when `CENTIMANUS_DATA` is set, `$CENTIMANUS_DATA/feedback`. It also reads memory files of `type: feedback` under `~/.claude/projects/*/memory/` as `correction` records when no tool wrote one (local only).

1. **Group** by `(tool, signature)`. For each group: events (the sum of `count`), distinct sessions or runs, distinct projects, first and last seen, and versions seen. Rates are per active session (tare) or per run (Centimanus), so a busy week does not look like a regression.
2. **Compare** with the last digest's state (`digests/state.json`): new, rising, falling, gone.
3. **Propose** an issue for a group that has no open issue carrying its signature and that crosses a threshold: any `gripe` or `correction`, or ≥ 3 events across ≥ 2 sessions or runs. A proposal pre-fills the board fields: Kind `Bug`, Evidence `Seen by owner` for `gripe` and `correction` and `Lead in code` otherwise, Area from `source`, Surface where known. Priority is left to the developer.
4. **File** only what the developer approves, to the tool's board: `tare` and `kit` go to tare (project 11), and `centimanus` goes to centimanus (project 9). The issue body carries a line `feedback-signature: <signature>`, which is how the digest finds it again.
5. **Verify.** A fix PR adds `fixed-in: <version>` to its issue. Each later digest reports that signature's rate before and after that version. Records in a version at or after the fix put the issue on a "not fixed" list for the developer.

The digest writes its report to `~/.claude/tare/feedback/digests/YYYY-MM-DD.md` and never posts anything without approval. Tare may show the latest digest's headline in a radar line or a board post.

## Open questions for review

1. Per-file month: the UTC month a file opens, or local time? (Draft: UTC.)
2. Should Centimanus write one file per run, or per run and seat, to keep one writer per file?
3. Thresholds in step 3: fixed, or set in `feedback.json`?
4. Does `vendor` belong on tare's records at all (always `claude`), or only on Centimanus's?
