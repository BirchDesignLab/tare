// A stand-in for gh, for a live wake-up check without pushing anything: radar runs it when RADAR_GH points here.
// Why: a real wake-up needs CI to finish on a pushed branch; this answers radar's three gh calls from a state file
// you edit while a session idles (flip a check from IN_PROGRESS to COMPLETED and radar should start a turn).
// Usage: $env:RADAR_GH = "node <repo>\tare\scripts\radar\fake-gh.mjs"   (tare/scripts/radar/live-wake.ps1 sets it for you)
//        $env:FAKE_GH_STATE = "<path to state json>"   (default: <tmp>\radar-fake-gh.json)
// State: { "login": "me", "pr": <the shape radar's --jq prints, see tare/hooks/features/radar/watch.ts PR_JQ> | null, "runs": [] }
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const state = JSON.parse(readFileSync(process.env.FAKE_GH_STATE ?? join(tmpdir(), 'radar-fake-gh.json'), 'utf8'))
const [noun, verb] = process.argv.slice(2)
if (noun === 'api') {
  console.log(state.login ?? 'me')
} else if (noun === 'pr' && verb === 'view') {
  if (state.pr === null || state.pr === undefined) {
    console.error('no pull requests found for branch "fake"')
    process.exit(1)
  }
  console.log(JSON.stringify(state.pr))
} else if (noun === 'run' && verb === 'list') {
  console.log(JSON.stringify(state.runs ?? []))
} else {
  console.error(`fake gh: ${process.argv.slice(2).join(' ')} not faked`)
  process.exit(1)
}
