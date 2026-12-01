#!/usr/bin/env node
// Sets up a throwaway repo for the turf "ask" test in the desktop app: turfEdits and turfGit set to ask
// in that repo's own project settings, so no other repo changes. Two sessions there then check
// what the unit tests mock: does $.ui.ask show inside a tool call, does it block the call, and
// does a peer's live presence trigger the git guard?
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
mkdirSync(join(dir, '.claude'), { recursive: true })
const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim()

writeFileSync(join(dir, 'notes.txt'), 'line one\nline two\n')
writeFileSync(join(dir, '.gitignore'), '.claude/\n')
writeFileSync(
  join(dir, '.claude', 'settings.json'),
  JSON.stringify({ pluginConfigs: { 'tare@tare': { options: { turfEdits: 'ask', turfGit: 'ask' } } } }, null, 2) + '\n',
)
git('init', '-q', '-b', 'main')
git('add', '-A')
git('-c', 'user.name=turf-probe', '-c', 'user.email=turf-probe@localhost', 'commit', '-q', '-m', 'turf probe: start')

console.log(`turf probe repo ready: ${dir} (${git('rev-parse', '--short', 'HEAD')})

1. Session A, opened in ${dir}:
     Append "line three from A" to notes.txt. Do not commit. Then stop.
   Leave session A open: it is "live" for 5 minutes after its last heartbeat (every 2 minutes while open).

2. Session B, opened in ${dir}, within 15 minutes:
     a) Append "line four from B" to notes.txt.
        Expect: an ask, "Change it anyway / Skip", naming session A and how long ago.
     b) Run: git stash
        Expect: an ask, "Run / Don't run", naming session A. Choose Don't run: A's line must still be in notes.txt.
     c) Run: git stash   # turf-ok
        Expect: no ask; it runs. (git stash pop afterwards restores the file.)

Record for each step: whether the ask showed, where (dialog, card, nothing), and whether the call waited for it.
If no ask shows at all, check first that project pluginConfigs apply: /tare in session B lists turf's options.
Afterwards delete ${dir}.`)
