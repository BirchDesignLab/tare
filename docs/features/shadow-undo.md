<picture><source media="(prefers-color-scheme: dark)" srcset="assets/shadow-undo/banner-dark.svg"><img src="assets/shadow-undo/banner-light.svg" alt="shadow-undo, flow level"></picture>

[Tare](../../README.md) › [docs](../README.md) › flow › shadow-undo · [next: condense →](condense.md)

**Undo for what `/rewind` cannot reach: shell commands, formatters, code generators and subagents.**

| Level | Default | Option | Command |
|---|---|---|---|
| **flow** | on at flow and above | `shadowUndo`: `auto` · `on` · `off` | `/snapback` |

<img src="assets/shadow-undo/demo.svg" alt="/snapback shows the diff stat back to the snapshot taken before npm run gen, asks Snap back or Cancel, and restores three files after the answer." width="100%">

## What you see

| Surface | What it shows |
|---|---|
| `/snapback` question | What going back changes, then **Snap back** or **Cancel**: `3 files: 1 comes back, 1 goes, 1 reverts` |
| Snapshots pane | One row per snapshot, newest first: `#3 · 14:02 · Bash: npm run gen · 3 changed paths · 140 ms` |
| Answer | After a snap back, how to undo it: `#4 holds the tree from before; /snapback 4 returns to it.` |
| Toast | Once per session, a snapshot that failed: `no snapshot before that call (...); it ran anyway.` |

Before each shell or agent call that can write, the work tree goes on a hidden git ref. A snapshot that works is silent, so shadow-undo has no status segment.

## What it saves

Not measured yet. shadow-undo does not log snap backs; a count of restores that brought back work, per session, would measure it. What a snapshot costs is measured: see How it works.

## Turn it on

It comes with Tare; there is nothing separate to install. The flow level includes it: `/tare level flow`, or set the `shadowUndo` option to `on`. It needs git.

## Commands

| Command | Does |
|---|---|
| `/snapback` | Snap the work tree back to before the newest write-capable call, after showing the diff and asking |
| `/snapback <n>` | The same for snapshot `#n` |
| `/snapback list` | Open the Snapshots pane; each row has a **Snap back** button |
| `/snapback demo <id>` | Draw `pane` or `ask` with sample data, marked `(demo)`; nothing is snapshotted or restored |
| `/snapback demo off` | Clear the demo; `/snapback demo` alone lists the ids |

`/undo` is a built-in alias of `/rewind`, hence `/snapback`.

<details><summary><b>Settings</b></summary>

Under tare in `/config`; the rows show while shadow-undo is on.

| Option | Default | What it does |
|---|---|---|
| `shadowUndoReadOnlyAgents` | empty | Comma-separated agent types that skip the snapshot; empty means Explore, Plan, claude-code-guide |
| `shadowUndoMaxFiles` | `20000` | Past this many changed paths, the call runs without a snapshot |
| `shadowUndoMaxFileMB` | `5` | An untracked file bigger than this is left out of the snapshot; 0 is no cap |
| `shadowUndoTimeoutSeconds` | `20` | Each git step's time limit; past it the call runs without a snapshot |
| `shadowUndoKeepDays` | `3` | Snapshots a crashed session left go after this many days |

A snapshot that left a big untracked file out says so: in its commit message, on its pane row (`1 big untracked file left out`), and in the answer to a snap back, which names the file. A nested git repository (`1 nested repository left out`) and a submodule with changes inside (`1 submodule held as a commit only`) are told the same way. A snap back never touches a path that snapshot, or the tree just before the snap back, left out, even after the file shrank under the cap.

</details>

<details><summary><b>How it works</b></summary>

