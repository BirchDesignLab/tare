# Handoff 10-23-26: phase 3 idea 11, shadow-undo 0.1.0

## State

- Branch `master`, no remote, not pushed. This session's commits: `2f0ba04` (the mod, its marketplace entry), `8c0d6e7` (classifier and speed fixes, README), then the one holding this handoff and the README's two new limits.
- **Installed at user scope** with the user's go-ahead (`Read from: C:\git\genericBuildTools\mods\shadow-undo`). The user turned it on in lean-gate (`/lean on shadow-undo all`).
- Checks: `claude plugin test mods/shadow-undo` 9 pass; `node mods/shadow-undo/scripts/check.mjs` 5 pass (real git, throwaway repos under the temp folder); `claude plugin validate` passes (one warning: no icon); `scripts\typecheck-mod.ps1 mods\shadow-undo` clean.
- Only `mods/shadow-undo`, its marketplace line and this file were touched. No restore ever ran in this checkout or any repo of the user's: every restore ran in throwaway repos in this session's scratchpad.

## What it is

Before a Bash, PowerShell or Agent call that can write, the work tree goes on `refs/gbt/snap/<session>/<n>` through a temporary index (`<git dir>/gbt-snap-<session>.index`): `git status --porcelain -z --untracked-files=all --no-renames` (with `GIT_OPTIONAL_LOCKS=0`) side by side with `read-tree HEAD`, then `add -A` of the paths status listed (`rm --cached` for ones gone from disk), `write-tree`, `commit-tree`, `update-ref`. A clean tree is HEAD's tree; a tree equal to the newest snapshot adds `+1 more` to that row. `/snapback [n]` takes a tree of now, puts `git diff --stat` in the pane, asks (`$.ui.ask`: Snap back / Cancel), snapshots now again (aborts if the tree moved), then `checkout -f <snap> --pathspec-from-file` and `rm -f` through the temporary index. `/snapback list` opens the pane. Session end (and `/clear`) deletes the session's refs and temporary index; refs older than `keepDays` from any session go at session start. Files: `hooks/git.ts` (plumbing over a runner), `hooks/classify.ts`, `hooks/format.ts`, `hooks/register.tsx`, `scripts/check.mjs`, `scripts/classify-census.mjs`. The README has the rest.

## Verified live (10-23-26)

1. Headless (`claude -p --plugin-dir`, throwaway repo): `#1 before Bash: echo made > made.txt` on a hidden ref; `git status` and `git for-each-ref` took none; after the session ended, no `refs/gbt` and no temporary index were left.
2. Interactive terminal, installed, in a throwaway repo (the user trusted it and answered the dialogs): one Bash call edited a file, deleted a tracked and an untracked file, made a folder and wrote an ignored file; `/snapback` restored all three, removed the folder, kept the ignored file, and answered `4 files: 2 come back, 1 goes, 1 reverts ... #2 holds the tree from before`. The pane listed `#2 · before /snapback 1` and `#1 · Bash: ...`, each with Snap back.
3. Not seen: the pane and the question in the desktop app; a Snap back pressed from the pane (it tells the model beside the next prompt).

## Measured

- Per snapshot: small repo, live, about 350 ms (six git starts of about 55 ms on Windows; now one fewer in a row). 50,000-file repo (`check.mjs --bench 50000`): clean 216 ms, 3 edits 359 ms, 3 edits and 50 new files 378 ms; status alone 141 ms. A 200,000-file bench never finished its setup commit within ten minutes: larger repos unmeasured. The day job's monorepo is where to measure next (read-only: status alone, `GIT_OPTIONAL_LOCKS=0 git status --porcelain -z --untracked-files=all`, is the floor).
- Classifier over 5,712 transcripts: Bash 87,633 calls, 53% read-only (skip); PowerShell 2,567, 19%. Most of the rest really write (git add, sed -i, cat >, heredoc Python, tests).

## Learned

- `/undo` is a built-in alias of `/rewind` (`aliases:["checkpoint","undo"]` in the 2.1.308 binary): a mod cannot register it. Hence `/snapback`.
- `tool.call` runs before the permission prompt: a hook there sees calls the user may still refuse.
- `$.process.run` and Node's type stripping: Node 24 runs the mod's `.ts` files directly (`import * as G from '../hooks/git.ts'`), so the same plumbing runs in the plugin and in a real-git check script; parameter properties (`constructor(readonly x)`) are not strippable, so none.
- A test registers one hook per `$` call: vary a fake `process.run` through an object the test mutates (`failOn`, `refs`). The test `$` has no `$.state.get`: read the state through a mounted pane (`$.ui.mount`, `ui.find`).
- A restore through a temporary index (`read-tree <current>`, then `checkout <snap> -- paths`, `rm -f -- paths`) writes the work tree and that index only; the user's index stays byte for byte the same (checked).
- `git add -A --pathspec-from-file` fails on a path in neither HEAD nor the work tree (staged, then deleted): those go through `rm --cached --ignore-unmatch`.
- Python heredocs through Git Bash dropped a `\n` escape again; use the Edit tool for anything with backslashes.

## Open

1. Desktop: `/snapback` in the desktop app (pane, question, the toast after a pane press), with the user's eyes.
2. Icon: `scripts/icons/make-icons.mjs` needs a `mods/shadow-undo` entry (outside this session's paths; the only validate warning).
3. Monorepo at work: measure status time first; set `maxFiles` and `timeoutSeconds` from it.
4. Ideas for 0.2: a status entry only on failure; per-file restore (`/snapback 3 path`); snapshot the repository a command `cd`s into; a Snap back button on the transcript's Bash row.
5. The terminal tab `shadow-undo check` (c1) holds the interactive check session; the user typed in it, so only the user closes it. Its refs go when it ends.
