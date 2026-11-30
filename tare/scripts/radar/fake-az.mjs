// A stand-in for az (with the azure-devops extension), for a live wake-up check on an Azure DevOps repo without
// pushing anything: radar runs it when RADAR_AZ points here. Modelled on fake-gh.mjs.
// Why: a real wake-up needs a pipeline to finish on a pushed branch; this answers radar's az calls from a state file
// you edit while a session idles (flip a policy's "status" from "running" to "rejected" and radar should start a turn).
// Usage: $env:RADAR_AZ = "node <repo>\tare\scripts\radar\fake-az.mjs"
//        $env:FAKE_AZ_STATE = "<path to state json>"   (default: <tmp>\radar-fake-az.json)
//        and the tare option radarProvider = azure (or a dev.azure.com remote with provider auto).
// State (every key optional; shapes as az prints them, see tare/hooks/features/radar/azure.ts and its tests):
//   { "extension": "1.0.1" | null,            null: "extension missing"
//     "signedIn": true,                        false: answers like az when no credentials are set up
//     "user": { "id": "<guid>", "name": "Dana Rivera" },
//     "pr": <GitPullRequest> | null,           what `az repos pr list` lists (one PR) and `az repos pr show` shows
//     "policies": [<PolicyEvaluationRecord>],  `az repos pr policy list`
//     "threads": [<GitPullRequestCommentThread>],  `az devops invoke ... pullRequestThreads` (wrapped in {count, value})
//     "runs": [<Build>] }                      `az pipelines runs list`
// It never reads or prints a token.
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A BOM is stripped: Windows PowerShell 5.1's Set-Content -Encoding utf8 writes one.
const state = JSON.parse(readFileSync(process.env.FAKE_AZ_STATE ?? join(tmpdir(), 'radar-fake-az.json'), 'utf8').replace(/^﻿/, ''))
const args = process.argv.slice(2)
const words = args.filter(a => !a.startsWith('-')).slice(0, 4).join(' ')
const flag = name => {
  const i = args.indexOf(name)
  return i < 0 ? undefined : args[i + 1]
}
const print = v => console.log(JSON.stringify(v, null, 2))
const fail = text => {
  console.error(text)
  process.exit(1)
}
const signedIn = () => {
  if (state.signedIn === false) {
    fail(
      'ERROR: Before you can run Azure DevOps commands, you need to run the login command(az login if using AAD/MSA identity else az devops login if using PAT token) to setup credentials.',
    )
  }
}

if (words.startsWith('extension show')) {
  if (state.extension === null) fail("ERROR: The extension azure-devops is not installed.")
  console.log(state.extension ?? '1.0.1')
} else if (words.startsWith('devops project show')) {
  signedIn()
  print({ id: '00000000-0000-0000-0000-000000000001', name: flag('--project') ?? 'Fabrikam', state: 'wellFormed' })
} else if (words.startsWith('devops invoke')) {
  signedIn()
  const resource = flag('--resource')
  if (resource === 'connectionData') {
    const u = state.user ?? { id: '00000000-0000-0000-0000-0000000000aa', name: 'Dana Rivera' }
    print({ authenticatedUser: { id: u.id, providerDisplayName: u.name, properties: {} } })
  } else if (resource === 'pullRequestThreads') {
    const threads = state.threads ?? []
    print({ count: threads.length, value: threads })
  } else fail(`fake az: invoke ${resource} not faked`)
} else if (words.startsWith('repos pr list')) {
  signedIn()
  print(state.pr && state.pr.status === 'active' ? [state.pr] : [])
} else if (words.startsWith('repos pr show')) {
  signedIn()
  if (!state.pr) fail('ERROR: TF401180: The requested pull request was not found.')
  print(state.pr)
} else if (words.startsWith('repos pr policy')) {
  signedIn()
  print(state.policies ?? [])
} else if (words.startsWith('pipelines runs list')) {
  signedIn()
  print(state.runs ?? [])
} else {
  fail(`fake az: ${args.join(' ')} not faked`)
}
