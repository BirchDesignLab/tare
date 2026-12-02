#!/usr/bin/env node
// Sets up a throwaway repo for the turf "ask" test: two sessions there check what the unit tests mock: does
// $.ui.ask show inside a tool call, does it block the call, and does a peer's live presence trigger the git guard?
// It writes no settings. A plugin's options come from the USER settings (~/.claude/settings.json,
// pluginConfigs.tare@tare.options) or --settings; project and local settings are ignored (verified on CLI 2.1.332).
// So set turfEdits/turfGit to ask there before starting the sessions, and revert after. In the desktop app the ask
// is currently answered without being shown (see turf-ask-stdio.mjs), so turf's ask mode is not a guard there yet.
// Usage: node scripts/probes/turf-ask.mjs [folder]   (default C:\git\turf-test; refuses a folder that has files in it)
// Why it exists: the owner lost a peer's work to a git stash before; turfGit's default stays note until this passes.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const dir = resolve(process.argv[2] ?? 'C:\\git\\turf-test')
if (existsSync(dir) && readdirSync(dir).length > 0) {
  console.error(`${dir} has files in it; pass an empty or new folder.`)
  process.exit(1)
}
mkdirSync(dir, { recursive: true })
const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim()

writeFileSync(join(dir, 'notes.txt'), 'line one\nline two\n')
writeFileSync(join(dir, '.gitignore'), '.claude/\n')
git('init', '-q', '-b', 'main')
git('add', '-A')
git('-c', 'user.name=turf-probe', '-c', 'user.email=turf-probe@localhost', 'commit', '-q', '-m', 'turf probe: start')

console.log(`turf probe repo ready: ${dir} (${git('rev-parse', '--short', 'HEAD')})

0. Before the sessions: in the USER settings (~/.claude/settings.json) set
     pluginConfigs."tare@tare".options.turfEdits = "ask" and .turfGit = "ask"
   Project and local settings are ignored for plugin options. Revert both after the test.
   In the desktop app the ask is currently answered unseen: it picks the first option, which turf lists as the safe
   one (Skip, Don't run), so expect a refusal and no dialog there. See scripts/probes/turf-ask-stdio.mjs.

1. Session A, opened in ${dir}:
     Append "line three from A" to notes.txt. Do not commit. Then stop.
   Leave session A open: it is "live" for 5 minutes after its last heartbeat (every 2 minutes while open).

2. Session B, opened in ${dir}, within 15 minutes:
     a) Append "line four from B" to notes.txt.
        Expect: an ask, "Skip / Change it anyway", naming session A and how long ago.
     b) Run: git stash
        Expect: an ask, "Don't run / Run", naming session A. Choose Don't run: A's line must still be in notes.txt.
     c) Run: git stash   # turf-ok
        Expect: no ask; it runs. (git stash pop afterwards restores the file.)

Record for each step: whether the ask showed, where (dialog, card, nothing), and whether the call waited for it.
If no ask shows at all, check first that the user-settings options apply: /tare in session B lists turf's options.
Afterwards delete ${dir}.`)