- **Which calls.** Bash and PowerShell commands, unless every piece of the line only reads (`git status`, `grep`, `ls`, `Get-ChildItem`, `git diff $(git merge-base a b)`, nothing redirected into a file). Anything it does not know counts as a write. Agent calls, unless the type only reads (`shadowUndoReadOnlyAgents`). Edit and Write are left to `/rewind`.
- **How.** `git status --porcelain -z --untracked-files=all` lists what changed against HEAD, with `.gitignore` respected. A temporary index (`GIT_INDEX_FILE` inside the git dir) starts from HEAD's tree and takes only those paths; `write-tree`, `commit-tree` and `update-ref` put it on `refs/gbt/snap/<session>/<n>`. Your index, HEAD, branch and stash are never written; status runs with `GIT_OPTIONAL_LOCKS=0`. A clean tree is HEAD's tree (two git calls), and a tree equal to the newest snapshot adds the call to that row (`+1 more`) instead of a new one.
- **Snap back.** First a fresh snapshot of now, so the snap back can itself be undone. Then, for each path that differs, `git checkout <snapshot> -- <paths>` and `git rm -f -- <paths>` through the temporary index. Ignored files, unchanged paths, paths either snapshot left out and your index are untouched. If the tree moved while you decided, nothing is restored. A snap back from the pane is told to the model beside your next prompt.
- **Pruned.** A session's refs and temporary index go at its end, `/clear` included; refs a crashed session left go after `shadowUndoKeepDays`. Past 100 snapshots in one session, the oldest ref goes. The commits become unreachable and leave with git's own gc.
- **Fails open.** A snapshot that fails or passes its time limit is logged, shown once in a toast, and the call runs.

**Measured cost.** Time per snapshot, median of 5, with `node tare/tests/shadow-undo/check.mjs --bench 50000` on Windows 11 and git 2.53. In a 50,000-file repository: clean tree 216 ms, 3 edited files 359 ms, 3 edited and 50 new files 378 ms; `git status` alone took 141 ms. In a small repository, live in a session: about 350 ms. The cost follows what `git status` costs, not the size of the change.

**Which calls snapshot.** Over 5,712 past transcripts (`node tare/scripts/shadow-undo/classify-census.mjs`): of 87,633 Bash calls, 53% were read-only and skip; of 2,567 PowerShell calls, 19%. Most of the rest really write (`git add`, `sed -i`, `cat >`, heredoc Python, test runs).

**Checks.**

```
claude plugin test tare
node tare/tests/shadow-undo/check.mjs
```

`check.mjs` runs the git side against real throwaway repositories in the temp folder, never the current checkout: what a snapshot holds, that the index stays byte for byte the same, a restore and its undo, the untracked size cap, pruning. `--bench <files>` adds the timing. `claude plugin test` has no real git beneath the plugin, so its tests check the git calls a restore makes (order, temporary index, pathspecs) with a recorded runner.

</details>

<details><summary><b>Limits</b></summary>

- Only the session's own repository (the folder it started in). A command that `cd`s into another repository writes there without a snapshot.
- The classifier reads command text: a read-only-looking command that writes through a script (`awk` with `system()`, a PowerShell method call) can slip through. In doubt it snapshots.
- Untracked files are hashed on every snapshot that sees them, so a large untracked, unignored folder (a `node_modules` missing from `.gitignore`) costs time on every write-capable call; `shadowUndoMaxFiles` caps it. An untracked file over `shadowUndoMaxFileMB` is not hashed at all, so it cannot be restored: a snap back to that snapshot leaves it as it is, whatever its size by then.
- A nested git repository (a folder with its own `.git` inside the work tree, not a submodule) is left out of every snapshot: a snap back neither brings it back nor touches it.
- A submodule is held only as its commit: files changed or added inside it are not in the snapshot, and a snap back leaves a submodule that had such changes as it is.
- Repositories much larger than 50,000 files are unmeasured.
- On Windows, files another program holds open are left as HEAD has them in that snapshot.
- Restored files come back as git checks them out: line endings follow `core.autocrlf` and `.gitattributes`. The content is the same and `git diff` is empty.
- The snapshot is taken when the call is made, before its permission prompt: a call you refuse still leaves one.
- Snap back asks through the question dialog. Under `claude -p` there is nobody to ask, so nothing is restored.
- Desktop app: the pane and the question have not been checked there yet. `/snapback demo pane` and `/snapback demo ask` draw them with sample data for that check, or use [`/tare check`](check-and-doctor.md).

</details>

---
<sub>← <a href="checks.md">checks</a> &nbsp;·&nbsp; <b>flow</b>: <a href="radar.md">radar</a> · <a href="turf.md">turf</a> · <a href="fanout.md">fanout</a> · <a href="papercut.md">papercut</a> · <a href="checks.md">checks</a> · <b>shadow-undo</b> · <a href="condense.md">condense</a> · <a href="handoff.md">handoff</a> &nbsp;·&nbsp; <a href="condense.md">condense</a> →<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>
