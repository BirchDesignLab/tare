# shadow-undo

**Undo for what `/rewind` cannot reach.** Before each shell or agent call that can write, the work tree goes on a hidden git ref; `/snapback` shows what going back changes and restores only after you say so. Shell edits, formatters, code generators and subagents included.

## What you see

| Where | What |
|---|---|
| **`/snapback`** | Snaps the work tree back to before the newest write-capable call: the pane shows `git diff --stat` from now to then, a question asks **Snap back** or **Cancel**, and the answer says what changed (`2 files: 1 goes, 1 reverts`) and which snapshot holds the tree from before, so a snap back can itself be undone. |
| **`/snapback <n>`** | The same for snapshot `#n`. |
| **`/snapback list`** | Opens the pane: one row per snapshot, newest first, `#3 · 14:02 · Bash: npm run gen (+1 more) · 3 changed paths · 140 ms`, each with a **Snap back** button. `+1 more` is a later call that found the same tree. |
| **`/snapback demo <id>`** | Draws a surface with sample data, labelled `(demo)`, to check how it looks: `pane` (the list with three sample rows; each **Snap back** only toasts `demo: would snap back to #n`), `ask` (the real **Snap back** / **Cancel** question with a sample `git diff --stat`; the answer is toasted). Nothing is snapshotted or restored. `demo off` clears it; `demo` alone lists the ids. |
| **Toast** | Once per install, what the mod does; once per session, a snapshot that failed (the call ran anyway). |

No status entry: the footer is crowded, and a snapshot is silent when it works.

## What it does

- **Which calls**: Bash and PowerShell commands unless every piece of the line only reads (`git status`, `grep`, `ls`, `Get-ChildItem`, `git diff $(git merge-base a b)`, nothing redirected into a file); anything it does not know counts as a write. Agent calls unless the type only reads (Explore, Plan, claude-code-guide). Edit and Write are `/rewind`'s.
- **How**: `git status --porcelain -z --untracked-files=all` lists what changed against HEAD (`.gitignore` respected). A temporary index (`GIT_INDEX_FILE` in the git dir) starts from HEAD's tree, takes only those paths (`git add -A`, `git rm --cached` for ones gone from disk), and `write-tree` / `commit-tree` / `update-ref` put it on `refs/gbt/snap/<session>/<n>`. The user's index, HEAD, branch and stash are never written; status runs with `GIT_OPTIONAL_LOCKS=0`, git runs with repo hooks off. A clean tree is HEAD's tree (two git calls), and a tree equal to the newest snapshot adds no new one.
- **Snap back**: a fresh snapshot of now (the undo of the undo), then for each path that differs: `git checkout <snapshot> -- <paths>` and `git rm -f -- <paths>` through the temporary index. Ignored files, unchanged paths and the git index are untouched. If the tree moved while you decided, nothing is restored.
- **Pruned**: a session's refs and temporary index go at its end (a `/clear` too); refs a crashed session left go after `keepDays`. The commits become unreachable and leave with git's own gc.
- **Fails open**: a snapshot that fails or runs past its time limit is logged and the call runs.

## Measured

- Time per snapshot, median of 5 (`scripts/check.mjs --bench 50000`, Windows 11, git 2.53): in a 50,000-file repository, a clean tree 216 ms, 3 edited files 359 ms, 3 edited and 50 new files 378 ms (git status alone 141 ms). In a small repository, live in a session: about 350 ms, six git starts of about 55 ms each (status and read-tree now run side by side). The cost grows with what `git status` costs, not with the size of the change; a 200,000-file bench did not finish its setup commit within ten minutes on this machine, so larger repositories are unmeasured.
- Which shell calls snapshot, over 5,712 past transcripts on this machine (`scripts/classify-census.mjs`): Bash 87,633 calls, 53% read-only (skip); PowerShell 2,567 calls, 19% read-only. Most of the rest really write (`git add`, `sed -i`, `cat >`, heredoc Python, test runs).

## Settings

In `/plugin`, shadow-undo's configuration, or under `pluginConfigs["shadow-undo"]` in settings:

| Key | Default | Meaning |
|---|---|---|
| `readOnlyAgents` | empty | Comma-separated agent types that skip the snapshot. Empty: Explore, Plan, claude-code-guide |
| `maxFiles` | `20000` | Past this many changed paths, the call runs without a snapshot |
| `timeoutSeconds` | `20` | Each git step's time limit |
| `keepDays` | `3` | Other sessions' leftover refs go after this many days |

## Install

From a shell, with genericBuildTools (or a copy of it) as a folder marketplace:

```
claude plugin marketplace add C:\git\genericBuildTools
claude plugin install shadow-undo@generic-build-tools --scope user
```

lean-gate keeps new mods off until turned on: `/lean on shadow-undo all`.

## Checks

```
claude plugin test mods/shadow-undo
node mods/shadow-undo/scripts/check.mjs
```

`check.mjs` runs the git side against real throwaway repositories in the temp folder (never the current checkout): what a snapshot holds, that the index stays byte for byte the same, a restore and its undo, pruning. `--bench <files>` adds the timing.

## Limits

- Only the session's own repository (the folder it started in). A command that `cd`s into another repository writes there unsnapshotted.
- `/undo` is a built-in alias of `/rewind`, hence `/snapback`.
- The classifier reads the command text: a read-only-looking command that writes through a script (`awk` with `system()`, a PowerShell method call) can slip through. In doubt it snapshots.
- Untracked files are hashed on every snapshot that sees them: a large untracked, unignored folder (a `node_modules` missing from `.gitignore`) costs time on every write-capable call; `maxFiles` caps it.
- Files another program holds open (Windows) are left as HEAD has them in that snapshot.
- Restored files come back as git checks them out: line endings follow `core.autocrlf` and `.gitattributes`. A file whose endings differ from git's checkout form (LF written into a `core.autocrlf=true` checkout) comes back in that form; its content is the same and `git diff` is empty.
- The snapshot is taken when the call is made, before its permission prompt: a call you refuse still leaves one (the next write-capable call with the same tree adds no new one).
- Snap back asks through the question dialog: under `claude -p` there is nobody to ask, so nothing is restored.
