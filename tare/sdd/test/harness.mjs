// harness.mjs: mock harness for the sdd-kit workflows (sdd-task, sdd-wave, branch-review),
// install.mjs, sdd-args.mjs, append-ledger.mjs and fleet-lint.mjs. It runs no agents; it writes only
// to a temp folder it removes.
//
// Usage (PowerShell or Git Bash): node tare/sdd/test/harness.mjs [--only <text>] [--workflows-dir <dir>]
// --workflows-dir runs the workflow scenarios against copies (test/mutants.mjs uses it); the
// installer scenarios always read the kit's own workflows.
//
// Each workflow body is wrapped in an async function, imported from a data: URL (which also proves
// it parses), and run against stubbed agent(), parallel(), phase(), log() and workflow(). The agent
// stub checks every call with fleet-lint's lintCall (a model from haiku, sonnet, opus; effort set
// unless Haiku, never xhigh or max by default; the no-remote rule) and also: the kit's exact no-remote
// sentence; no "undefined" or "[object Object]" in a prompt; the
// read-only rule in every reviewer; every schema well formed and every mock return valid against
// it. A fixture plays git (the head moves when an implementer or fixer "commits") and answers every
// verify-head agent. A Map plays the runtime's cache so a resumed run can be shown to replay.
// Exit code 0 when every scenario passes, 1 otherwise.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { appendText, findLedgerLines, freshLines } from '../scripts/append-ledger.mjs'
import { DISPATCH_FILE, install, userInstall } from '../scripts/install.mjs'
import { PRESETS, PROFILE_MARKER, checkProfile, kitVersion, loadProfile, repoProfile, stamp } from '../scripts/lib/profile.mjs'
import { costOf, runAgents } from '../scripts/run-cost.mjs'
import { briefTitle, build, extractBrief, runsKey } from '../scripts/sdd-args.mjs'
import { lintCall, lintRun, lintText, wrapScript } from './fleet-lint.mjs'

const NL = '\n'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const KIT = path.resolve(HERE, '..')
const argOf = (f) => (process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : null)
const ONLY = argOf('--only')
const WF_DIR = path.resolve(argOf('--workflows-dir') || path.join(KIT, 'workflows'))
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-kit-harness-'))
const TS = loadProfile(path.join(KIT, 'profiles', 'ts-pnpm.json'))
const DOTNET = loadProfile(path.join(KIT, 'profiles', 'dotnet.json'))
// A real (empty) git repo: install's default target needs one.
const gitRepo = (dir) => {
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  return dir
}

// ---------- loading ----------
// Each workflow module's name and the profile and kit stamped into it (null when unstamped).
const LOADED_AS = new WeakMap()
const stampedLine = (src, name, mark) => {
  const m = new RegExp(`^const ${name} = (.*) // sdd-kit:${mark}$`, 'm').exec(src)
  return m ? JSON.parse(m[1]) : null
}
async function loadText(src) {
  assert.ok(!src.includes('\r'), 'workflow text holds a CR (Workflow({ scriptPath }) refuses CRLF)')
  const m = await import(`data:text/javascript;base64,${Buffer.from(wrapScript(src)).toString('base64')}`)
  const name = (/\bname: '(sdd-task|sdd-wave|branch-review)'/.exec(src) || [])[1]
  if (name) LOADED_AS.set(m, { name, profile: stampedLine(src, 'STAMPED_PROFILE', 'profile'), kit: stampedLine(src, 'KIT', 'kit') })
  return m
}
const wfText = (f) => fs.readFileSync(path.join(WF_DIR, f), 'utf8')
const task = await loadText(wfText('sdd-task.js'))
// Loaded on first use, so a broken file fails its own scenarios, not the whole harness.
const loaded = new Map()
const mod = async (f) => {
  if (!loaded.has(f)) loaded.set(f, await loadText(wfText(f)))
  return loaded.get(f)
}
// A workflow from WF_DIR stamped as install.mjs would, with KIT.dir set to kitDir.
const stampedMod = (f, profile, kitDir) => loadText(stamp(wfText(f), profile, { version: 'test', profile: profile.name || 'default', dir: kitDir }))

// ---------- schema checks ----------
function checkSchema(s, p = '$') {
  if (s.type === 'object') {
    for (const r of s.required || []) assert.ok(r in (s.properties || {}), `schema ${p}: required "${r}" not in properties`)
    for (const [k, v] of Object.entries(s.properties || {})) checkSchema(v, `${p}.${k}`)
  } else if (s.type === 'array') checkSchema(s.items, `${p}[]`)
}
function validate(s, v, p = '$') {
  if (s.type === 'object') {
    assert.ok(v && typeof v === 'object' && !Array.isArray(v), `${p} not an object`)
    for (const r of s.required || []) assert.ok(r in v, `${p}.${r} missing`)
    for (const [k, sub] of Object.entries(s.properties || {})) if (k in v) validate(sub, v[k], `${p}.${k}`)
  } else if (s.type === 'array') {
    assert.ok(Array.isArray(v), `${p} not an array`)
    v.forEach((x, i) => validate(s.items, x, `${p}[${i}]`))
  } else if (s.type === 'string') {
    assert.equal(typeof v, 'string', `${p} not a string`)
    if (s.enum) assert.ok(s.enum.includes(v), `${p} "${v}" not in enum`)
  } else if (s.type === 'boolean') assert.equal(typeof v, 'boolean', `${p} not a boolean`)
  else if (s.type === 'integer') assert.ok(Number.isInteger(v), `${p} not an integer`)
}

// ---------- git fixture and default responses ----------
const sha = (n) => crypto.createHash('sha1').update(`c${n}`).digest('hex')
const BASE = sha(0)
class Git {
  constructor() {
    this.n = 0
    this.head = BASE
    this.log = [] // every commit, oldest first: { sha, parent, subject }
  }
  commit(subject) {
    const parent = this.head
    this.head = sha(++this.n)
    const c = { sha: this.head, subject: subject || `commit ${this.n}` }
    this.log.push({ ...c, parent })
    return c
  }
  // git log --reverse --topo-order --format=%H@%P@%s <base>..HEAD, as the verify-head agent copies it.
  // A head set by hand (not through commit) shows as one commit on the base.
  range(base) {
    let i = this.log.findIndex((c) => c.sha === this.head)
    if (i < 0) return this.head === base ? '' : `${this.head}@${base}@(set by hand)\n`
    const from = this.log.findIndex((c) => c.parent === base)
    return this.log.slice(Math.max(from, 0), i + 1).map((c) => `${c.sha}@${c.parent}@${c.subject}\n`).join('')
  }
}
const itemIds = (prompt) => [...prompt.matchAll(/^- \[([^\]]+)\]/gm)].map((m) => m[1])
// over: { [label or label prefix]: (prompt, git, opts) => result | null }; exact label wins.
function responder(git, over = {}) {
  return (label, prompt, opts) => {
    const key = label in over ? label : Object.keys(over).find((k) => k.endsWith('*') && label.startsWith(k.slice(0, -1)))
    if (key) return over[key](prompt, git, opts)
    if (/^verify-head/.test(label)) return { revParse: `${git.head}\n`, catFile: `EXISTS ${git.head}\n`, range: git.range(prompt.match(/log --reverse --topo-order --format=%H@%P@%s (\S+)\.\.HEAD/)?.[1] || BASE) }
    // branch-review roles
    if (/^reviewer/.test(label)) return { verdict: 'approve', reviewedSha: git.head, preconditionFailed: '', findings: [], answers: [], declined: [], artifactWritten: false }
    if (label === 're-reviewer') return { verdict: 'approve', reviewedSha: git.head, verdicts: itemIds(prompt).map((id) => ({ id, verdict: 'ADDRESSED', evidence: 'a.ts:1' })), acceptedStands: [], newFindings: [], artifactWritten: false }
    if (/^(implementer|fixer)/.test(label)) {
      const c = git.commit()
      return { status: 'DONE', commits: [c], head: git.head, testSummary: '3/3 passing', concerns: [], questions: [], declined: [] }
    }
    if (label === 'review') return { verdict: 'pass', findings: [], cannotVerify: [] }
    if (/^gate/.test(label)) return Object.assign({ ok: true, head: git.head, problems: [] }, opts.schema.properties.guardHits ? { guardHits: [] } : {})
    if (/^progress/.test(label)) return { ok: true, problems: [], head: git.head, newCommits: [], testCount: 3, testFiles: 1, testRaw: 'Tests 3 passed', guardHits: [] }
    if (/^re-review/.test(label)) return { verdicts: itemIds(prompt).map((id) => ({ id, verdict: 'ADDRESSED', evidence: 'a.ts:1' })), newFindings: [], outOfScope: [] }
    if (/^checker/.test(label)) return { results: itemIds(prompt).map((id) => ({ id, result: 'verified', evidence: 'ran it' })), head: git.head, treeClean: true, dirtyFiles: [] }
    if (/^ruler/.test(label)) {
      const r = { rulings: itemIds(prompt).map((item) => ({ item, decision: 'fix', reason: 'spec says so', costIfWrong: 'low', fixInstruction: 'change it' })) }
      return opts.schema.properties.head ? Object.assign(r, { head: git.head, treeClean: true, dirtyFiles: [] }) : r
    }
    throw new Error(`no default response for ${label}`)
  }
}
const finding = (id, extra = {}) => Object.assign({ id, severity: 'important', file: 'src/a.ts', line: '3', summary: `problem ${id}`, fix: 'fix it', planMandated: false, contestsRuling: '', origin: 'task', kind: 'quality' }, extra)
// A branch-review finding.
const bfinding = (id, extra = {}) => Object.assign({ id, severity: 'important', file: 'src/a.ts', line: '3', summary: `problem ${id}`, fix: 'fix it', planMandated: false, contests: '' }, extra)

// ---------- the runner ----------
const NO_REMOTE = 'the controller and the developer own the remote'
const READONLY = 'read-only on this checkout'
// Every run of a kit workflow, for the dispatch.mjs check: its name, stamps, args and agent calls.
const JOURNAL = []
async function run(mod, args, respond, o = {}) {
  const calls = [], logs = [], violations = []
  const entry = { ...LOADED_AS.get(mod), mod, args: structuredClone(args), calls: [], children: [] }
  const seenCalls = new Map()
  const agent = async (prompt, opts, owner = entry) => {
    try {
      assert.deepEqual(lintCall(prompt, opts, { allowHot: o.allowHot }), [], `fleet lint on ${opts.label}`)
      assert.ok(!/undefined|\[object Object\]/.test(prompt), `prompt of ${opts.label} has undefined or [object Object]`)
      assert.ok(prompt.includes(NO_REMOTE), `prompt of ${opts.label} lacks the no-remote rule`)
      if (/^(review|re-review)/.test(opts.label)) assert.ok(prompt.includes(READONLY), `prompt of ${opts.label} lacks the read-only rule`)
      for (const re of o.forbid || []) assert.ok(!re.test(prompt), `prompt of ${opts.label} matches ${re}: ${(prompt.match(re) || [])[0]}`)
      checkSchema(opts.schema)
      assert.ok(calls.length < 100, 'runaway loop: more than 100 agent calls')
    } catch (e) {
      violations.push(e.message)
      throw e
    }
    const call = { label: opts.label, model: opts.model, effort: opts.effort, prompt, opts, cached: false }
    calls.push(call)
    owner.calls.push({ label: call.label, role: calledRole(call.label, logs), model: call.model, effort: call.effort })
    // The nth call with this label and prompt in this run: identical calls (the verifyHead read of
    // each task in a wave) replay in order, as the runtime replays a resumed run's calls.
    const same = `${opts.label}\u0000${prompt}`
    const nth = seenCalls.get(same) || 0
    seenCalls.set(same, nth + 1)
    const key = `${same}\u0000${nth}`
    if (o.cache && o.cache.has(key)) {
      call.cached = true
      const hit = o.cache.get(key)
      if (hit && hit.__git) o.git.head = hit.__git
      return hit ? structuredClone(hit.v) : null
    }
    const r = respond(opts.label, prompt, opts)
    if (r) validate(opts.schema, r, opts.label)
    if (o.cache) o.cache.set(key, r ? { v: structuredClone(r), __git: o.git && o.git.head } : null)
    return r ?? null
  }
  const parallel = async (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)))
  // o.workflow(ref, args, { agent, parallel, log }) plays nested runs with this run's agent stub.
  const workflow = async (ref, a) => {
    if (!o.workflow) throw new Error('this workflow must not nest')
    const child = { args: structuredClone(a), calls: [] }
    entry.children.push(child)
    return o.workflow(ref, a, { agent: (p, opts) => agent(p, opts, child), parallel, log: (m) => logs.push(m) })
  }
  const res = await mod.default(agent, parallel, () => {}, (m) => logs.push(m), args, workflow)
  if (entry.name) (o.journal || JOURNAL).push(entry)
  assert.deepEqual(violations, [], 'agent stub violations')
  const labels = calls.map((c) => c.label)
  return { res, calls, logs, labels, find: (l) => calls.find((c) => c.label === l) }
}
const baseArgs = (extra = {}) =>
  Object.assign(
    { task: 7, title: 'Add the widget', repoDir: 'C:\\repo', branch: 'feat/w', base: BASE, briefPath: 'C:/w/task-7-brief.md', reportPath: 'C:/w/task-7-report.md', workDir: 'C:/w', scratchRoot: 'C:/w/scratch', runLabel: 'p-t7', profile: TS },
    extra,
  )

// ---------- scenarios ----------
const scenarios = []
const scenario = (name, fn) => scenarios.push({ name, fn })

scenario('standard happy path: implementer, verify-head, reviewer and gate-0 only', async () => {
  const git = new Git()
  const { res, labels, find } = await run(task, baseArgs(), responder(git))
  assert.equal(res.status, 'complete')
  assert.deepEqual(labels, ['implementer', 'verify-head-impl', 'review', 'gate-0'])
  assert.equal(res.head, git.head)
  assert.equal(res.agents, 4)
  assert.equal(res.budget, 'standard')
  assert.ok(find('implementer').prompt.includes('pnpm lint, pnpm typecheck and pnpm coverage'))
  assert.ok(find('implementer').prompt.includes('pnpm exec biome check --write'))
  assert.ok(find('gate-0').prompt.includes('5. pnpm coverage exits 0.'))
  assert.ok(find('gate-0').prompt.includes('name it in ignored, not in problems'), 'gate names failures under git-ignored paths without counting them')
  assert.equal(find('implementer').model + '/' + find('implementer').effort, 'sonnet/medium')
  assert.equal(find('review').model + '/' + find('review').effort, 'opus/medium')
  assert.ok(res.ledgerLines.at(-1).includes('complete') && res.ledgerLines.at(-1).includes('budget standard'))
  // real run 10-23-26: a brief with no commit message, and RED order raised as cannot-verify
  assert.ok(find('implementer').prompt.includes(`(if it gives none: "feat(task-${baseArgs().task}): ${baseArgs().title}")`))
  assert.ok(find('review').prompt.includes('never a cannotVerify item'))
})

scenario('standard fix round: fixer, progress checker, verify-head, re-reviewer, gate', async () => {
  const git = new Git()
  const { res, labels, find } = await run(task, baseArgs(), responder(git, { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }))
  assert.equal(res.status, 'complete')
  assert.deepEqual(labels, ['implementer', 'verify-head-impl', 'review', 'gate-0', 'fixer-r1', 'progress-r1', 'verify-head-r1', 're-review-r1', 'gate-r1'])
  assert.ok(find('progress-r1').prompt.includes('run pnpm test once'))
  assert.ok(find('progress-r1').prompt.includes('vitest "Test Files"'))
  assert.ok(find('progress-r1').prompt.includes('biome-ignore'))
  assert.ok(find('fixer-r1').prompt.includes('biome.json') && find('fixer-r1').prompt.includes('tsconfig*.json'))
  assert.ok(!find('gate-r1').prompt.includes('fix-round checks'))
})

scenario('fixer: duplicate ids count once per round', async () => {
  for (const reply of [null, { verdicts: [{ id: 'quality:Q1', verdict: 'NOT ADDRESSED', evidence: 'a:1' }], newFindings: [], outOfScope: [] }]) {
    const { find } = await run(task, baseArgs({ maxRounds: 3, maxAgents: 40 }), responder(new Git(), {
      review: () => ({ verdict: 'fail', findings: [finding('Q1'), finding('Q1')], cannotVerify: [] }),
      're-review*': () => reply,
    }))
    assert.equal(find('fixer-r2').effort, 'medium')
    assert.equal(find('fixer-r3').effort, 'high')
  }
})

scenario('lean fix round: no progress agent; the gate runs the fix-round checks', async () => {
  const git = new Git()
  const { res, labels, find } = await run(task, baseArgs({ budget: 'lean' }), responder(git, { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }))
  assert.equal(res.status, 'complete')
  assert.deepEqual(labels, ['implementer', 'verify-head-impl', 'review', 'gate-0', 'fixer-r1', 'verify-head-r1', 're-review-r1', 'gate-r1'])
  const g = find('gate-r1')
  assert.ok(g.prompt.includes('fix-round checks') && g.prompt.includes('guardHits'))
  assert.ok(g.opts.schema.required.includes('guardHits'))
  const vh = find('verify-head-impl').prompt
  assert.ok(g.prompt.includes(`${res.commits[0].sha}..${git.head}`), 'lean gate range starts at the head gate-0 checked')
  assert.ok(vh)
  assert.ok(!find('gate-0').prompt.includes('fix-round checks'), 'gate-0 runs no fix-round checks without a pre-review fix')
  assert.equal(res.budget, 'lean')
})

scenario('lean: a fixer that commits nothing reopens the round from git, and parks at the cap', async () => {
  const git = new Git()
  const { res, labels } = await run(
    task,
    baseArgs({ budget: 'lean' }),
    responder(git, {
      review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
      'fixer-r1': (p, g) => ({ status: 'DONE', commits: [], head: g.head, testSummary: 'x', concerns: [], questions: [] }),
      're-review-r1': () => ({ verdicts: [{ id: 'quality:Q1', verdict: 'ADDRESSED', evidence: 'a:1' }], newFindings: [], outOfScope: [] }),
    }),
  )
  assert.equal(res.status, 'parked')
  assert.ok(res.parked.some((f) => /^progress-r1-/.test(f.id) && /no new commit/.test(f.summary)))
  assert.ok(!labels.includes('gate-r1'))
})

scenario('lean: a gate guard hit is a finding and parks at the cap', async () => {
  const git = new Git()
  const { res } = await run(
    task,
    baseArgs({ budget: 'lean' }),
    responder(git, {
      review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
      'gate-r1': (p, g) => ({ ok: true, head: g.head, problems: [], guardHits: ['biome.json:3: rule turned off'] }),
    }),
  )
  assert.equal(res.status, 'parked')
  assert.ok(res.parked.some((f) => f.guard && /biome.json/.test(f.summary)))
})

scenario('lean: cannot-verify items go to the ruler, never a checker', async () => {
  const git = new Git()
  const { res, labels, find } = await run(
    task,
    baseArgs({ budget: 'lean' }),
    responder(git, {
      review: () => ({ verdict: 'pass', findings: [], cannotVerify: [{ item: 'the cache expires', check: 'run the expiry test', kind: 'spec' }] }),
      'ruler-review': (p, g) => ({ rulings: [{ item: 'spec:CV1', decision: 'verified', reason: 'test passes', costIfWrong: 'low', command: 'pnpm test x' }], head: g.head, treeClean: true, dirtyFiles: [] }),
    }),
  )
  assert.equal(res.status, 'complete')
  assert.ok(!labels.includes('checker'))
  assert.ok(find('ruler-review').prompt.includes('A cannot-verify item names a suggested check'))
  assert.equal(res.rulings[0].decision, 'verified')
})

scenario('standard: cannot-verify items go to the checker', async () => {
  const git = new Git()
  const { res, labels } = await run(task, baseArgs(), responder(git, { review: () => ({ verdict: 'pass', findings: [], cannotVerify: [{ item: 'x', check: 'y', kind: 'spec' }] }) }))
  assert.equal(res.status, 'complete')
  assert.ok(labels.includes('checker') && !labels.includes('ruler-review'))
  assert.equal(res.rulings[0].source, 'checker')
})

scenario('strict: Opus roles, two rounds, guarded rule (c) escalates a critical stands', async () => {
  const git = new Git()
  const { res, find, logs } = await run(
    task,
    baseArgs({ budget: 'strict' }),
    responder(git, {
      review: () => ({ verdict: 'fail', findings: [finding('C1', { severity: 'critical', planMandated: true, kind: 'critic' })], cannotVerify: [] }),
      'ruler-review': (p, g) => ({ rulings: [{ item: 'critic:C1', decision: 'stands', reason: 'plan says so', costIfWrong: 'high' }], head: g.head, treeClean: true, dirtyFiles: [] }),
    }),
  )
  assert.equal(find('implementer').model + '/' + find('implementer').effort, 'opus/medium')
  assert.ok(find('ruler-review').prompt.includes('This task is guarded (budget strict)'))
  assert.ok(logs.some((l) => l.includes('maxRounds 2; maxAgents 24')))
  assert.equal(res.status, 'stopped')
  assert.equal(res.stopped, 'ruler-review')
  assert.equal(res.escalated[0].decision, 'escalate')
})

scenario('tier: profile tier focus, budget and roles apply; an unknown tier throws', async () => {
  const git = new Git()
  const { find, res } = await run(task, baseArgs({ tier: 'gate' }), responder(git, { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }))
  assert.ok(find('review').prompt.includes('gate-tier risk'))
  assert.equal(find('re-review-r1').effort, 'high')
  assert.equal(res.budget, 'standard')
  await assert.rejects(run(task, baseArgs({ tier: 'nope' }), responder(new Git())), /tier "nope" is not in profile.tiers/)
  const crit = await run(task, baseArgs({ tier: 'critical' }), responder(new Git()))
  assert.equal(crit.res.budget, 'strict')
})

scenario('budget stop, then an answer at budget replays every earlier call from cache', async () => {
  const git = new Git()
  const cache = new Map()
  const resp = responder(git, { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) })
  const a = await run(task, baseArgs({ maxAgents: 5 }), resp, { cache, git })
  assert.equal(a.res.status, 'stopped')
  assert.equal(a.res.stopped, 'budget')
  assert.equal(a.res.agents, 5)
  assert.ok(a.res.problem.includes('at progress-r1'))
  const b = await run(task, baseArgs({ maxAgents: 5, answers: [{ at: 'budget', text: 'go on' }] }), resp, { cache, git })
  assert.equal(b.res.status, 'complete')
  assert.deepEqual(b.calls.filter((c) => c.cached).map((c) => c.label), ['implementer', 'verify-head-impl', 'review', 'gate-0', 'fixer-r1'])
  assert.ok(b.logs.some((l) => l.includes('maxAgents 5 raised to 23')))
})

scenario('implementer stop, answered: the implementer replays from cache, implementer-continue runs', async () => {
  const git = new Git()
  const cache = new Map()
  let first = true
  const resp = responder(git, {
    implementer: (p, g) => {
      const c = g.commit()
      return { status: first ? 'NEEDS_CONTEXT' : 'DONE', commits: [c], head: g.head, testSummary: 'x', concerns: [], questions: ['which table?'] }
    },
  })
  const a = await run(task, baseArgs(), resp, { cache, git })
  assert.equal(a.res.stopped, 'implementer')
  first = false
  const b = await run(task, baseArgs({ answers: [{ at: 'implementer', text: 'use table B' }] }), resp, { cache, git })
  assert.equal(b.res.status, 'complete')
  assert.ok(b.calls[0].cached)
  assert.ok(b.find('implementer-continue').prompt.includes('use table B'))
  assert.equal(b.res.commits.length, 2)
})

scenario('verifyHead: a fabricated head stops at precondition:verifyHead', async () => {
  const git = new Git()
  const { res } = await run(task, baseArgs(), responder(git, { 'verify-head-impl': () => ({ revParse: 'deadbeef', catFile: 'MISSING', range: '' }) }))
  assert.equal(res.status, 'stopped')
  assert.equal(res.stopPoint, 'precondition:verifyHead')
  // a full sha that cat-file did not confirm is refused too
  const b = await run(task, baseArgs(), responder(new Git(), { 'verify-head-impl': (p, g) => ({ revParse: g.head, catFile: 'MISSING', range: g.range(BASE) }) }))
  assert.equal(b.res.stopPoint, 'precondition:verifyHead')
})

scenario('foreign commit: a head no agent of the task reported stops at precondition:verifyHead; the answer re-reads it once', async () => {
  const git = new Git()
  const cache = new Map()
  const resp = responder(git, {
    implementer: (p, g) => {
      const c = g.commit()
      const r = { status: 'DONE', commits: [c], head: g.head, testSummary: 'x', concerns: [], questions: [] }
      g.commit() // another session commits in the same checkout
      return r
    },
  })
  const a = await run(task, baseArgs(), resp, { cache, git })
  assert.equal(a.res.status, 'stopped')
  assert.equal(a.res.stopPoint, 'precondition:verifyHead')
  assert.ok(/another session/.test(a.res.problem) && a.res.problem.includes(git.head), a.res.problem)
  assert.ok(!a.labels.includes('review'))
  const b = await run(task, baseArgs({ answers: [{ at: 'precondition:verifyHead', text: 'that commit belongs to this task; go on' }] }), resp, { cache, git })
  assert.equal(b.res.status, 'complete')
  assert.ok(b.find('verify-head-impl-retry').prompt.includes('belongs to this task'))
  assert.ok(b.find('review').prompt.includes(`head ${git.head}`))
  // a fixer's round: the fixer's own report decides, not the progress checker's read of git
  const f = await run(
    task,
    baseArgs(),
    responder(new Git(), {
      review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
      'fixer-r1': (p, g) => {
        const c = g.commit()
        const r = { status: 'DONE', commits: [c], head: g.head, testSummary: 'x', concerns: [], questions: [] }
        g.commit()
        return r
      },
    }),
  )
  assert.equal(f.res.stopPoint, 'precondition:verifyHead')
  assert.ok(!f.labels.includes('re-review-r1'))
})

// ---------- foreign commits anywhere in the task's range (#37) ----------
const implDone = (g, c) => ({ status: 'DONE', commits: [c], head: g.head, testSummary: 'x', concerns: [], questions: [] })
const stopNames = (res, ...c) => {
  assert.equal(res.status, 'stopped')
  assert.equal(res.stopPoint, 'precondition:verifyHead')
  for (const x of c) assert.ok(res.problem.includes(x), `${x} not in: ${res.problem}`)
}
const strayUnder = (p, g) => {
  g.commit('wip from another lane') // lands before the implementer's own commit
  return implDone(g, g.commit('feat: the widget'))
}

scenario("foreign commit under the implementer's commit: HEAD is its own, the range is not; stops naming the sha and subject", async () => {
  const a = await run(task, baseArgs(), responder(new Git(), { implementer: strayUnder }))
  stopNames(a.res, sha(1), 'wip from another lane', 'under')
  assert.ok(!a.res.problem.includes('"feat: the widget"'))
  assert.ok(!a.labels.includes('review') && !a.labels.includes('gate-0'))
  assert.ok(a.find('verify-head-impl').prompt.includes(`log --reverse --topo-order --format=%H@%P@%s ${BASE}..HEAD`))
})

scenario("foreign commit between gate-0 and a fix round: HEAD is the fixer's own, the stop names the stray at verify-head-r1", async () => {
  const resp = responder(new Git(), {
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
    'gate-0': (p, g) => {
      g.commit('manager: tweak config') // after gate-0 started, before the fixer
      return { ok: true, head: g.head, problems: [], guardHits: [] }
    },
  })
  const a = await run(task, baseArgs(), resp)
  stopNames(a.res, sha(2), 'manager: tweak config', "under the task's commit")
  assert.ok(a.labels.includes('fixer-r1') && !a.labels.includes('re-review-r1') && !a.labels.includes('gate-r1'))
})

scenario("foreign commit inside a fix round, under or on top of the fixer's commit, stops at verify-head-r1", async () => {
  for (const where of ['under', 'on top']) {
    const resp = responder(new Git(), {
      review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
      'fixer-r1': (p, g) => {
        if (where === 'under') g.commit('stray')
        const r = implDone(g, g.commit('fix: Q1'))
        if (where === 'on top') g.commit('stray')
        return r
      },
    })
    const a = await run(task, baseArgs(), resp)
    stopNames(a.res, 'stray')
    assert.ok(!a.labels.includes('re-review-r1'), where)
  }
})

scenario("foreign commit: keep adopts it as the task's own and goes on; a later round does not stop again", async () => {
  const git = new Git()
  const cache = new Map()
  const resp = responder(git, {
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
    implementer: strayUnder,
  })
  const a = await run(task, baseArgs(), resp, { cache, git })
  stopNames(a.res, sha(1))
  const b = await run(task, baseArgs({ answers: [{ at: 'precondition:verifyHead', text: 'keep' }] }), resp, { cache, git })
  assert.equal(b.res.status, 'complete', b.res.problem)
  assert.ok(b.find('implementer').cached && b.find('verify-head-impl').cached && !b.find('verify-head-impl-retry').cached)
  assert.ok(b.res.commits.some((c) => c.sha === sha(1) && /foreign, kept/.test(c.subject)), JSON.stringify(b.res.commits))
  assert.ok(b.labels.includes('fixer-r1') && b.labels.includes('verify-head-r1') && !b.labels.includes('verify-head-r1-retry'))
  assert.equal(b.res.head, git.head)
})

scenario('foreign commit: abort stops the task cleanly with the shas, no retry read, nothing reset', async () => {
  const git = new Git()
  const cache = new Map()
  const resp = responder(git, { implementer: strayUnder })
  const a = await run(task, baseArgs(), resp, { cache, git })
  stopNames(a.res, sha(1))
  const b = await run(task, baseArgs({ answers: [{ at: 'precondition:verifyHead', text: 'abort: not ours' }] }), resp, { cache, git })
  assert.equal(b.res.status, 'stopped')
  assert.equal(b.res.stopped, 'aborted')
  assert.ok(b.res.problem.includes(sha(1)) && /Nothing was reset or rebased/.test(b.res.problem))
  assert.ok(!b.labels.includes('verify-head-impl-retry') && !b.labels.includes('review'))
  assert.equal(git.head, sha(2))
  assert.ok(b.res.ledgerLines.some((l) => /stopped at aborted/.test(l)))
})

scenario('foreign commit: a further stray after the stop is not adopted by keep; it stops again', async () => {
  const git = new Git()
  const cache = new Map()
  const resp = responder(git, {
    implementer: strayUnder,
    'verify-head-impl-retry': (p, g) => {
      g.commit('second stray')
      return { revParse: `${g.head}\n`, catFile: `EXISTS ${g.head}\n`, range: g.range(BASE) }
    },
  })
  await run(task, baseArgs(), resp, { cache, git })
  const b = await run(task, baseArgs({ answers: [{ at: 'precondition:verifyHead', text: 'keep' }] }), resp, { cache, git })
  stopNames(b.res, 'second stray', 'further')
  assert.ok(!b.res.problem.includes('wip from another lane'))
})

scenario('foreign commit: an unreadable range stops, a merge commit is named as one, an omitted own sha is not trusted', async () => {
  const vh = (range) => ({ 'verify-head-impl': (p, g) => ({ revParse: g.head, catFile: `EXISTS ${g.head}`, range: typeof range === 'function' ? range(g) : range }) })
  // no range at all while HEAD moved
  const a = await run(task, baseArgs(), responder(new Git(), vh('')))
  assert.equal(a.res.stopPoint, 'precondition:verifyHead')
  assert.ok(/commits of .*\.\.HEAD/.test(a.res.problem), a.res.problem)
  // a range that does not include HEAD
  const b = await run(task, baseArgs(), responder(new Git(), vh(`${sha(77)}@${BASE}@x\n`)))
  assert.equal(b.res.stopPoint, 'precondition:verifyHead')
  // a merge commit nobody of the task reported
  const c = await run(task, baseArgs(), responder(new Git(), vh((g) => `${sha(60)}@${BASE} ${sha(61)}@merge x\n${g.head}@${sha(60)}@feat\n`)))
  stopNames(c.res, sha(60), 'a merge')
  // an own commit the fixer left out of its report: not trusted, the controller decides
  const d = await run(task, baseArgs(), responder(new Git(), {
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
    'fixer-r1': (p, g) => {
      g.commit('fix: part one (not reported)')
      return implDone(g, g.commit('fix: part two'))
    },
  }))
  stopNames(d.res, 'part one (not reported)')
  assert.ok(!d.res.problem.includes('part two'))
})

scenario("no false positive: commit controller (the committer's commits are the task's own) and commit none", async () => {
  const resp = responder(new Git(), {
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
    implementer: () => seatWork(['src/a.ts']),
    committer: (p, g) => committed(g, ['src/a.ts']),
    'fixer-r1': (p, g) => seatWork(['src/a.ts'], { head: g.head }),
    'committer-r1': (p, g) => committed(g, ['src/a.ts']),
  })
  const a = await run(task, baseArgs({ commit: 'controller' }), resp)
  assert.equal(a.res.status, 'complete', a.res.problem)
  assert.equal(a.res.head, sha(2), a.labels.join())
  // a stray under the committer's commit is still caught
  const b = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), {
    implementer: () => seatWork(['src/a.ts']),
    committer: (p, g) => {
      g.commit('stray')
      return committed(g, ['src/a.ts'])
    },
  }))
  stopNames(b.res, 'stray')
  // commit none: no commits, an empty range
  const none = (g) => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [] })
  const n = await run(task, baseArgs({ commit: 'none' }), responder(new Git(), { implementer: none }))
  assert.equal(n.res.status, 'complete')
  // commit none with a stray commit is caught like any other
  const s = await run(task, baseArgs({ commit: 'none' }), responder(new Git(), { implementer: (p, g) => (g.commit('stray'), none()) }))
  stopNames(s.res, 'stray')
})

scenario('implementer that moves no head stops at implementer (git decides, not its list)', async () => {
  const git = new Git()
  const { res } = await run(task, baseArgs(), responder(git, { implementer: (p, g) => ({ status: 'DONE', commits: [{ sha: sha(99), subject: 'x' }], head: sha(99), testSummary: 'x', concerns: [], questions: [] }) }))
  assert.equal(res.stopped, 'implementer')
  assert.ok(res.questions.some((q) => /still the base/.test(q)))
})

scenario('commit none: a task that commits nothing completes when git HEAD stays at the base; no review runs', async () => {
  const git = new Git()
  const none = (p, g) => ({ status: 'DONE_WITH_CONCERNS', commits: [], head: BASE, testSummary: 'audit only', concerns: [{ kind: 'observation', text: 'note written' }], questions: [] })
  const { res, labels, find } = await run(task, baseArgs({ commit: 'none' }), responder(git, { implementer: none }))
  assert.equal(res.status, 'complete')
  assert.equal(res.head, BASE)
  assert.deepEqual(labels, ['implementer', 'verify-head-impl'])
  assert.ok(/commits nothing/i.test(find('implementer').prompt) && !/Commit only this task's files/.test(find('implementer').prompt))
  assert.ok(res.deferredMinors.some((m) => /note written/.test(m)))
  // a correctness concern is a controller decision, not a pass
  const c = await run(task, baseArgs({ commit: 'none' }), responder(new Git(), { implementer: () => ({ status: 'DONE_WITH_CONCERNS', commits: [], head: BASE, testSummary: 'x', concerns: [{ kind: 'correctness', text: 'unsure' }], questions: [] }) }))
  assert.equal(c.res.status, 'stopped')
  assert.equal(c.res.stopped, 'implementer')
  // the default still stops on an unmoved head
  const d = await run(task, baseArgs(), responder(new Git(), { implementer: none }))
  assert.equal(d.res.stopped, 'implementer')
  await assert.rejects(() => run(task, baseArgs({ commit: 'sometimes' }), responder(new Git())), /commit must be one of/)
})
scenario('no-file results and ledgers say review and gate skipped', async () => {
  for (const commit of ['none', 'controller']) {
    const { res } = await run(task, baseArgs({ commit }), responder(new Git(), {
      implementer: () => seatWork([]),
      'committer-check': (p, g) => ({ head: g.head, treeClean: true, dirtyFiles: [] }),
    }))
    assert.match(res.ledgerLines.at(-1), /review and gate skipped .*nothing to review/)
    assert.ok(res.ledgerLines.at(-1).includes(res.skipped))
    assert.doesNotMatch(res.ledgerLines.at(-1), /review clean|gate green/)
  }
})

scenario('commit none: a task that moved HEAD anyway goes on to review', async () => {
  const git = new Git()
  const { res, labels } = await run(task, baseArgs({ commit: 'none' }), responder(git))
  assert.equal(res.status, 'complete')
  assert.ok(labels.includes('review') && labels.includes('gate-0'))
})

const seatWork = (files, extra = {}) => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files, commitMessage: 'feat: x', ...extra })
const committed = (g, committedFiles, extra = {}) => ({ committed: true, ...g.commit(), committedFiles, ignored: [], failed: [], problem: '', ...extra })

scenario('controller unions continuation files and reconciles the tree', async () => {
  const r = await run(task, baseArgs({ commit: 'controller', answers: { at: 'implementer', text: 'finish B' } }), responder(new Git(), {
    implementer: () => seatWork(['a.ts', 'shared.ts'], { status: 'BLOCKED' }),
    'implementer-continue': () => seatWork(['shared.ts', 'b.ts']),
    committer: (p, g) => committed(g, ['a.ts', 'shared.ts', 'b.ts', 'extra.ts']),
  }))
  assert.equal(r.res.status, 'complete')
  const p = r.find('committer').prompt
  assert.ok(p.includes('a.ts') && p.includes('b.ts') && p.split('shared.ts').length === 2)
  assert.match(p, /every dirty path.*even if unreported/)
})

scenario('controller stops on failed or unaccounted paths after a partial commit', async () => {
  for (const failed of [['b.ts'], [], ['extra.ts']]) {
    const git = new Git()
    const r = await run(task, baseArgs({ commit: 'controller' }), responder(git, {
      implementer: () => seatWork(['a.ts', 'b.ts']),
      committer: (p, g) => committed(g, ['a.ts'], { failed, problem: 'refused' }),
    }))
    assert.equal(r.res.status, 'stopped')
    assert.equal(r.res.stopped, 'committer')
    assert.equal(r.res.head, git.head)
    assert.ok(!r.labels.includes('review'))
    for (const f of ['b.ts', ...failed]) assert.ok(r.res.questions.some((q) => q.includes(f)))
  }
})

scenario('controller matches committed paths spelled another way (./, backslashes)', async () => {
  const r = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), {
    implementer: () => seatWork(['src/a.ts', 'src/b.ts']),
    committer: (p, g) => committed(g, ['./src/a.ts', 'src\\b.ts']),
  }))
  assert.equal(r.res.status, 'complete')
})

scenario('commit controller: the implementer leaves the work in the tree, a committer commits it, verify-head reads the result', async () => {
  const git = new Git()
  const resp = responder(git, {
    implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: '3/3 passing', concerns: [], questions: [], files: ['src/a.ts', 'src/a.test.ts'], commitMessage: 'feat(task-7): add the widget' }),
    committer: (p, g) => committed(g, ['src/a.ts', 'src/a.test.ts'], { subject: 'feat(task-7): add the widget' }),
  })
  const { res, labels, find } = await run(task, baseArgs({ commit: 'controller' }), resp)
  assert.equal(res.status, 'complete')
  assert.deepEqual(labels.slice(0, 3), ['implementer', 'committer', 'verify-head-impl'])
  assert.equal(res.head, git.head)
  assert.equal(res.commits[0].sha, git.head)
  const ip = find('implementer').prompt
  assert.ok(/do not run git add or git commit/i.test(ip) && !/Commit only this task's files/.test(ip))
  const cp = find('committer').prompt
  assert.ok(cp.includes('src/a.ts') && cp.includes('feat(task-7): add the widget') && /--literal-pathspecs add --/.test(cp))
  assert.equal(find('committer').model, 'sonnet')
})

scenario('commit controller: a fixer round also leaves its work in the tree and the committer commits it before verify-head', async () => {
  const git = new Git()
  const resp = responder(git, {
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
    implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files: ['src/a.ts'], commitMessage: 'feat(task-7): add the widget' }),
    'fixer-r1': () => ({ status: 'DONE', commits: [], head: git.head, testSummary: 'x', concerns: [], questions: [], declined: [], files: ['src/a.ts', 'src/a.test.ts'], commitMessage: 'fix(task-7): round 1 review findings\n\nQ1' }),
    'committer*': (p, g) => committed(g, p.includes('src/a.test.ts') ? ['src/a.ts', 'src/a.test.ts'] : ['src/a.ts']),
  })
  const { res, labels, find } = await run(task, baseArgs({ commit: 'controller' }), resp)
  assert.equal(res.status, 'complete')
  assert.deepEqual(labels.filter((l) => /^(fixer|committer|verify-head)/.test(l)), ['committer', 'verify-head-impl', 'fixer-r1', 'committer-r1', 'verify-head-r1'])
  assert.ok(/do not run git add or git commit/i.test(find('fixer-r1').prompt) && !/Commit only the files these fixes touch/.test(find('fixer-r1').prompt))
  const cp = find('committer-r1').prompt
  assert.ok(cp.includes('src/a.test.ts') && cp.includes('fix(task-7): round 1 review findings'))
  assert.ok(cp.includes(`git rev-parse HEAD is ${res.commits[0].sha}`), 'the round base is the head before the fixer, not the task base')
  assert.equal(res.head, git.head)
  // the default mode keeps telling the fixer to commit
  const d = await run(task, baseArgs(), responder(new Git(), { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }))
  assert.ok(/Commit only the files these fixes touch/.test(d.find('fixer-r1').prompt))
})

scenario('commit controller: a fixer that declined everything and changed no file gets no committer; a failed fixer commit stops at fixer-r1', async () => {
  const base = { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }), implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files: ['src/a.ts'], commitMessage: 'feat: x' }), 'committer': (p, g) => committed(g, ['src/a.ts']) }
  const a = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), Object.assign({}, base, { 'fixer-r1': (p, g) => ({ status: 'DONE', commits: [], head: g.head, testSummary: 'x', concerns: [], questions: [], declined: [{ id: 'quality:Q1', kind: 'noChangeNeeded', reason: 'false alarm' }], files: [] }) })))
  assert.ok(!a.labels.includes('committer-r1'))
  const b = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), Object.assign({}, base, {
    'fixer-r1': (p, g) => ({ status: 'DONE', commits: [], head: g.head, testSummary: 'x', concerns: [], questions: [], declined: [], files: ['src/a.ts'], commitMessage: 'fix: x' }),
    'committer-r1': () => ({ committed: false, committedFiles: [], ignored: [], failed: [], sha: '', subject: '', problem: 'index.lock denied' }),
  })))
  assert.equal(b.res.status, 'stopped')
  assert.equal(b.res.stopped, 'fixer-r1')
  assert.ok(b.res.questions.some((q) => /index\.lock denied/.test(q)))
})

scenario('every agent is told a "warning:" line on stderr is not a dirty file', async () => {
  const git = new Git()
  const { calls } = await run(task, baseArgs(), responder(git, { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }))
  for (const l of ['implementer', 'gate-0', 'fixer-r1', 'progress-r1', 'gate-r1']) {
    const c = calls.find((x) => x.label === l)
    if (c) assert.ok(/line (that )?starts? with "warning:"/.test(c.prompt) && /not a dirty file/.test(c.prompt), `${l} lacks the warning rule`)
  }
  assert.ok(calls.some((c) => c.label === 'gate-0') && calls.some((c) => c.label === 'progress-r1'))
})

scenario('commit controller: a committer that cannot commit stops at committer', async () => {
  const work = { status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files: ['src/a.ts'], commitMessage: 'feat: x' }
  const a = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), { implementer: () => work, committer: () => ({ committed: false, committedFiles: [], ignored: [], failed: [], sha: '', subject: '', problem: 'index.lock denied' }) }))
  assert.equal(a.res.stopped, 'committer')
  assert.ok(a.res.questions.some((q) => /index\.lock denied/.test(q)))
})

scenario('controller verifies the dirty head and resumes at committer', async () => {
  const git = new Git()
  const cache = new Map()
  const resp = responder(git, {
    implementer: () => seatWork([]),
    'committer-check': (p, g) => {
      if (p.includes('removed left.ts')) return { head: g.commit().sha, treeClean: true, dirtyFiles: [] }
      g.commit()
      return { head: g.head, treeClean: false, dirtyFiles: ['src/left.ts'] }
    },
  })
  const a = waveArgs({ commit: 'controller', tasks: waveArgs().tasks.slice(0, 1) })
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const t = await stampedMod('sdd-task.js', TS, KITDIR)
  const opt = { cache, git, workflow: nest({ [`${KITDIR}/sdd-task.js`]: t }) }
  const dirty = await run(w, a, resp, opt)
  assert.equal(dirty.res.tasks[0].head, sha(1))
  assert.ok(dirty.labels.includes('verify-head-impl'))
  assert.equal(dirty.res.stop.stopPoint, 'committer')
  assert.ok(dirty.res.stop.questions.some((q) => q.includes('src/left.ts') && !q.includes('Commit: none')))
  const reply = { at: dirty.res.stop.stopPoint, text: 'removed left.ts' }
  const b = await run(w, { ...a, answers: { 1: [reply] } }, resp, opt)
  assert.ok(b.find('implementer').cached && !b.find('committer-check').cached)
  assert.ok(b.find('committer-check').prompt.includes(reply.text))
  assert.equal(b.res.status, 'complete')
  assert.equal(b.res.tasks[0].head, sha(2))
  assert.ok(b.labels.includes('review') && !b.find('verify-head-impl').cached)
})

scenario('commit controller: no file to commit and a clean tree completes with no review', async () => {
  const work = { status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files: [], commitMessage: '' }
  const clean = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), { implementer: () => work, 'committer-check': (p, g) => ({ head: g.head, treeClean: true, dirtyFiles: [] }) }))
  assert.equal(clean.res.status, 'complete')
  assert.equal(clean.res.head, BASE)
  assert.deepEqual(clean.labels, ['implementer', 'committer-check', 'verify-head-impl'])
  assert.ok(/git diff --quiet --ignore-submodules=none HEAD/.test(clean.find('committer-check').prompt) && /Change nothing/.test(clean.find('committer-check').prompt))
  assert.equal(clean.find('committer-check').model, 'sonnet')
  // a hard concern on a task with nothing to commit is still a controller decision
  const hard = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), { implementer: () => Object.assign({}, work, { concerns: [{ kind: 'correctness', text: 'unsure' }] }), 'committer-check': (p, g) => ({ head: g.head, treeClean: true, dirtyFiles: [] }) }))
  assert.equal(hard.res.stopped, 'implementer')
  // the default mode's "DONE with no commits" stop names the brief line too
  const plain = await run(task, baseArgs(), responder(new Git(), { implementer: () => work }))
  assert.ok(plain.res.questions.some((q) => q.includes('"Commit: none"')))
})

scenario('controller checks all-ignored work and retries refused batches individually', async () => {
  const ignored = ['dist/ignored.js']
  const r = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), {
    implementer: () => seatWork(ignored),
    committer: () => ({ committed: false, sha: '', subject: '', problem: 'nothing to stage', committedFiles: [], ignored, failed: [] }),
    'committer-check': (p, g) => ({ head: g.head, treeClean: true, dirtyFiles: [] }),
  }))
  assert.equal(r.res.status, 'complete')
  assert.deepEqual(r.labels, ['implementer', 'committer', 'committer-check', 'verify-head-impl'])
  assert.ok(r.res.concerns.some((c) => c.text.includes(ignored[0])))
  assert.match(r.find('committer').prompt, /Retry each path individually/)
  const failed = await run(task, baseArgs({ commit: 'controller' }), responder(new Git(), {
    implementer: () => seatWork(ignored),
    committer: () => ({ committed: false, sha: '', subject: '', problem: 'refused', committedFiles: [], ignored, failed: ['extra.ts'] }),
  }))
  assert.ok(failed.res.questions.some((q) => q.includes('extra.ts')))
  assert.ok(!failed.labels.includes('committer-check'))
})

scenario('controller uses literal NUL pathspecs and rejects unsafe paths', async () => {
  const files = ['src/$(echo x)`x`.ts', ':!src/*', 'a "quote".ts']
  const play = (paths) => run(task, baseArgs({ commit: 'controller' }), responder(new Git(), {
    implementer: () => seatWork(paths), committer: (p, g) => committed(g, paths),
  }))
  const r = await play(files)
  assert.equal(r.res.status, 'complete')
  const p = r.find('committer').prompt
  for (const s of [JSON.stringify(files), 'C:/w/scratch/p-t7/committer/paths.nul', 'Prefix each path with ./', 'git check-ignore --stdin -z', '--literal-pathspecs add --pathspec-from-file=<f> --pathspec-file-nul']) assert.ok(p.includes(s), s)
  for (const bad of ['a\0b', 'a\nb', 'a\rb', 'C:\\repo\\a', '/tmp/a', '\\\\host\\a', '../a', 'src/../../x', '.']) {
    const b = await play(['a.ts', bad])
    assert.equal(b.res.status, 'stopped', bad)
    assert.ok(!b.labels.includes('committer') && b.res.questions.some((q) => q.includes(JSON.stringify(bad))))
  }
})

scenario('controller canonicalizes run files before staging', async () => {
  const args = baseArgs({ commit: 'controller', workDir: 'C:/repo/sandbox/sdd/run', scratchRoot: 'tmp/scratch', reportPath: 'reports/report.md', briefPath: 'C:/repo/brief.md', argsFile: 'args.json' })
  const files = ['src/../SANDBOX/sdd/run/log.md', '././tmp\\scratch//x', 'src/../reports/report.md', '././BRIEF.md', 'dir/../args.json', 'SRC/a.ts', './src/./a.ts']
  const r = await run(task, args, responder(new Git(), {
    implementer: () => seatWork(files), committer: (p, g) => committed(g, ['src/a.ts']),
  }))
  assert.equal(r.res.status, 'complete')
  assert.ok(r.find('committer').prompt.includes('Reported paths (JSON data only): ["src/a.ts"]'))
  const posix = await run(task, { ...args, repoDir: '/repo', briefPath: '/repo/brief.md' }, responder(new Git(), {
    implementer: () => seatWork(['brief.md', 'BRIEF.md']), committer: (p, g) => committed(g, ['BRIEF.md']),
  }))
  assert.equal(posix.res.status, 'complete')
  assert.ok(posix.find('committer').prompt.includes('Reported paths (JSON data only): ["BRIEF.md"]'))
})

scenario('commit controller: the committer never gets the run\'s own files, leaves out what git ignores and commits what it can stage', async () => {
  const args = baseArgs({ commit: 'controller', workDir: 'C:/repo/sandbox/sdd/p-1', scratchRoot: 'C:/repo/sandbox/sdd/p-1/scratch', reportPath: 'C:/repo/sandbox/sdd/p-1/p-t7-report.md' })
  const files = ['sandbox/sdd/p-1/p-t7-report.md', 'sandbox\\sdd\\p-1\\scratch\\x.txt', 'src/a.ts', 'dist/out.js']
  const git = new Git()
  const r = await run(task, args, responder(git, {
    implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files, commitMessage: 'feat: x' }),
    committer: (p, g) => committed(g, ['src/a.ts'], { ignored: ['dist/out.js'] }),
  }))
  assert.equal(r.res.status, 'complete')
  const cp = r.find('committer').prompt
  assert.ok(cp.includes('"src/a.ts"') && cp.includes('"dist/out.js"'))
  assert.ok(!cp.includes('p-t7-report.md') && !cp.includes('x.txt'), 'the run\'s own files are never handed to the committer')
  assert.ok(/git check-ignore --/.test(cp) && /never git add -f/.test(cp))
  assert.ok(r.logs.some((l) => /left out 2 of the run's own file/.test(l)) && r.logs.some((l) => /git ignores dist\/out\.js/.test(l)))
  assert.ok(r.res.concerns.some((c) => c.text.includes('dist/out.js')))
  assert.ok(/never your report/.test(r.find('implementer').prompt))
  // only the run's own files listed: nothing to commit, the tree check decides
  const only = await run(task, args, responder(new Git(), {
    implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files: files.slice(0, 2), commitMessage: 'feat: x' }),
    'committer-check': (p, g) => ({ head: g.head, treeClean: true, dirtyFiles: [] }),
  }))
  assert.equal(only.res.status, 'complete')
  assert.ok(!only.labels.includes('committer'))
})

scenario('clean tree checks the index, worktree, submodules and untracked files', async () => {
  const { calls } = await run(task, baseArgs(), responder(new Git(), {
    review: () => ({ verdict: 'fail', findings: [finding('Q1', { planMandated: true })], cannotVerify: [{ item: 'expiry', check: 'run test', kind: 'spec' }] }),
  }))
  const b = await run(await mod('branch-review.js'), reviewArgs(), responder(atHead(), { reviewer: fixesWith(bfinding('Q1')) }))
  for (const [agents, labels] of [[calls, ['implementer', 'gate-0', 'checker', 'ruler-review', 'progress-r1', 'gate-r1']], [b.calls, ['reviewer', 'fixer', 'progress']]]) {
    for (const label of labels) {
      const p = agents.find((c) => c.label === label).prompt
      for (const cmd of ['git update-index -q --refresh', 'git diff --quiet --ignore-submodules=none HEAD', 'git diff --cached --quiet --ignore-submodules=none', 'git ls-files -u', 'git ls-files --others --exclude-standard', 'git diff --name-only HEAD', 'git diff --cached --name-only', 'line-ending restat']) {
        assert.ok(p.includes(cmd), `${label} lacks ${cmd}`)
      }
      assert.ok(!p.includes('git status --porcelain'))
    }
  }
})

scenario('timeoutMin: none leaves work in the tree without a commit deadline', async () => {
  const r = await run(task, baseArgs({ commit: 'none', timeoutMin: 20 }), responder(new Git(), { implementer: () => seatWork([]) }))
  const p = r.find('implementer').prompt
  assert.match(p, /20 minutes in all.*Leave the work in the tree.*done.*unfinished/)
  assert.doesNotMatch(p, /Time:.*commit/i)
})

scenario('timeoutMin: the implementer, continue and fixer prompts say the seat\'s time limit; no limit, no line; a bad one throws', async () => {
  const { find } = await run(task, baseArgs({ timeoutMin: 45, answers: { at: 'implementer', text: 'continue' } }), responder(new Git(), {
    implementer: () => seatWork([], { status: 'NEEDS_CONTEXT' }),
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
  }))
  for (const l of ['implementer', 'implementer-continue', 'fixer-r1']) {
    assert.ok(find(l), `${l} did not run`)
    const p = find(l).prompt
    assert.ok(p.includes('your seat has 45 minutes in all') && /commit and write your report with at least a tenth/.test(p), `${l} lacks the time line`)
  }
  for (const l of ['review', 'gate-0', 'progress-r1']) assert.ok(!find(l).prompt.includes('minutes in all'), `${l} is not a build or fix seat`)
  const c = await run(task, baseArgs({ timeoutMin: 30, commit: 'controller' }), responder(new Git(), {
    implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files: ['src/a.ts'], commitMessage: 'feat: x' }),
    committer: (p, g) => committed(g, ['src/a.ts']),
  }))
  assert.ok(/30 minutes in all.*left in the tree and reported/.test(c.find('implementer').prompt))
  const none = await run(task, baseArgs(), responder(new Git()))
  assert.ok(!none.find('implementer').prompt.includes('minutes in all'))
  for (const bad of [0, 1441, 2.5, '45']) await assert.rejects(() => run(task, baseArgs({ timeoutMin: bad }), responder(new Git())), /timeoutMin must be a whole number/)
})

scenario('timeoutMin: branch-review\'s fixer is told the time limit; the reviewer is not; a bad one throws', async () => {
  const r = await mod('branch-review.js')
  const { find } = await run(r, reviewArgs({ timeoutMin: 40 }), responder(atHead(), { reviewer: fixesWith(bfinding('Q1')) }))
  assert.ok(find('fixer').prompt.includes('your seat has 40 minutes in all'))
  assert.ok(!find('reviewer').prompt.includes('minutes in all'))
  const plain = await run(r, reviewArgs(), responder(atHead(), { reviewer: fixesWith(bfinding('Q1')) }))
  assert.ok(!plain.find('fixer').prompt.includes('minutes in all'))
  await assert.rejects(() => run(r, reviewArgs({ timeoutMin: 0 }), responder(atHead())), /timeoutMin must be a whole number/)
})

scenario('timeoutMin: build --timeout-min writes it per task and as the wave default; the wave hands it to each task', async () => {
  const kitDir = path.join(TMP, 'kit-timeout')
  const inst = install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kitDir })
  const plan = path.join(TMP, 'timeout-plan.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (r, a) => ({ 'branch --show-current': 'feat/t', 'rev-parse HEAD': sha(8) })[a.join(' ')]
  const one = build({ kit: kitDir, plan, task: '1', repo: path.join(TMP, 'repo-t'), workDir: path.join(TMP, 'work-t1'), timeoutMin: '45' }, fakeGit)
  assert.equal(JSON.parse(fs.readFileSync(one.tasks[0].argsFile, 'utf8')).timeoutMin, 45)
  const wv = build({ kit: kitDir, plan, task: '1,2', repo: path.join(TMP, 'repo-t'), workDir: path.join(TMP, 'work-t2'), wave: 'tw', timeoutMin: '20' }, fakeGit)
  const a = JSON.parse(fs.readFileSync(wv.wave.argsFile, 'utf8'))
  assert.equal(a.timeoutMin, 20)
  assert.throws(() => build({ kit: kitDir, plan, task: '1', repo: path.join(TMP, 'repo-t'), workDir: path.join(TMP, 'work-t3'), timeoutMin: 'soon' }, fakeGit), /--timeout-min must be/)
  const w = await loadText(fs.readFileSync(path.join(kitDir, 'sdd-wave.js'), 'utf8'))
  const git = new Git()
  git.head = sha(8)
  const seen = []
  a.tasks[1].timeoutMin = 60
  await run(w, a, responder(git), { workflow: nest({ [inst.scriptPaths['sdd-task']]: stub }, seen) })
  assert.deepEqual(seen.map((s) => s.args.timeoutMin), [20, 60])
})

const COUPLING = [/pnpm/, /vitest/i, /biome/i, /\btsc\b/, /CJIS/, /\bFR-/, /master plan/, /#\d/]
scenario('dotnet profile on PowerShell: no TypeScript-profile coupling in any prompt, every stage', async () => {
  const git = new Git()
  const { res, find } = await run(
    task,
    baseArgs({ profile: DOTNET, budget: 'standard' }),
    responder(git, {
      review: () => ({ verdict: 'fail', findings: [finding('Q1'), finding('Q2', { planMandated: true })], cannotVerify: [{ item: 'x', check: 'y', kind: 'spec' }] }),
      checker: (p, g) => ({ results: [{ id: 'spec:CV1', result: 'needsJudgment', evidence: 'hm' }], head: g.head, treeClean: true, dirtyFiles: [] }),
    }),
    { forbid: COUPLING.concat([/Git Bash/, /mkdir -p/]) },
  )
  assert.equal(res.status, 'complete')
  assert.ok(find('gate-0').prompt.includes('5. dotnet test --no-build exits 0.'))
  assert.ok(find('review').prompt.includes('Out-File -Encoding utf8'))
  assert.ok(find('verify-head-impl').prompt.includes('$LASTEXITCODE'))
  assert.ok(find('progress-r1').prompt.includes('[Fact(Skip'))
  assert.ok(find('implementer').prompt.includes('Shell: PowerShell'))
})

scenario('minimal profile: generic guard, summary and no requirements text', async () => {
  const git = new Git()
  const p = { verify: { all: 'make check' }, globalConstraints: 'TDD.', trailer: 'T: x' }
  const { res, find } = await run(task, baseArgs({ profile: p }), responder(git, { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }), { forbid: COUPLING })
  assert.equal(res.status, 'complete')
  assert.ok(find('gate-0').prompt.includes('3. make check exits 0.'))
  assert.ok(find('fixer-r1').prompt.includes("the repo's test, lint, typecheck and build configuration"))
  assert.ok(!find('review').prompt.includes('requirements doc'))
  assert.ok(find('implementer').prompt.includes('bash (Git Bash on Windows)'))
})

scenario('argument and profile validation throws before any agent', async () => {
  const none = responder(new Git())
  await assert.rejects(run(task, baseArgs({ profile: undefined }), none), /profile.verify needs at least one command/)
  await assert.rejects(run(task, baseArgs({ budget: 'cheap' }), none), /budget must be one of lean, standard, strict/)
  await assert.rejects(run(task, baseArgs({ title: '' }), none), /required arg "title"/)
  await assert.rejects(run(task, baseArgs({ profile: { verify: { build: 'x' } } }), none), /not a verify step/)
  await assert.rejects(run(task, baseArgs({ roles: { critic: { model: 'opus', effort: 'low' } } }), none), /unknown role "critic"/)
  await assert.rejects(run(task, baseArgs({ roles: { reviewer: { model: 'fable', effort: 'low' } } }), none), /not one of haiku, sonnet, opus/)
  await assert.rejects(run(task, baseArgs({ answers: [{ at: 'nowhere', text: 'x' }] }), none), /is not a stop point/)
})

scenario('roles: args.roles beat tier and profile roles; a hot effort is logged', async () => {
  const git = new Git()
  const { find, logs } = await run(task, baseArgs({ roles: { reviewer: { effort: 'xhigh' } } }), responder(git), { allowHot: true })
  assert.equal(find('review').effort, 'xhigh')
  assert.ok(logs.some((l) => l.includes('"reviewer" overridden to effort "xhigh"')))
})

scenario('presets: lib/profile.mjs PRESETS match the workflow', async () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    const { logs } = await run(task, baseArgs({ budget: name }), responder(new Git()))
    assert.ok(logs.some((l) => l.includes(`maxRounds ${p.maxRounds}; maxAgents ${p.maxAgents}`)), `preset ${name}`)
  }
})

// ---------- install ----------
scenario('install: stamps the profile and kit once, LF, loads and runs with no args.profile', async () => {
  const dir = path.join(TMP, 'kit-user')
  const r = install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: dir })
  const text = fs.readFileSync(path.join(dir, 'sdd-task.js'), 'utf8')
  assert.ok(!text.includes('\r'))
  assert.ok(!text.includes(PROFILE_MARKER))
  assert.ok(text.includes('const STAMPED_PROFILE = {"name":"ts-pnpm"'))
  assert.equal(r.scriptPaths['sdd-task'], `${dir.replace(/\\/g, '/')}/sdd-task.js`)
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'sdd-kit.json'), 'utf8'))
  assert.equal(manifest.scriptPaths['sdd-task'], r.scriptPaths['sdd-task'])
  const mod = await loadText(text)
  const a = baseArgs()
  delete a.profile
  const { res, logs } = await run(mod, a, responder(new Git()))
  assert.equal(res.status, 'complete')
  assert.ok(logs.some((l) => l.includes(`profile ts-pnpm, kit ${kitVersion()}`)))
})

scenario('install: args.profile overrides the stamped profile field by field; null removes', async () => {
  const dir = path.join(TMP, 'kit-over')
  install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: dir })
  const mod = await loadText(fs.readFileSync(path.join(dir, 'sdd-task.js'), 'utf8'))
  const { find } = await run(mod, baseArgs({ profile: { verify: { coverage: null, test: 'pnpm vitest run' }, formatFix: null } }), responder(new Git()))
  assert.ok(find('gate-0').prompt.includes('5. pnpm vitest run exits 0.'))
  assert.ok(find('gate-0').prompt.includes('3. pnpm lint exits 0.'))
  assert.ok(!find('implementer').prompt.includes('biome check --write'))
})

scenario('install: --repo writes .claude/workflows, .gitattributes and the sdd .gitignore once', () => {
  const repo = path.join(TMP, 'repo-inst')
  fs.mkdirSync(repo, { recursive: true })
  fs.writeFileSync(path.join(repo, '.gitattributes'), '* text=auto\r\n')
  install({ profile: JSON.stringify(DOTNET), repo })
  install({ profile: JSON.stringify(DOTNET), repo })
  const ga = fs.readFileSync(path.join(repo, '.gitattributes'), 'utf8')
  assert.equal(ga.split('.claude/workflows/** text eol=lf').length - 1, 1)
  assert.ok(ga.startsWith('* text=auto\r\n') && ga.endsWith('eol=lf\r\n'))
  assert.ok(fs.existsSync(path.join(repo, '.claude', 'workflows', 'sdd-task.js')))
  assert.equal(fs.readFileSync(path.join(repo, '.superpowers', 'sdd', '.gitignore'), 'utf8').trim().split('\n').at(-1), '*')
})

scenario('install: refuses a bad profile; stamp refuses a CR-free text with hidden controls and a missing marker', () => {
  assert.throws(() => install({ profile: '{"verify":{}}', to: path.join(TMP, 'bad') }), /verify: needs at least one command/)
  assert.ok(checkProfile({ verify: { all: 'x' }, tiers: { ordinary: {} } }).some((e) => /reserved/.test(e)))
  assert.throws(() => stamp('nothing here', {}, {}), /found 0 times/)
  const s = stamp(`${PROFILE_MARKER}\nconst KIT = null // sdd-kit:kit\r\n`, { verify: { all: 'a\u2028b' } }, { v: 1 })
  assert.ok(!s.includes('\r') && s.includes('\\u2028'))
  assert.throws(() => stamp(`${PROFILE_MARKER}\nconst KIT = null // sdd-kit:kit\n\u202e`, {}, {}), /hidden control character/)
  assert.ok(!fs.existsSync(path.join(TMP, 'bad')))
})

scenario('smoke: nest-parent parses, records each path, and reads a stamped sdd-task throw as loaded', async () => {
  const smoke = (f) => fs.readFileSync(path.join(KIT, 'smoke', f), 'utf8')
  const parent = await loadText(smoke('nest-parent.js'))
  const child = await loadText(smoke('nest-child.js'))
  const logs = []
  const wf = async (ref, a) => {
    if (ref.scriptPath === 'stamped') return task.default(null, null, () => {}, () => {}, a, null)
    if (!/^[A-Za-z]:/.test(ref.scriptPath)) throw new Error(`cannot read ${ref.scriptPath}`)
    return child.default(null, null, () => {}, (m) => logs.push(m), a, null)
  }
  const r = await parent.default(null, null, () => {}, (m) => logs.push(m), { paths: ['C:\\x\\nest-child.js', './nest-child.js'], stamped: 'stamped' }, wf)
  assert.deepEqual(r.results.map((x) => x.ok), [true, false])
  assert.equal(r.results[0].echo.path, 'C:\\x\\nest-child.js')
  assert.ok(r.stamped.loaded && /^sdd-task: /.test(r.stamped.error))
})

// ---------- sdd-args ----------
const PLAN = [
  '# Plan',
  '',
  '## Phase 1',
  '',
  '### Task 1: First thing',
  'Do one.',
  '```bash',
  '# not a heading',
  '### Task 2: fake inside a fence',
  '```',
  'still task 1',
  '#### Step 1.1',
  'nested stays',
  '### Task 12: Twelve',
  'twelve body',
  '~~~~md',
  '## inside tilde fence',
  '~~~',
  '## still in the fence (a shorter closer does not close)',
  '~~~~',
  'after fence',
  '## Phase 2',
  '### Task 2 - Second',
  'two',
].join('\r\n')

scenario('brief: fences, nested headings, CRLF, Task 1 is not Task 12, not found is null', () => {
  const b1 = extractBrief(PLAN, 1)
  assert.ok(b1.startsWith('### Task 1: First thing\n') && b1.includes('### Task 2: fake inside a fence') && b1.includes('nested stays'))
  assert.ok(!b1.includes('Twelve') && !b1.includes('\r'))
  const b12 = extractBrief(PLAN, 12)
  assert.ok(b12.includes('## still in the fence') && b12.includes('after fence') && !b12.includes('Phase 2'))
  const b2 = extractBrief(PLAN, 2)
  assert.equal(b2, '### Task 2 - Second\ntwo\n')
  assert.equal(extractBrief(PLAN, 3), null)
  assert.equal(briefTitle(b1, 1), 'First thing')
  assert.equal(briefTitle(b2, 2), 'Second')
  assert.throws(() => extractBrief(PLAN, 'x!'), /positive integer/)
})

scenario('brief: match the whole heading id', () => {
  const plan = '### Task 1B: Wrong\n### Task 1: One\n## Task SW1--B: Wrong\n## Task SW1 - Right'
  assert.equal(extractBrief(plan, 1), '### Task 1: One\n')
  assert.equal(extractBrief(plan, 'SW1'), '## Task SW1 - Right\n')
  assert.equal(briefTitle(plan, 1), 'Task 1')
  assert.equal(briefTitle('## Task SW1--B: Wrong', 'SW1'), 'Task SW1')
  for (const longer of ['1.2', '1-B', '1__B', '1..2', '1!']) assert.equal(extractBrief(`### Task ${longer}`, 1), null)
  for (const [suffix, title] of [['', 'Task 7'], ['.', 'Task 7'], [') Seven', 'Seven'], [': Seven', 'Seven'], [' Seven', 'Seven'], [' - Seven', 'Seven'], ['\u2014Seven', 'Seven'], [', Seven', 'Seven']]) {
    const heading = `### Task 7${suffix}`
    assert.equal(extractBrief(heading, 7), heading + NL)
    assert.equal(briefTitle(heading, 7), title)
  }
})

scenario('build: reject case aliases before writing briefs', () => {
  const kit = path.join(TMP, 'kit-case')
  install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kit })
  const plan = path.join(TMP, 'case.md')
  fs.writeFileSync(plan, '### Task SW1: First\n### Task sw1: Second\n')
  const fakeGit = (r, a) => ({ 'branch --show-current': 'feat/a', 'rev-parse HEAD': sha(7) })[a.join(' ')]
  const workDir = path.join(TMP, 'work-case')
  assert.throws(() => build({ kit, plan, task: 'SW1,sw1', repo: TMP, workDir, force: true }, fakeGit), /repeats a task id/)
  assert.ok(!fs.existsSync(workDir))
})

scenario('brief: reject unsafe numeric ids', () => {
  const max = Number.MAX_SAFE_INTEGER
  assert.equal(extractBrief(`## Task ${max}`, max), `## Task ${max}\n`)
  for (const id of ['9007199254740992', '9007199254740993']) assert.throws(() => extractBrief(`## Task ${id}`, id), /safe integer/)
})

const ALNUM_PLAN = ['# Plan', '### Task SW1: Sweep one', 'one', '### Task SW10: Sweep ten', 'ten', '### Task SW1.2: Sub', 'sub', '### Task 3 - Three', 'three', ''].join('\n')
scenario('brief and build: alphanumeric task ids ("Task SW1"), never a longer id; numbers stay numbers', async () => {
  assert.equal(extractBrief(ALNUM_PLAN, 'SW1'), '### Task SW1: Sweep one\none\n')
  assert.equal(extractBrief(ALNUM_PLAN, 'SW10'), '### Task SW10: Sweep ten\nten\n')
  assert.equal(extractBrief(ALNUM_PLAN, 'SW1.2'), '### Task SW1.2: Sub\nsub\n')
  assert.equal(extractBrief(ALNUM_PLAN, 'SW'), null)
  assert.equal(briefTitle(extractBrief(ALNUM_PLAN, 'SW1'), 'SW1'), 'Sweep one')
  for (const bad of ['0', '07', 'SW-', '-SW', 'S W', 'a'.repeat(41)]) assert.throws(() => extractBrief(ALNUM_PLAN, bad), /positive integer/, bad)
  const kitDir = path.join(TMP, 'kit-alnum')
  install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kitDir })
  const plan = path.join(TMP, 'alnum-plan.md')
  fs.writeFileSync(plan, ALNUM_PLAN)
  const fakeGit = (r, a) => ({ 'branch --show-current': 'feat/a', 'rev-parse HEAD': sha(7) })[a.join(' ')]
  const o = { kit: kitDir, plan, task: 'SW1,3', repo: path.join(TMP, 'repo-a'), workDir: path.join(TMP, 'work-a'), wave: 'sw' }
  const r = build(o, fakeGit)
  assert.deepEqual(r.tasks.map((t) => [t.task, t.title]), [['SW1', 'Sweep one'], [3, 'Three']])
  const a = JSON.parse(fs.readFileSync(r.wave.argsFile, 'utf8'))
  assert.deepEqual(a.tasks.map((t) => [t.task, t.runLabel]), [['SW1', 'alnum-plan-tSW1'], [3, 'alnum-plan-t3']])
  const one = build({ kit: kitDir, plan, task: 'SW10', repo: path.join(TMP, 'repo-a'), workDir: path.join(TMP, 'work-a1') }, fakeGit)
  assert.equal(JSON.parse(fs.readFileSync(one.tasks[0].argsFile, 'utf8')).task, 'SW10')
  assert.throws(() => build(Object.assign({}, o, { task: 'SW1,bad id' }), fakeGit), /positive integer/)
  // the workflows take a named task as it is
  const { res, find } = await run(task, baseArgs({ task: 'SW1', runLabel: 'p-tSW1' }), responder(new Git()))
  assert.equal(res.status, 'complete')
  assert.ok(find('implementer').prompt.includes('Task SW1: Add the widget'))
})

scenario('brief CLI: exit codes 0, 2 and 3', () => {
  const plan = path.join(TMP, 'plan.md')
  fs.writeFileSync(plan, PLAN)
  const cli = path.join(KIT, 'scripts', 'sdd-args.mjs')
  const runCli = (...a) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [cli, ...a], { encoding: 'utf8', stdio: 'pipe' }) }
    } catch (e) {
      return { code: e.status, out: String(e.stderr) }
    }
  }
  const out = path.join(TMP, 'b', 'task-12-brief.md')
  assert.equal(runCli('brief', plan, '12', out).code, 0)
  assert.ok(fs.readFileSync(out, 'utf8').startsWith('### Task 12: Twelve'))
  assert.equal(runCli('brief', plan, '9', out).code, 3)
  assert.equal(runCli('brief', path.join(TMP, 'none.md'), '1', out).code, 2)
  assert.equal(runCli('brief', plan).code, 2)
})

scenario('build: args from git and the kit, optional fields only when given, refuses a changed file', async () => {
  const kitDir = path.join(TMP, 'kit-build')
  install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kitDir })
  const plan = path.join(TMP, 'my-plan.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (repo, a) => ({ 'branch --show-current': 'feat/x', 'rev-parse HEAD': sha(5), 'status --porcelain': '' })[a.join(' ')]
  const workDir = path.join(TMP, 'work')
  const o = { kit: kitDir, plan, task: '12', repo: path.join(TMP, 'repo-x'), workDir, budget: 'lean', ids: 'FR-9' }
  const r = build(o, fakeGit)
  const t = r.tasks[0]
  assert.equal(r.scriptPath, `${kitDir.replace(/\\/g, '/')}/sdd-task.js`)
  assert.deepEqual(Object.keys(t.args), ['task', 'title', 'repoDir', 'branch', 'base', 'briefPath', 'reportPath', 'workDir', 'scratchRoot', 'runLabel', 'budget', 'ids'])
  assert.equal(t.args.base, sha(5))
  assert.equal(t.args.title, 'Twelve')
  assert.equal(t.args.runLabel, 'my-plan-t12')
  assert.ok(fs.readFileSync(t.briefPath, 'utf8').startsWith('### Task 12'))
  assert.equal(build(o, fakeGit).tasks[0].status, 'unchanged')
  assert.throws(() => build(Object.assign({}, o, { ids: 'FR-10' }), fakeGit), /exists with different args/)
  assert.equal(build(Object.assign({}, o, { ids: 'FR-10', force: true }), fakeGit).tasks[0].status, 'replaced')
  // the args file runs through the stamped workflow as is
  const mod = await loadText(fs.readFileSync(path.join(kitDir, 'sdd-task.js'), 'utf8'))
  const git = new Git()
  git.head = sha(5)
  const args = JSON.parse(fs.readFileSync(t.argsFile, 'utf8'))
  const { res } = await run(mod, args, responder(git))
  assert.equal(res.status, 'complete')
  assert.equal(res.budget, 'lean')
})

scenario('build: a resume does not overwrite a changed brief unless --force', () => {
  const kitDir = path.join(TMP, 'kit-build-brief')
  install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kitDir })
  const plan = path.join(TMP, 'brief-plan.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (repo, a) => ({ 'branch --show-current': 'feat/x', 'rev-parse HEAD': sha(5), 'status --porcelain': '' })[a.join(' ')]
  const o = { kit: kitDir, plan, task: '12', repo: path.join(TMP, 'repo-y'), workDir: path.join(TMP, 'work-brief') }
  const t = build(o, fakeGit).tasks[0]
  const original = fs.readFileSync(t.briefPath, 'utf8')
  fs.writeFileSync(t.briefPath, `${original}edited by hand\n`)
  assert.throws(() => build(o, fakeGit), /exists with a different brief/)
  assert.equal(fs.readFileSync(t.briefPath, 'utf8'), `${original}edited by hand\n`)
  assert.throws(() => build(Object.assign({}, o, { dryRun: true }), fakeGit), /exists with a different brief/)
  build(Object.assign({}, o, { force: true }), fakeGit)
  assert.equal(fs.readFileSync(t.briefPath, 'utf8'), original)
  assert.equal(build(o, fakeGit).tasks[0].status, 'unchanged')
})

scenario('build: refuses a missing kit, task, constraints, a dirty tree warns, several tasks warn', () => {
  const kitDir = path.join(TMP, 'kit-build2')
  install({ profile: JSON.stringify(Object.assign({}, DOTNET, { globalConstraints: undefined })), to: kitDir })
  const plan = path.join(TMP, 'plan2.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (change, seen = []) => (repo, a) => {
    const cmd = a.join(' ')
    seen.push(cmd)
    if (cmd === change && a[0] === 'diff') throw Object.assign(new Error('dirty'), { status: 1 })
    return cmd === change ? ' \0' : ({ 'branch --show-current': 'main', 'rev-parse HEAD': sha(1), 'status --porcelain': ' M a.cs' })[cmd]
  }
  const dirty = fakeGit('diff --quiet --ignore-submodules=none HEAD')
  const o = { kit: kitDir, plan, task: '1,2', repo: TMP, workDir: path.join(TMP, 'work2'), globalConstraints: 'TDD.' }
  assert.throws(() => build(Object.assign({}, o, { kit: TMP }), dirty), /has no sdd-kit.json/)
  assert.throws(() => build(Object.assign({}, o, { globalConstraints: undefined }), dirty), /no global constraints/)
  try {
    build(Object.assign({}, o, { task: '9' }), dirty)
    assert.fail('no throw')
  } catch (e) {
    assert.equal(e.exitCode, 3)
  }
  const r = build(o, dirty)
  assert.equal(r.tasks.length, 2)
  assert.ok(r.warnings.some((w) => /not clean/.test(w)) && r.warnings.some((w) => /only task 1 can launch/.test(w)))
  assert.equal(r.budget, 'lean')
  const checks = ['update-index -q --refresh', 'diff --quiet --ignore-submodules=none HEAD', 'diff --cached --quiet --ignore-submodules=none', 'ls-files -u -z', 'ls-files --others --exclude-standard -z']
  for (const cmd of checks.slice(2)) assert.ok(build(o, fakeGit(cmd)).warnings.some((w) => /not clean/.test(w)), cmd)
  const seen = []
  assert.ok(!build(o, fakeGit('', seen)).warnings.some((w) => /not clean/.test(w)))
  assert.deepEqual(seen.filter((c) => checks.includes(c)), checks)
  // A refresh that fails (another git holds index.lock) does not fail the build.
  const locked = (r, a) => { if (a[0] === 'update-index') throw Object.assign(new Error('index.lock'), { status: 128 }); return fakeGit('')(r, a) }
  assert.ok(!build(o, locked).warnings.some((w) => /not clean/.test(w)))
})

scenario('build: two plans with one file name, two clones with one folder name, and two labels never share work files', () => {
  const kitDir = path.join(TMP, 'kit-iso')
  install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kitDir })
  const home = path.join(TMP, 'home-iso')
  const fakeGit = (repo, a) => ({ 'branch --show-current': 'feat/x', 'rev-parse HEAD': sha(5), 'status --porcelain': '' })[a.join(' ')]
  const planA = path.join(TMP, 'iso', 'a', 'plan.md')
  const planB = path.join(TMP, 'iso', 'b', 'plan.md')
  for (const [p, t] of [[planA, PLAN], [planB, PLAN.replace('First thing', 'Other thing')]]) {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, t)
  }
  const repo = path.join(TMP, 'iso', 'one', 'app')
  const o = { kit: kitDir, sddHome: home, plan: planA, task: '1', repo }
  const a = build(o, fakeGit).tasks[0]
  // a second plan named plan.md in the same repo: its own folder, not a refusal
  const b = build(Object.assign({}, o, { plan: planB }), fakeGit).tasks[0]
  assert.notEqual(a.args.workDir, b.args.workDir)
  assert.ok(/\/runs\/app\/plan-[0-9a-f]{8}$/.test(a.args.workDir), a.args.workDir)
  // a second clone with the same folder name
  const c = build(Object.assign({}, o, { repo: path.join(TMP, 'iso', 'two', 'app') }), fakeGit).tasks[0]
  assert.notEqual(c.args.workDir, a.args.workDir)
  // the same plan and repo again is the same run's folder (a resume)
  assert.equal(build(o, fakeGit).tasks[0].status, 'unchanged')
  // --label isolates a run in one work folder: the plan changed, another label runs beside the first
  const wd = path.join(TMP, 'iso-work')
  const lo = Object.assign({}, o, { workDir: wd, label: 'x' })
  const x = build(lo, fakeGit).tasks[0]
  fs.writeFileSync(planA, PLAN.replace('First thing', 'Edited thing'))
  assert.throws(() => build(lo, fakeGit), (e) => /another --label/.test(e.message) && /--force/.test(e.message) && /label "x"/.test(e.message))
  const y = build(Object.assign({}, lo, { label: 'y' }), fakeGit).tasks[0]
  for (const k of ['briefPath', 'reportPath', 'runLabel']) assert.notEqual(x.args[k], y.args[k], k)
  assert.ok(x.args.briefPath.endsWith('/x-t1-brief.md') && x.args.reportPath.endsWith('/x-t1-report.md'))
  assert.ok(fs.readFileSync(x.briefPath, 'utf8').includes('First thing'))
  assert.ok(fs.readFileSync(y.briefPath, 'utf8').includes('Edited thing'))
})

scenario("review files: named by the run label; fixers and rulers are pointed at this run's review files only", async () => {
  const git = new Git()
  const resp = responder(git, {
    implementer: (p, g) => {
      const c = g.commit()
      return { status: 'DONE_WITH_CONCERNS', commits: [c], head: g.head, testSummary: 'x', concerns: [{ kind: 'correctness', text: 'unsure' }], questions: [] }
    },
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
    're-review-r1': () => ({ verdicts: [{ id: 'quality:Q1', verdict: 'NOT ADDRESSED', evidence: 'a:1' }], newFindings: [], outOfScope: [] }),
  })
  const { res, find } = await run(task, baseArgs({ budget: 'strict' }), resp)
  assert.equal(res.status, 'complete')
  const reviewFile = /[\w*.-]*review[\w*.-]*\.md/
  // before this run's review exists, an earlier run's review files are no one's input
  for (const l of ['ruler-concerns', 'fixer-pre']) assert.ok(!reviewFile.test(find(l).prompt), `${l}: ${(find(l).prompt.match(reviewFile) || [])[0]}`)
  assert.ok(find('review').prompt.includes('Write your full review to C:/w/p-t7-review.md'))
  assert.ok(find('re-review-r1').prompt.includes('re-review to C:/w/p-t7-re-review-1.md'))
  assert.ok(find('fixer-r1').prompt.includes('C:/w/p-t7-review.md') && !find('fixer-r1').prompt.includes('re-review-1.md'))
  assert.ok(find('fixer-r2').prompt.includes('C:/w/p-t7-review.md, C:/w/p-t7-re-review-1.md'))
  for (const l of ['fixer-r1', 'fixer-r2']) assert.ok(!/review\*|task-7-(re-)?review/.test(find(l).prompt), l)
})

// centimanus#83 (mambo w3): Task 9 changed build.json's shape, Task 10's reviewer saw that preflight.mjs
// still read the old one, called it "already broken at the base" in prose, and only a minor reached
// deferredMinors. A break the branch caused is fixed here; one older than the wave is parked.
const WAVE_BASE = sha(50)
scenario('origin: a serious finding outside the task diff, caused since the wave base, is fixed here; an older one parks; neither is a deferred minor', async () => {
  const git = new Git()
  const { res, find } = await run(task, baseArgs({ waveBase: WAVE_BASE }), responder(git, {
    review: () => ({
      verdict: 'fail',
      findings: [
        finding('C1', { kind: 'critic', file: 'scripts/deploy/preflight.mjs', line: '51-57', summary: 'preflight reads the old per-series map needs', origin: 'branch' }),
        finding('C2', { kind: 'critic', severity: 'critical', file: 'scripts/ci/old.mjs', summary: 'deploy path broken before the wave', origin: 'older' }),
        finding('Q1', { severity: 'minor', summary: 'fixture gap' }),
      ],
      cannotVerify: [],
    }),
  }))
  assert.equal(res.status, 'parked')
  assert.deepEqual(res.parked.map((f) => f.id), ['critic:C2'])
  assert.ok(find('fixer-r1').prompt.includes('[critic:C1]') && !find('fixer-r1').prompt.includes('critic:C2'))
  assert.equal(res.deferredMinors.length, 1)
  assert.ok(/^quality:Q1 /.test(res.deferredMinors[0]))
  const rp = find('review').prompt
  assert.ok(rp.includes(`this wave started at ${WAVE_BASE}`) && rp.includes(`git log ${WAVE_BASE}..`))
  assert.ok(rp.includes('never leave it only in the prose of your review file'))
  assert.ok(find('review').opts.schema.properties.findings.items.required.includes('origin'))
  // without waveBase the task's own base is the wave base
  const solo = await run(task, baseArgs(), responder(new Git()))
  assert.ok(solo.find('review').prompt.includes(`the branch base for this run is ${BASE}`))
  await assert.rejects(run(task, baseArgs({ waveBase: 'abc' }), responder(new Git())), /waveBase must be a full 40-hex sha/)
})

scenario('origin: the re-review outOfScope follows the same rule: a branch break opens, an older one parks, only a minor defers', async () => {
  const git = new Git()
  const oos = (severity, origin, summary) => ({ severity, origin, file: 'scripts/x.mjs', line: '4', summary, fix: 'match the new shape' })
  const { res, find } = await run(task, baseArgs({ waveBase: WAVE_BASE, maxRounds: 2 }), responder(git, {
    review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }),
    're-review-r1': () => ({
      verdicts: [{ id: 'quality:Q1', verdict: 'ADDRESSED', evidence: 'a:1' }],
      newFindings: [finding('N1', { origin: 'older' })].map(({ kind, ...f }) => f),
      outOfScope: [oos('important', 'branch', 'reader still expects the old shape'), oos('critical', 'older', 'ancient deploy break'), oos('minor', 'task', 'naming nit')],
    }),
  }))
  assert.equal(res.status, 'parked')
  assert.deepEqual(res.parked.map((f) => f.id).sort(), ['r1:N1', 'r1:O2'])
  assert.ok(find('fixer-r2').prompt.includes('[r1:O1]') && find('fixer-r2').prompt.includes('reader still expects the old shape'))
  assert.deepEqual(res.deferredMinors, ['r1 out of scope: scripts/x.mjs:4 naming nit'])
  assert.ok(find('re-review-r1').prompt.includes(`this wave started at ${WAVE_BASE}`))
  assert.ok(!find('re-review-r1').prompt.includes('they do not block'))
})

scenario('deferred minors: ordered by kind, with a count line first in the ledger', async () => {
  const git = new Git()
  const { res } = await run(task, baseArgs(), responder(git, {
    implementer: (p, g) => ({ status: 'DONE', commits: [g.commit()], head: g.head, testSummary: '3/3', concerns: [{ kind: 'observation', text: 'slow test' }], questions: [] }),
    review: () => ({ verdict: 'pass', findings: [finding('Q1', { severity: 'minor' }), finding('S1', { severity: 'minor', kind: 'spec' }), finding('C1', { severity: 'minor', kind: 'critic' })], cannotVerify: [] }),
  }))
  assert.equal(res.status, 'complete')
  assert.deepEqual(res.deferredMinors.map((m) => m.split(' ')[0]), ['critic:C1', 'spec:S1', 'quality:Q1', 'implementer'])
  const ll = res.ledgerLines
  const count = ll.findIndex((l) => l.includes('deferred: 4 (3 review minors, 1 observation)'))
  assert.ok(count >= 0 && count < ll.findIndex((l) => l.includes('minor (deferred)')))
  assert.ok(ll.findIndex((l) => l.includes('critic:C1')) < ll.findIndex((l) => l.includes('quality:Q1')))
})

scenario('readers: the implementer greps for readers of what it changes; the reviewer checks them', async () => {
  const { find } = await run(task, baseArgs(), responder(new Git()))
  const ip = find('implementer').prompt
  assert.ok(ip.includes('git grep') && ip.includes('under "Readers" in your report') && ip.includes('a correctness concern, never an observation'))
  assert.ok(find('review').prompt.includes('Readers: for each shape'))
})

// ---------- sdd-wave ----------
const fwdp = (p) => String(p).replace(/\\/g, '/')
const STUB_SRC = fs.readFileSync(path.join(KIT, 'smoke', 'sdd-task-stub.js'), 'utf8')
const stub = await loadText(STUB_SRC)
const waveArgs = (extra = {}) =>
  Object.assign(
    {
      wave: 'w1',
      repoDir: 'C:\\repo',
      branch: 'feat/w',
      base: BASE,
      workDir: 'C:/w',
      scratchRoot: 'C:/w/scratch',
      tasks: [
        { task: 1, title: 'First', briefPath: 'C:/w/task-1-brief.md' },
        { task: 2, title: 'Second', briefPath: 'C:/w/task-2-brief.md' },
      ],
    },
    extra,
  )
// Plays the runtime's nested workflow(): scriptPath -> module; records each call.
function nest(map, seen = []) {
  return async (ref, a, h) => {
    const key = typeof ref === 'string' ? ref : ref.scriptPath
    seen.push({ path: key, args: structuredClone(a) })
    const m = map[key]
    if (!m) throw new Error(`Workflow script file not found: ${key}`)
    return m.default(h.agent, h.parallel, () => {}, h.log, a, null)
  }
}
const KITDIR = 'C:/kits/ts-pnpm/workflows'
const none = () => responder(new Git())

const inherited = ['constructor', 'toString', '__proto__', 'hasOwnProperty']
scenario('task and review: inherited names are not stop points', async () => {
  const r = await mod('branch-review.js')
  for (const at of inherited) {
    const answers = [{ at, text: 'retry' }]
    await assert.rejects(run(task, baseArgs({ answers }), none()), /is not a stop point/, at)
    await assert.rejects(run(r, reviewArgs({ answers }), none()), /is not a stop point/, at)
  }
})

scenario('inherited profile keys cannot supply budgets, tiers or defaults', async () => {
  const r = await mod('branch-review.js')
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const profile = { ...TS, ['__proto__']: { noRemote: 'bad' } }
  for (const [m, args] of [[task, baseArgs], [r, reviewArgs]]) {
    await assert.rejects(run(m, args({ budget: 'constructor' }), none()), /budget must be one of/)
    await assert.rejects(run(m, args({ tier: '__proto__' }), none()), /is not in profile.tiers/)
    await run(m, args({ profile }), responder(atHead()))
  }
  await assert.rejects(run(w, waveArgs({ tier: '__proto__' }), none()), /is not in profile.tiers/)
  await run(w, waveArgs({ profile, tasks: waveArgs().tasks.slice(0, 1) }), none(), { workflow: nest({ [`${KITDIR}/sdd-task.js`]: stub }) })
})

scenario('stop point parity: direct task and one-task wave', async () => {
  const w = await mod('sdd-wave.js')
  const sddTaskPath = 'C:/k/sdd-task.js'
  const tasks = waveArgs().tasks.slice(0, 1)
  const valid = [
    'implementer', 'committer', 'ruler-concerns', 'fixer-pre', 'review', 'ruler-review', 'fixer-r1', 'fixer-r12',
    'gate-0', 'gate-r1', 'gate-r12', 'budget', 'precondition', 'precondition:implementer', 'precondition:checker',
    'precondition:ruler-review', 'precondition:verifyHead', 'precondition:gate-0', 'precondition:gate-r1', 'precondition:gate-r12',
  ]
  const invalid = ['fixer-r0', 'fixer-r01', 'gate-r0', 'gate-r01', 'precondition:gate-r0', 'precondition:review', 'precondition:committer', '', ...inherited, 'unknown']
  async function check(at, commit, error) {
    const answers = [{ at, text: 'retry' }]
    const resp = responder(new Git(), { implementer: () => seatWork([]), 'committer-check': () => ({ head: BASE, treeClean: true, dirtyFiles: [] }) })
    const results = await Promise.allSettled([
      run(task, baseArgs({ answers, commit }), resp),
      run(w, waveArgs({ tasks, sddTaskPath, answers: { 1: answers }, commit }), none(), { workflow: nest({ [sddTaskPath]: stub }) }),
    ])
    assert.deepEqual(results.map((r) => r.status), error ? ['rejected', 'rejected'] : ['fulfilled', 'fulfilled'], JSON.stringify({ at, commit }))
    if (error) for (const r of results) assert.match(r.reason.message, error, at)
  }
  for (const at of valid) await check(at, 'controller')
  for (const at of invalid) await check(at, 'controller', /is not a stop point/)
  await check('committer', 'implementer', /needs commit "controller"/)
})

scenario('wave: inherited answer names are task ids', async () => {
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const t = await stampedMod('sdd-task.js', TS, KITDIR)
  const a = waveArgs()
  a.tasks[0].task = 'constructor'
  a.tasks[1].task = 'toString'
  const seen = []
  const { res } = await run(w, a, none(), { workflow: nest({ [`${KITDIR}/sdd-task.js`]: t }, seen) })
  assert.equal(res.status, 'complete', res.stop?.problem)
  assert.deepEqual(seen.map((s) => s.args.answers), [undefined, undefined])
  a.answers = { constructor: [{ at: 'implementer', text: 'use table B' }] }
  await run(w, a, none(), { workflow: nest({ [`${KITDIR}/sdd-task.js`]: t }, seen) })
  assert.deepEqual(seen[2].args.answers, a.answers.constructor)
})

scenario('wave: validate overrides before task one', async () => {
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const seen = []
  const nested = { workflow: nest({ [`${KITDIR}/sdd-task.js`]: stub }, seen) }
  for (const timeoutMin of [0, 1441, 1.5, '20']) {
    const a = waveArgs({ timeoutMin })
    for (const t of a.tasks) t.timeoutMin = 1
    await assert.rejects(run(w, a, none(), nested), /wave.timeoutMin/)
    a.timeoutMin = 1440
    a.tasks[1].timeoutMin = timeoutMin
    await assert.rejects(run(w, a, none(), nested), /tasks\[1\]\.timeoutMin/)
  }
  for (const over of [{ commit: 'other' }, { tier: 'unknown' }, { budget: 'cheap' }, { criticFocus: ' ' }, { implemented: {} }, { implemented: { head: BASE }, commit: 'none' }, { roles: { gate: { model: 'bad' } } }, { roles: { reviewer: { effort: 'bad' } } }, { roles: { verifyHead: { model: 'opus' } } }]) {
    const a = waveArgs()
    Object.assign(a.tasks[1], over)
    await assert.rejects(run(w, a, none(), nested), /tasks\[1\]/)
  }
  for (const answers of [[], [{ at: 'bad', text: 'x' }], [{ at: 'review' }], [{ at: 'review', decisions: [{}] }]]) {
    await assert.rejects(run(w, waveArgs({ answers: { 2: answers } }), none(), nested), /answers\["2"\]/)
  }
  assert.equal(seen.length, 0)
})

scenario('wave: tasks run in order through the stamped absolute sdd-task path; bases from git; the flow reaches task 2', async () => {
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const t = await stampedMod('sdd-task.js', TS, KITDIR)
  const git = new Git()
  const seen = []
  const resp = responder(git, {
    review: (p) => (p.includes('Task 1: First') ? { verdict: 'fail', findings: [finding('Q1', { planMandated: true })], cannotVerify: [] } : { verdict: 'pass', findings: [], cannotVerify: [] }),
    'ruler-review': (p, g) => ({ rulings: [{ item: 'quality:Q1', decision: 'stands', reason: 'the plan wins here', costIfWrong: 'low', carryForward: ['keep the cache key stable'] }], head: g.head, treeClean: true, dirtyFiles: [] }),
  })
  const { res, labels, calls } = await run(w, waveArgs(), resp, { workflow: nest({ [`${KITDIR}/sdd-task.js`]: t }, seen) })
  assert.equal(res.status, 'complete')
  assert.deepEqual(seen.map((s) => s.path), [`${KITDIR}/sdd-task.js`, `${KITDIR}/sdd-task.js`])
  assert.ok(labels.includes('verify-head-t1') && !labels.includes('verify-head-t2'))
  const t1head = res.tasks[0].head
  assert.equal(seen[1].args.base, t1head)
  assert.equal(seen[0].args.runLabel, 'w1-t1')
  assert.equal(seen[0].args.reportPath, 'C:/w/w1-t1-report.md')
  const impl2 = calls.filter((c) => c.label === 'implementer')[1].prompt
  assert.ok(impl2.includes('Earlier in this wave') && impl2.includes('keep the cache key stable') && impl2.includes('T1/quality:Q1'))
  assert.equal(res.totals.agents, calls.length)
  assert.equal(res.head, git.head)
  assert.ok(res.ledgerLines.at(-1).startsWith('- Wave w1: complete'))
  assert.ok(res.ledgerLines.some((l) => l.startsWith('- Task 1: Ruling')))
  // centimanus#83: every task knows the wave's base, so an earlier task's change is not "pre-existing"
  assert.deepEqual(seen.map((s) => s.args.waveBase), [BASE, BASE])
  assert.notEqual(seen[1].args.base, BASE)
  const rv2 = calls.filter((c) => c.label === 'review')[1].prompt
  assert.ok(rv2.includes(`this wave started at ${BASE}`) && rv2.includes(`this task's base is ${seen[1].args.base}`))
})

scenario('wave: a relative sddTaskPath throws before any agent; an unstamped wave needs an absolute one', async () => {
  const w = await mod('sdd-wave.js')
  await assert.rejects(run(w, waveArgs({ sddTaskPath: 'tare/sdd/workflows/sdd-task.js' }), none()), /sddTaskPath "tare\/sdd\/workflows\/sdd-task.js" is relative/)
  await assert.rejects(run(w, waveArgs({ sddTaskPath: './sdd-task.js' }), none()), /is relative/)
  await assert.rejects(run(w, waveArgs(), none()), /not stamped/)
  for (const p of ['C:\\k\\sdd-task.js', 'C:/k/sdd-task.js']) {
    const seen = []
    const { res } = await run(w, waveArgs({ sddTaskPath: p, tasks: [{ task: 1, title: 'One', briefPath: 'C:/w/b.md' }] }), none(), { workflow: nest({ 'C:/k/sdd-task.js': stub }, seen) })
    assert.equal(res.status, 'complete')
    assert.equal(seen[0].path, 'C:/k/sdd-task.js')
  }
  const bad = async (extra, re) => assert.rejects(run(w, waveArgs(Object.assign({ sddTaskPath: 'C:/k/sdd-task.js' }, extra)), none()), re)
  await bad({ base: 'abc123' }, /full 40-hex sha/)
  await bad({ wave: 'has space' }, /wave must be/)
  await bad({ tasks: [{ task: 1, title: 'a', briefPath: 'b' }, { task: 1, title: 'c', briefPath: 'd' }] }, /duplicate task 1/)
  await bad({ tasks: [{ task: 1, title: 'a', briefPath: 'b', base: BASE }] }, /tasks\[0\].base is set by the wave/)
  await bad({ answers: { 9: [{ at: 'implementer', text: 'x' }] } }, /answers for task 9/)
  await bad({ roles: { verifyHead: { model: 'fable' } } }, /not one of haiku, sonnet, opus/)
})

scenario('wave: a parked task parks the wave; no verifyHead; carried and ledger returned', async () => {
  const w = await mod('sdd-wave.js')
  const tasks = [{ task: 1, title: 'park it', briefPath: 'C:/w/b1.md' }, { task: 2, title: 'Two', briefPath: 'C:/w/b2.md' }]
  const { res, labels } = await run(w, waveArgs({ sddTaskPath: 'C:/k/sdd-task.js', tasks }), none(), { workflow: nest({ 'C:/k/sdd-task.js': stub }) })
  assert.equal(res.status, 'parked')
  assert.equal(res.stoppedTask, 1)
  assert.deepEqual(labels, [])
  assert.equal(res.tasks.length, 1)
  assert.ok(res.ledgerLines.at(-1).includes('stopped at Task 1 (parked'))
})

scenario('wave: commit passes from the wave and from a task to sdd-task', async () => {
  const w = await mod('sdd-wave.js')
  const child = { default: async (agent, parallel, phase, log, a) => ({ task: a.task, status: 'complete', base: a.base, head: a.base, commits: [], rounds: 0, rulings: [], carryForward: [], agents: 0, ledgerLines: [] }) }
  const git = new Git()
  const seen = []
  const args = waveArgs({ sddTaskPath: 'C:/k/sdd-task.js', commit: 'controller' })
  args.tasks[1].commit = 'none'
  const { res } = await run(w, args, responder(git), { workflow: nest({ 'C:/k/sdd-task.js': child }, seen) })
  assert.equal(res.status, 'complete')
  assert.deepEqual(seen.map((x) => x.args.commit), ['controller', 'none'])
})

scenario('wave: verifyHead between tasks sets the next base from git, never the child head; fix rulings stay in their task', async () => {
  const w = await mod('sdd-wave.js')
  const git = new Git()
  git.head = sha(42)
  const seen = []
  const { res, logs } = await run(w, waveArgs({ sddTaskPath: 'C:/k/sdd-task.js' }), responder(git), { workflow: nest({ 'C:/k/sdd-task.js': stub }, seen) })
  assert.equal(res.status, 'complete')
  assert.equal(seen[1].args.base, sha(42))
  assert.equal(res.tasks[0].head, `${BASE}-t1`)
  assert.ok(logs.some((l) => l.includes('differs from git; using git')))
  const carries = seen[1].args.carries
  assert.ok(carries.includes('stub precedent from 1') && carries.includes('obligation from task 1'))
  assert.ok(!carries.includes('settled in its own task'))
  assert.equal(res.carried.length, 4)
})

scenario('wave: a head that moved after a task finished stops the wave; the next base is never a commit no task made', async () => {
  const w = await mod('sdd-wave.js')
  const child = { default: async (agent, parallel, phase, log, a) => ({ task: a.task, status: 'complete', base: a.base, head: sha(50 + a.task), commits: [], rounds: 0, rulings: [], carryForward: [], agents: 0, ledgerLines: [] }) }
  const git = new Git()
  git.head = sha(42)
  const seen = []
  const { res } = await run(w, waveArgs({ sddTaskPath: 'C:/k/sdd-task.js' }), responder(git), { workflow: nest({ 'C:/k/sdd-task.js': child }, seen) })
  assert.equal(res.status, 'stopped')
  assert.equal(res.stop.stopPoint, 'precondition:verifyHead')
  assert.ok(/another session/.test(res.stop.problem) && res.stop.problem.includes(sha(42)), res.stop.problem)
  assert.equal(seen.length, 1)
  // git agrees with the task's head: the wave goes on from it
  git.head = sha(51)
  const seen2 = []
  const ok = await run(w, waveArgs({ sddTaskPath: 'C:/k/sdd-task.js' }), responder(git), { workflow: nest({ 'C:/k/sdd-task.js': child }, seen2) })
  assert.equal(ok.res.status, 'complete')
  assert.equal(seen2[1].args.base, sha(51))
})

scenario('wave: a bad verifyHead read between tasks stops at precondition:verifyHead', async () => {
  const w = await mod('sdd-wave.js')
  const resp = responder(new Git(), { 'verify-head-t1': () => ({ revParse: `${sha(42)}\n`, catFile: 'MISSING\n' }) })
  const seen = []
  const { res } = await run(w, waveArgs({ sddTaskPath: 'C:/k/sdd-task.js' }), resp, { workflow: nest({ 'C:/k/sdd-task.js': stub }, seen) })
  assert.equal(res.status, 'stopped')
  assert.equal(res.stop.stopPoint, 'precondition:verifyHead')
  assert.equal(seen.length, 1)
  assert.ok(res.carried.some((l) => l.includes('obligation from task 1')))
  assert.ok(res.ledgerLines.some((l) => l.includes('complete, but the wave stopped')))
})

scenario('wave: a child that throws is a stopped task; a user abort rethrows', async () => {
  const w = await mod('sdd-wave.js')
  const a = waveArgs({ sddTaskPath: 'C:/k/sdd-task.js' })
  const missing = await run(w, a, none(), { workflow: nest({}) })
  assert.equal(missing.res.status, 'stopped')
  assert.ok(missing.res.stop.problem.includes('sdd-task threw: Workflow script file not found'))
  const argErr = await run(w, a, none(), { workflow: async () => { throw new Error('sdd-task: budget must be one of lean, standard, strict, got "cheap"') } })
  assert.equal(argErr.res.status, 'stopped')
  assert.ok(argErr.res.stop.problem.includes('budget must be one of'))
  await assert.rejects(run(w, a, none(), { workflow: async () => { throw new Error('Workflow aborted by the user') } }), /aborted/)
})

scenario('wave: answers reach only their task; a resume replays the first task from cache', async () => {
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const t = await stampedMod('sdd-task.js', TS, KITDIR)
  const git = new Git()
  const cache = new Map()
  let first = true
  const resp = responder(git, {
    implementer: (p, g) => {
      const c = g.commit()
      const stuck = first && p.includes('Task 2: Second')
      return { status: stuck ? 'NEEDS_CONTEXT' : 'DONE', commits: [c], head: g.head, testSummary: 'x', concerns: [], questions: stuck ? ['which table?'] : [] }
    },
  })
  const nested = { workflow: nest({ [`${KITDIR}/sdd-task.js`]: t }), cache, git }
  const a = await run(w, waveArgs(), resp, nested)
  assert.equal(a.res.status, 'stopped')
  assert.equal(a.res.stoppedTask, 2)
  assert.equal(a.res.stop.stopped, 'implementer')
  first = false
  const b = await run(w, waveArgs({ answers: { 2: [{ at: 'implementer', text: 'use table B' }] } }), resp, nested)
  assert.equal(b.res.status, 'complete', JSON.stringify(b.res.stop) + b.labels.join(","))
  const fresh = b.calls.filter((c) => !c.cached).map((c) => c.label)
  assert.equal(fresh[0], 'implementer-continue')
  assert.ok(b.find('implementer-continue').prompt.includes('use table B'))
  assert.ok(b.calls.filter((c) => c.prompt.includes('Task 1: First')).every((c) => c.cached && !c.prompt.includes('use table B')))
})

scenario('wave: wave defaults fill task gaps, a task value wins, roles merge per role, profile passes down', async () => {
  const w = await mod('sdd-wave.js')
  const seen = []
  const tasks = [{ task: 1, title: 'One', briefPath: 'C:/w/b1.md', budget: 'strict', roles: { reviewer: { effort: 'low' } } }]
  const roles = { reviewer: { model: 'opus', effort: 'high' }, implementer: { model: 'sonnet', effort: 'low' } }
  await run(w, waveArgs({ sddTaskPath: 'C:/k/sdd-task.js', tasks, budget: 'lean', maxAgents: 9, roles, profile: { name: 'x', verify: { all: 'make' } }, globalConstraints: 'TDD.' }), none(), { workflow: nest({ 'C:/k/sdd-task.js': stub }, seen) })
  const c = seen[0].args
  assert.equal(c.budget, 'strict')
  assert.equal(c.maxAgents, 9)
  assert.deepEqual(c.roles, { reviewer: { model: 'opus', effort: 'low' }, implementer: { model: 'sonnet', effort: 'low' } })
  assert.deepEqual(c.profile, { name: 'x', verify: { all: 'make' } })
  assert.equal(c.globalConstraints, 'TDD.')
  assert.ok(!('carries' in c) && !('answers' in c) && !('tier' in c))
})

scenario('wave: maxAgents caps each task, not the wave: two tasks at maxAgents 4 run 9 agents', async () => {
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const t = await stampedMod('sdd-task.js', TS, KITDIR)
  const { res, calls } = await run(w, waveArgs({ maxAgents: 4 }), responder(new Git()), { workflow: nest({ [`${KITDIR}/sdd-task.js`]: t }) })
  assert.equal(res.status, 'complete')
  assert.deepEqual(res.tasks.map((x) => x.agents), [4, 4])
  assert.equal(calls.length, 9) // the documented worst case: tasks x maxAgents + one verifyHead per boundary
  assert.equal(res.totals.agents, 9)
})

scenario('wave: dotnet profile: the git read between tasks is PowerShell, no coupling', async () => {
  const w = await stampedMod('sdd-wave.js', DOTNET, 'C:/kits/dotnet/workflows')
  const { res, find } = await run(w, waveArgs(), none(), { workflow: nest({ 'C:/kits/dotnet/workflows/sdd-task.js': stub }), forbid: COUPLING.concat([/Git Bash/, /mkdir -p/]) })
  assert.equal(res.status, 'complete')
  assert.ok(find('verify-head-t1').prompt.includes('$LASTEXITCODE'))
  assert.ok(find('verify-head-t1').prompt.includes('Shell') || find('verify-head-t1').prompt.includes('PowerShell'))
})

// ---------- branch-review ----------
const HEAD = sha(9)
const reviewArgs = (extra = {}) =>
  Object.assign({ base: BASE, head: HEAD, repoDir: 'C:\\repo', branch: 'feat/x', workDir: 'C:/w', scratchRoot: 'C:/w/scratch', runLabel: 'feat-x', planPath: 'C:/repo/docs/plan.md', profile: TS }, extra)
const atHead = () => {
  const g = new Git()
  g.head = HEAD
  return g
}
const fixesWith = (...fs) => (p, g) => ({ verdict: 'fixes', reviewedSha: g.head, preconditionFailed: '', findings: fs, answers: [], declined: [], artifactWritten: false })

scenario('review: approve with no artifact configured: reviewer and verify-head only; a claimed artifact is ignored', async () => {
  const r = await mod('branch-review.js')
  const resp = responder(atHead(), { reviewer: (p, g) => ({ verdict: 'approve', reviewedSha: g.head, preconditionFailed: '', findings: [bfinding('M1', { severity: 'minor' })], answers: [], declined: [], artifactWritten: true }) })
  const { res, labels, find } = await run(r, reviewArgs(), resp)
  assert.deepEqual(labels, ['reviewer', 'verify-head-review'])
  assert.equal(res.verdict, 'approve')
  assert.equal(res.reviewedSha, HEAD)
  assert.equal(res.artifactWritten, false)
  assert.equal(res.artifactPath, null)
  assert.equal(res.residual.length, 1)
  const p = find('reviewer').prompt
  assert.ok(p.includes('write no artifact file') && p.includes('pnpm lint, pnpm typecheck and pnpm coverage') && p.includes('No spec given'))
  assert.ok(p.includes('```bash') && p.includes('git diff -U10'))
  assert.equal(find('reviewer').model + '/' + find('reviewer').effort, 'opus/medium')
})

// centimanus#83: a deploy break filed as a deferred minor before 1.7.9 must not be excused again here.
scenario('review: a deferred minor that breaks a deploy, build or data path is raised at its real severity', async () => {
  const r = await mod('branch-review.js')
  const { find } = await run(r, reviewArgs({ ledgerPath: 'C:/w/ledger.md' }), responder(atHead()))
  const p = find('reviewer').prompt
  assert.ok(p.includes('"minor (deferred):"') && p.includes('a deferred item that breaks a deploy, a build or a data path is a new finding at its real severity'))
  assert.ok(p.includes('whatever the ledger called it'))
})

scenario('review: artifact from profile.review.artifactDir: the path comes from the branch; bad paths throw', async () => {
  const r = await mod('branch-review.js')
  const profile = Object.assign({}, TS, { review: { artifactDir: 'docs/reviews' } })
  const resp = responder(atHead(), { reviewer: (p, g) => ({ verdict: 'approve', reviewedSha: g.head, preconditionFailed: '', findings: [], answers: [], declined: [], artifactWritten: true }) })
  const { res, find } = await run(r, reviewArgs({ profile, branch: 'feat/p0-x', pr: 32 }), resp)
  assert.equal(res.artifactPath, 'docs/reviews/feat-p0-x.md')
  assert.equal(res.artifactWritten, true)
  const p = find('reviewer').prompt
  assert.ok(p.includes('C:/repo/docs/reviews/feat-p0-x.md') && p.includes('reviewer: "opus"') && p.includes('branch feat/p0-x (PR 32)'))
  await assert.rejects(run(r, reviewArgs({ profile, branch: 'feat/../x' }), none()), /not a plain branch name/)
  await assert.rejects(run(r, reviewArgs({ artifactPath: '../x.md' }), none()), /plain repo-relative path/)
  await assert.rejects(run(r, reviewArgs({ artifactPath: 'C:/x.md' }), none()), /plain repo-relative path/)
})

scenario('branch-review forwards fixer concerns and blocks unresolved or unfinished work', async () => {
  const r = await mod('branch-review.js')
  const play = (concern, resolve = false) => run(r, reviewArgs({ timeoutMin: 40, artifactPath: 'docs/r.md' }), responder(atHead(), {
    reviewer: fixesWith(bfinding('Q1')),
    fixer: (p, g) => ({ status: 'DONE_WITH_CONCERNS', commits: [g.commit()], head: g.head, testSummary: 'ok', concerns: [concern], questions: [] }),
    're-reviewer': (p, g) => ({
      verdict: 'approve', reviewedSha: g.head, artifactWritten: true, acceptedStands: [], newFindings: [],
      verdicts: (resolve ? itemIds(p) : ['Q1']).map((id) => ({ id, verdict: 'ADDRESSED', evidence: 'a.ts:1' })),
    }),
  }))
  const doubt = { kind: 'correctness', text: 'race on close', unfinished: false }
  for (const c of [doubt, { kind: 'observation', text: 'unfinished migration', unfinished: false }, { kind: 'observation', text: 'check B outstanding', unfinished: true }]) {
    const b = await play(c, c !== doubt)
    assert.equal(b.res.verdict, 'fixes')
    assert.ok(!b.res.artifactWritten && b.res.strayArtifact)
    assert.ok(b.find('re-reviewer').prompt.includes(c.text))
    assert.deepEqual(b.res.concerns, [c])
    assert.ok(b.res.residual.some((f) => f.severity === 'important' && f.summary.includes(c.text)))
  }
  assert.equal((await play(doubt, true)).res.verdict, 'approve')
  const note = await play({ kind: 'observation', text: 'minor naming nit', unfinished: false })
  assert.equal(note.res.verdict, 'approve')
  assert.ok(note.find('re-reviewer').prompt.includes('minor naming nit'))
})

scenario('review: one fix pass: fixer, progress, verify-head-fix, re-reviewer; profile commands and guards in the prompts', async () => {
  const r = await mod('branch-review.js')
  const git = atHead()
  const { res, labels, find } = await run(r, reviewArgs(), responder(git, { reviewer: fixesWith(bfinding('Q1')) }))
  assert.deepEqual(labels, ['reviewer', 'verify-head-review', 'fixer', 'progress', 'verify-head-fix', 're-reviewer'])
  assert.equal(res.verdict, 'approve')
  assert.equal(res.reviewedSha, git.head)
  assert.notEqual(res.reviewedSha, HEAD)
  const fx = find('fixer').prompt
  assert.ok(fx.includes('pnpm lint, pnpm typecheck and pnpm coverage once each') && fx.includes('biome.json') && fx.includes('pnpm exec biome check --write'))
  const pc = find('progress').prompt
  assert.ok(pc.includes('.skip(') && pc.includes('run pnpm test once') && pc.includes('vitest') && pc.includes('biome-ignore'))
  assert.ok(find('re-reviewer').prompt.includes(`${HEAD}..${git.head}`))
})

scenario('review: a critical ruled stands escalates; answered decisions settle it and the review replays from cache', async () => {
  const r = await mod('branch-review.js')
  const git = atHead()
  const cache = new Map()
  const resp = responder(git, {
    reviewer: fixesWith(bfinding('C1', { severity: 'critical', planMandated: true })),
    ruler: () => ({ rulings: [{ item: 'C1', decision: 'stands', reason: 'plan says so', costIfWrong: 'high' }] }),
  })
  const a = await run(r, reviewArgs(), resp, { cache, git })
  assert.equal(a.res.stopped, 'ruler')
  assert.equal(a.res.escalated[0].decision, 'escalate')
  assert.ok(a.find('ruler').prompt.includes('A Critical finding may be ruled fix or escalate, never stands'))
  const b = await run(r, reviewArgs({ answers: [{ at: 'ruler', text: 'fix it narrowly', decisions: [{ item: 'C1', decision: 'fix', reason: 'r', fixInstruction: 'narrow the check' }] }] }), resp, { cache, git })
  assert.equal(b.res.verdict, 'approve')
  assert.deepEqual(b.calls.filter((c) => c.cached).map((c) => c.label), ['reviewer', 'verify-head-review'])
  assert.ok(!b.labels.includes('ruler'))
  assert.ok(b.find('fixer').prompt.includes('narrow the check') && b.find('fixer').prompt.includes('fix it narrowly'))
})

scenario('review: minor findings alone stop at minorsOnly with no fix pass', async () => {
  const r = await mod('branch-review.js')
  const { res, labels } = await run(r, reviewArgs(), responder(atHead(), { reviewer: fixesWith(bfinding('M1', { severity: 'minor' })) }))
  assert.equal(res.stopped, 'minorsOnly')
  assert.deepEqual(labels, ['reviewer', 'verify-head-review'])
})

scenario('review: the fast path runs one reviewer over every slice file at the strictest role', async () => {
  const r = await mod('branch-review.js')
  const slices = [{ tier: 'gate', files: ['src/a.ts'] }, { tier: 'critical', files: ['src/b.ts'] }]
  const { res, labels, find } = await run(r, reviewArgs({ slices, reviewedLines: 10, artifactPath: 'docs/r.md' }), responder(atHead()))
  assert.deepEqual(labels, ['reviewer', 'verify-head-review'])
  const p = find('reviewer').prompt
  assert.ok(p.includes('Small-diff fast path') && p.includes('mode: "fast"') && p.includes('* src/a.ts') && p.includes('* src/b.ts'))
  assert.equal(find('reviewer').effort, 'high')
  assert.equal(res.verdict, 'approve')
})

scenario('review: slices run in order with their own roles; ids prefixed; only the last may write the artifact', async () => {
  const r = await mod('branch-review.js')
  const slices = [{ tier: 'gate', files: ['src/a.ts'] }, { tier: 'critical', files: ['src/b.ts'] }]
  const write = (p, g) => ({ verdict: 'approve', reviewedSha: g.head, preconditionFailed: '', findings: [], answers: [], declined: [], artifactWritten: true })
  const a = await run(r, reviewArgs({ slices, artifactPath: 'docs/r.md' }), responder(atHead(), { 'reviewer-critical': write }))
  assert.deepEqual(a.labels, ['reviewer-gate', 'reviewer-critical', 'verify-head-review'])
  assert.equal(a.find('reviewer-gate').model + '/' + a.find('reviewer-gate').effort, 'opus/medium')
  assert.equal(a.find('reviewer-critical').model + '/' + a.find('reviewer-critical').effort, 'opus/high')
  assert.ok(a.find('reviewer-gate').prompt.includes('Do not write the artifact') && a.find('reviewer-gate').prompt.includes('gate-tier risk'))
  assert.ok(a.find('reviewer-gate').prompt.includes('-- "src/a.ts"') && !a.find('reviewer-gate').prompt.includes('src/b.ts'))
  assert.equal(a.res.artifactWritten, true)
  const b = await run(r, reviewArgs({ slices, artifactPath: 'docs/r.md' }), responder(atHead(), { 'reviewer-gate': fixesWith(bfinding('Q1')) }))
  assert.equal(b.res.findings[0].id, 'gate:Q1')
  assert.ok(b.find('reviewer-critical').prompt.includes('gate fixes with 1 open'))
  assert.ok(b.labels.includes('fixer'))
})

scenario('review: a precondition stop, answered, re-runs the reviewer once as reviewer-retry', async () => {
  const r = await mod('branch-review.js')
  const git = atHead()
  const cache = new Map()
  let dirty = true
  const resp = responder(git, { 'reviewer*': (p, g) => ({ verdict: 'approve', reviewedSha: g.head, preconditionFailed: dirty ? 'tree dirty: a.ts' : '', findings: [], answers: [], declined: [], artifactWritten: false }) })
  const a = await run(r, reviewArgs(), resp, { cache, git })
  assert.equal(a.res.stopPoint, 'precondition:reviewer')
  dirty = false
  const b = await run(r, reviewArgs({ answers: [{ at: 'precondition:reviewer', text: 'cleaned the tree' }] }), resp, { cache, git })
  assert.deepEqual(b.labels, ['reviewer', 'reviewer-retry', 'verify-head-review'])
  assert.ok(b.calls[0].cached)
  assert.equal(b.res.verdict, 'approve')
})

scenario('review: shas come from git: a fabricated read stops; a reviewer sha that differs voids its artifact', async () => {
  const r = await mod('branch-review.js')
  const a = await run(r, reviewArgs(), responder(atHead(), { 'verify-head-review': () => ({ revParse: HEAD, catFile: 'MISSING', range: '' }) }))
  assert.equal(a.res.stopPoint, 'precondition:verifyHead')
  const resp = responder(atHead(), { reviewer: () => ({ verdict: 'approve', reviewedSha: sha(55), preconditionFailed: '', findings: [], answers: [], declined: [], artifactWritten: true }) })
  const b = await run(r, reviewArgs({ artifactPath: 'docs/r.md' }), resp)
  assert.equal(b.res.reviewedSha, HEAD)
  assert.equal(b.res.artifactWritten, false)
  assert.equal(b.res.strayArtifact, 'docs/r.md')
})

scenario('review: dotnet profile on PowerShell: no coupling and no gh in any prompt, every stage', async () => {
  const r = await mod('branch-review.js')
  const profile = Object.assign({}, DOTNET, { noRemote: ['git push', 'az repos pr'] })
  const resp = responder(atHead(), { reviewer: fixesWith(bfinding('Q1', { planMandated: true }), bfinding('M1', { severity: 'minor' })) })
  const { res, find } = await run(r, reviewArgs({ profile }), resp, { forbid: COUPLING.concat([/Git Bash/, /mkdir -p/, /\bgh\b/, /date \+%m/]) })
  assert.equal(res.verdict, 'approve')
  assert.ok(find('reviewer').prompt.includes('Out-File -Encoding utf8') && find('reviewer').prompt.includes('Get-Date -Format MM-dd-yy') === false)
  assert.ok(find('verify-head-review').prompt.includes('$LASTEXITCODE'))
  assert.ok(find('fixer').prompt.includes('dotnet format --verify-no-changes') && find('fixer').prompt.includes('Directory.Build.props'))
  assert.ok(find('progress').prompt.includes('[Fact(Skip') && find('progress').prompt.includes('run dotnet test --no-build once'))
  assert.ok(find('ruler').prompt.includes('Shell: PowerShell'))
})

scenario('review: argument and profile validation throws before any agent', async () => {
  const r = await mod('branch-review.js')
  const bad = (extra, re) => assert.rejects(run(r, reviewArgs(extra), none()), re)
  await bad({ branch: '' }, /required arg "branch"/)
  await bad({ planPath: undefined }, /"planPath" is missing/)
  const ctx = await run(r, reviewArgs({ planPath: undefined, contextPath: 'C:/w/ctx.md' }), responder(atHead()))
  assert.ok(ctx.find('reviewer').prompt.includes('Context excerpt'))
  await bad({ slices: [{ tier: 'gate', files: 'src/a.ts' }] }, /slices\[0\].files must be a list/)
  await bad({ slices: [{ tier: 'gate', files: [] }] }, /every slice has an empty files list/)
  await bad({ roles: { critic: { model: 'opus', effort: 'low' } } }, /unknown role "critic"/)
  await bad({ roles: { reviewer: { model: 'fable', effort: 'low' } } }, /not one of haiku, sonnet, opus/)
  await bad({ budget: 'cheap' }, /budget must be one of lean, standard, strict/)
  await bad({ tier: 'nope' }, /tier "nope" is not in profile.tiers/)
  await bad({ answers: [{ at: 'nowhere', text: 'x' }] }, /is not a stop point/)
  await bad({ profile: { trailer: 'T' } }, /profile.verify needs at least one command/)
})

// mambo w4: a public repo bans email addresses in history, and a reviewer flagged a seat's Co-Authored-By line. With no
// trailer set, every committing seat is told to add none: not the session reminder's, never a literal "undefined".
const NO_TRAILER = 'add no Co-Authored-By or other attribution line'
scenario('trailer: none set means no attribution line in any commit prompt; one set keeps the reminder rule', async () => {
  const bare = Object.assign({}, TS, { trailer: undefined })
  const lacks = (p, l) => {
    assert.ok(p.includes(NO_TRAILER), `${l} lacks the no-trailer rule`)
    assert.ok(!p.includes('system reminder gives') && !p.includes('then the trailer'), `${l} still asks for a trailer`)
  }
  const a = await run(task, baseArgs({ profile: bare }), responder(new Git(), { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }))
  for (const l of ['implementer', 'fixer-r1']) lacks(a.find(l).prompt, l)
  const c = await run(task, baseArgs({ profile: bare, commit: 'controller' }), responder(new Git(), {
    implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: '3/3', concerns: [], questions: [], files: ['src/a.ts'], commitMessage: 'feat(task-7): add the widget' }),
    committer: (p, g) => committed(g, ['src/a.ts'], { subject: 'feat(task-7): add the widget' }),
  }))
  lacks(c.find('committer').prompt, 'committer')
  const r = await run(await mod('branch-review.js'), reviewArgs({ profile: bare }), responder(atHead(), { reviewer: fixesWith(bfinding('Q1')) }))
  lacks(r.find('fixer').prompt, 'branch-review fixer')
  // a trailer set keeps today's rule
  const t = await run(task, baseArgs(), responder(new Git()))
  assert.ok(t.find('implementer').prompt.includes('system reminder gives') && !t.find('implementer').prompt.includes(NO_TRAILER))
})

scenario('review: a fixer that commits nothing is caught from git, not from its report', async () => {
  const r = await mod('branch-review.js')
  const resp = responder(atHead(), {
    reviewer: fixesWith(bfinding('Q1')),
    fixer: (p, g) => ({ status: 'DONE', commits: [{ sha: sha(77), subject: 'claimed' }], head: sha(77), testSummary: 'x', concerns: [], questions: [] }),
  })
  const { find } = await run(r, reviewArgs(), resp)
  assert.ok(/\[progress-1\] IMPORTANT : progress check: no new commit/.test(find('re-reviewer').prompt))
})

scenario('review: a fix head the fixer did not report stops at precondition:verifyHead; the answer re-reads it once', async () => {
  const r = await mod('branch-review.js')
  const git = atHead()
  const cache = new Map()
  const resp = responder(git, {
    reviewer: fixesWith(bfinding('Q1')),
    fixer: (p, g) => {
      const c = g.commit()
      const res = { status: 'DONE', commits: [c], head: g.head, testSummary: 'x', concerns: [], questions: [] }
      g.commit() // another session commits in the same checkout
      return res
    },
  })
  const a = await run(r, reviewArgs(), resp, { cache, git })
  assert.equal(a.res.stopPoint, 'precondition:verifyHead')
  assert.ok(/another session/.test(a.res.problem) && a.res.problem.includes(git.head), a.res.problem)
  assert.ok(!a.labels.includes('re-reviewer'))
  const b = await run(r, reviewArgs({ answers: [{ at: 'precondition:verifyHead', text: 'keep it' }] }), resp, { cache, git })
  assert.ok(b.labels.includes('verify-head-fix-retry') && b.labels.includes('re-reviewer'))
  assert.equal(b.res.reviewedSha, git.head)
})

scenario('review: roles: lean preset, profile.review.roles, then args.roles; xhigh is logged', async () => {
  const r = await mod('branch-review.js')
  const profile = Object.assign({}, TS, { review: { roles: { ruler: { model: 'opus', effort: 'medium' } } } })
  const resp = responder(atHead(), { reviewer: fixesWith(bfinding('Q1', { planMandated: true })) })
  const { find, logs } = await run(r, reviewArgs({ profile, budget: 'lean', roles: { reviewer: { effort: 'xhigh' } } }), resp, { allowHot: true })
  assert.equal(find('fixer').model + '/' + find('fixer').effort, 'sonnet/medium')
  assert.equal(find('ruler').effort, 'medium')
  assert.equal(find('reviewer').effort, 'xhigh')
  assert.ok(logs.some((l) => l.includes('"reviewer" overridden to effort "xhigh"')))
})

// ---------- append-ledger ----------
scenario('append-ledger: the outermost lines of a wave result win, in text and escaped; stop lines are not deduped', () => {
  const waveRes = { wave: 'w1', tasks: [{ task: 1, note: JSON.stringify({ ledgerLines: ['- inner'] }) }], ledgerLines: ['- Task 1: complete', '- Wave w1: complete'] }
  assert.deepEqual(findLedgerLines(JSON.stringify(waveRes)), waveRes.ledgerLines)
  assert.deepEqual(findLedgerLines(`result:\n\`\`\`json\n${JSON.stringify(waveRes, null, 2)}\n\`\`\`\ntail`), waveRes.ledgerLines)
  assert.deepEqual(findLedgerLines(JSON.stringify(JSON.stringify({ ledgerLines: ['- x'] }))), ['- x'])
  assert.equal(findLedgerLines('nothing here'), null)
  const stop = '- Task 2: stopped at implementer (head abc1234); controller action needed'
  assert.deepEqual(freshLines(`- a\r\n${stop}\r\n`, ['- a', '- b', stop, '- b']), ['- b', stop])
  assert.equal(appendText('- a\r\n', ['- a']), null)
  assert.equal(appendText('- a', ['- b']), '\n- b\n')
  assert.equal(appendText('- a\r\n', ['- b']), '- b\r\n')
})

scenario("append-ledger: each line names its run; another run's equal line is appended, a re-append is not", async () => {
  const review = () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] })
  const lines = async (extra) => (await run(task, baseArgs(extra), responder(new Git(), { review }))).res.ledgerLines
  const a = await lines({ runLabel: 'plan-t7' })
  const b = await lines({ runLabel: 'plan-t7', base: sha(77) }) // a fresh run from a later head
  const c = await lines({ runLabel: 'other-t7' }) // a second plan's Task 7
  assert.ok(a.every((l) => l.endsWith(` [plan-t7@${BASE.slice(0, 7)}]`)), a.join('\n'))
  assert.ok(b.every((l) => l.endsWith(` [plan-t7@${sha(77).slice(0, 7)}]`)) && c.every((l) => l.endsWith(` [other-t7@${BASE.slice(0, 7)}]`)))
  let led = appendText('', a)
  for (const more of [b, c]) led += appendText(led, more)
  assert.equal(led.split('\n').filter((l) => l.startsWith('- Task 7: fix round 1/1')).length, 3)
  assert.equal(appendText(led, b), null)
  // the wave's own lines name the wave and its base
  const w = await mod('sdd-wave.js')
  const { res } = await run(w, waveArgs({ sddTaskPath: 'C:/k/sdd-task.js', tasks: [{ task: 1, title: 'One', briefPath: 'C:/w/b.md' }] }), none(), { workflow: nest({ 'C:/k/sdd-task.js': stub }) })
  assert.ok(res.ledgerLines.at(-1).endsWith(` [w1@${BASE.slice(0, 7)}]`), res.ledgerLines.at(-1))
})

scenario('append-ledger CLI: one appender at a time: a held lock waits, a stale lock is cleared', async () => {
  const cli = path.join(KIT, 'scripts', 'append-ledger.mjs')
  const dir = path.join(TMP, 'ledger-lock')
  fs.mkdirSync(dir, { recursive: true })
  const out = path.join(dir, 'out.json')
  const led = path.join(dir, 'ledger.md')
  const lock = `${led}.lock`
  fs.writeFileSync(out, JSON.stringify({ ledgerLines: ['- one [r@abc1234]'] }))
  fs.writeFileSync(led, '# ledger\n')
  fs.writeFileSync(lock, 'held')
  const child = spawn(process.execPath, [cli, out, led], { stdio: 'pipe' })
  const exited = new Promise((resolve) => child.on('exit', resolve))
  await new Promise((r) => setTimeout(r, 600))
  assert.equal(child.exitCode, null, 'the appender did not wait for the held lock')
  assert.equal(fs.readFileSync(led, 'utf8'), '# ledger\n')
  fs.rmSync(lock)
  assert.equal(await exited, 0)
  assert.equal(fs.readFileSync(led, 'utf8'), '# ledger\n- one [r@abc1234]\n')
  assert.ok(!fs.existsSync(lock), 'the appender left its lock behind')
  // a lock a crashed appender left long ago is cleared
  fs.writeFileSync(lock, 'stale')
  const old = new Date(Date.now() - 10 * 60 * 1000)
  fs.utimesSync(lock, old, old)
  fs.writeFileSync(out, JSON.stringify({ ledgerLines: ['- two [r@abc1234]'] }))
  execFileSync(process.execPath, [cli, out, led], { stdio: 'pipe' })
  assert.ok(fs.readFileSync(led, 'utf8').endsWith('- two [r@abc1234]\n') && !fs.existsSync(lock))
})

scenario('run-cost: sums usage-meter ledger rows per agent of one run transcript dir; exit 3 without a ledger', () => {
  const run = path.join(TMP, 'proj', 'sess-1', 'subagents', 'workflows', 'wf_x')
  fs.mkdirSync(run, { recursive: true })
  fs.writeFileSync(path.join(run, 'agent-a1.meta.json'), JSON.stringify({ description: 'implementer', workflowPhase: 'Implement', model: 'sonnet' }))
  fs.writeFileSync(path.join(run, 'agent-a2.meta.json'), JSON.stringify({ description: 'verify-head-impl', model: 'haiku' }))
  const meter = path.join(TMP, 'meter')
  fs.mkdirSync(path.join(meter, '2026-10'), { recursive: true })
  const ledger = { columns: ['tSec', 'agent', 'model', 'in', 'cacheWrite', 'cacheRead', 'out', 'costMicroUsd'], agents: ['a1', 'other', 'a2'], rows: [[1, 0, 0, 2, 10, 100, 5, 20000], [2, 1, 0, 9, 9, 9, 9, 999999], [3, 0, 0, 1, 0, 50, 3, 10000], [4, -1, 0, 1, 1, 1, 1, 5], [5, 2, 0, 1, 0, 40, 1, 2000]] }
  fs.writeFileSync(path.join(meter, '2026-10', 'sess-1.calls.json'), JSON.stringify(ledger))
  const r = costOf(ledger, runAgents(run))
  const impl = r.rows.find((a) => a.label === 'implementer')
  assert.deepEqual([impl.calls, impl.in + impl.cacheWrite + impl.cacheRead + impl.out], [2, 171])
  assert.equal(Math.round(r.usd * 1e6), 32000)
  const cli = path.join(KIT, 'scripts', 'run-cost.mjs')
  const out = execFileSync(process.execPath, [cli, run, '--meter-home', meter], { encoding: 'utf8' })
  assert.ok(out.includes('total: 2 agents, 213 tokens, $0.032'), out)
  let code = 0
  try {
    execFileSync(process.execPath, [cli, run, '--meter-home', path.join(TMP, 'no-meter')], { stdio: 'pipe' })
  } catch (e) {
    code = e.status
  }
  assert.equal(code, 3)
})

scenario('append-ledger CLI: exit codes 0, 2 and 3; --create; UTF-16 input read, UTF-16 ledger refused', () => {
  const cli = path.join(KIT, 'scripts', 'append-ledger.mjs')
  const runCli = (...a) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [cli, ...a], { encoding: 'utf8', stdio: 'pipe' }) }
    } catch (e) {
      return { code: e.status, out: String(e.stderr) }
    }
  }
  const dir = path.join(TMP, 'ledger')
  fs.mkdirSync(dir, { recursive: true })
  const out = path.join(dir, 'out.txt')
  const led = path.join(dir, 'ledger.md')
  fs.writeFileSync(out, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify({ ledgerLines: ['- one', '- two'] }), 'utf16le')]))
  assert.equal(runCli(out, led).code, 2)
  assert.equal(runCli(out, led, '--create').code, 0)
  assert.equal(fs.readFileSync(led, 'utf8'), '- one\n- two\n')
  const again = runCli(out, led)
  assert.ok(again.code === 0 && again.out.includes('already appended'))
  fs.writeFileSync(path.join(dir, 'none.txt'), 'no lines')
  assert.equal(runCli(path.join(dir, 'none.txt'), led).code, 3)
  const u16 = path.join(dir, 'u16.md')
  fs.writeFileSync(u16, Buffer.from([0xff, 0xfe, 0x2d, 0x00]))
  assert.equal(runCli(out, u16).code, 2)
  assert.equal(runCli(out).code, 2)
})

// ---------- fleet lint ----------
scenario('fleet lint: lintCall and lintText flag each broken rule', () => {
  const ok = 'Do it.\n- Never run git push; the controller owns the remote.'
  assert.deepEqual(lintCall(ok, { label: 'a', model: 'sonnet', effort: 'low' }), [])
  assert.deepEqual(lintCall(ok, { label: 'a', model: 'haiku' }), [])
  assert.ok(lintCall(ok, { label: 'a', model: 'sonnet' })[0].includes('without a valid effort'))
  assert.ok(lintCall(ok, { label: 'a', model: 'haiku', effort: 'low' })[0].includes('on Haiku'))
  assert.ok(lintCall(ok, { label: 'a', model: 'fable', effort: 'low' })[0].includes('is not one of'))
  assert.ok(lintCall(ok, { label: 'a', model: 'opus', effort: 'xhigh' })[0].includes('no default may be xhigh'))
  assert.deepEqual(lintCall(ok, { label: 'a', model: 'opus', effort: 'max' }, { allowHot: true }), [])
  assert.ok(lintCall('Do it. Push when done.', { label: 'a', model: 'opus', effort: 'low' })[0].includes('no-remote'))
  const meta = "export const meta = {\n  name: 'x',\n}\n"
  assert.deepEqual(lintText(`${meta}// effort: 'xhigh' in a comment\nconst r = { effort: 'medium' }\n`), [])
  assert.ok(lintText(`${meta}const r = { model: 'opus', effort: 'xhigh' }\n`).some((p) => p.includes('default effort xhigh')))
  assert.ok(lintText(`${meta}x\r\n`).some((p) => p.includes('CR')))
  assert.ok(lintText('const a = 1\n').some((p) => p.includes('export const meta')))
  assert.deepEqual(lintText(`/* header */\n// note\n${meta}`), [])
})

scenario('fleet lint CLI: every kit workflow passes with sample args; a broken script fails', () => {
  const cli = path.join(HERE, 'fleet-lint.mjs')
  const runCli = (...a) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [cli, ...a], { encoding: 'utf8', stdio: 'pipe' }) }
    } catch (e) {
      return { code: e.status, out: String(e.stdout) + String(e.stderr) }
    }
  }
  const dir = path.join(TMP, 'lint')
  fs.mkdirSync(dir, { recursive: true })
  const samples = { 'sdd-task.js': baseArgs(), 'sdd-wave.js': waveArgs({ sddTaskPath: 'C:/k/sdd-task.js', profile: TS }), 'branch-review.js': reviewArgs() }
  for (const [f, a] of Object.entries(samples)) {
    const argsFile = path.join(dir, `${f}.json`)
    fs.writeFileSync(argsFile, JSON.stringify(a))
    const r = runCli(path.join(WF_DIR, f), '--args', `@${argsFile}`)
    assert.equal(r.code, 0, `${f}: ${r.out}`)
    if (f !== 'sdd-wave.js') assert.ok(/: [1-9]\d* agent call\(s\) checked/.test(r.out), `${f} reached no agent: ${r.out}`)
  }
  const broken = path.join(dir, 'broken.js')
  fs.writeFileSync(broken, "export const meta = {\n  name: 'b',\n}\nawait agent('do it', { label: 'x', model: 'sonnet' })\nconst d = { effort: 'max' }\n")
  const r = runCli(broken)
  assert.equal(r.code, 1)
  assert.ok(r.out.includes('without a valid effort') && r.out.includes('no-remote') && r.out.includes('default effort max'))
  assert.equal(runCli().code, 2)
})

// ---------- per-repo profiles ----------
scenario('profiles: install finds <sdd-home>/profiles/<repo folder>.json, installs to <repo>/.claude/sdd-kit (git-excluded once), stamps every workflow', async () => {
  const home = path.join(TMP, 'home1')
  fs.mkdirSync(path.join(home, 'profiles'), { recursive: true })
  const p = Object.assign({}, DOTNET)
  delete p.name
  fs.writeFileSync(path.join(home, 'profiles', 'acme-api.json'), JSON.stringify(p))
  const repo = gitRepo(path.join(TMP, 'repos', 'acme-api'))
  const r = install({ forRepo: repo, sddHome: home })
  const kitDir = fwdp(path.join(repo, '.claude', 'sdd-kit'))
  assert.equal(r.dir, kitDir)
  const exclude = path.join(repo, '.git', 'info', 'exclude')
  assert.equal(fwdp(r.excluded), fwdp(exclude))
  install({ forRepo: repo, sddHome: home })
  assert.equal(fs.readFileSync(exclude, 'utf8').split('\n').filter((l) => l === '/.claude/sdd-kit/').length, 1)
  assert.equal(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' }), '')
  // outside a git repo the default target is refused; --to still works there
  assert.throws(() => install({ profile: JSON.stringify(DOTNET), forRepo: path.join(TMP, 'repos', 'plain') }), /is not a git repo; pass --for <repo> or --to <dir>/)
  assert.equal(r.profileFile, fwdp(path.join(home, 'profiles', 'acme-api.json')))
  assert.deepEqual(Object.keys(r.scriptPaths), ['sdd-task', 'sdd-wave', 'branch-review'])
  for (const f of ['sdd-task.js', 'sdd-wave.js', 'branch-review.js']) {
    const text = fs.readFileSync(path.join(kitDir, f), 'utf8')
    assert.ok(text.includes('const STAMPED_PROFILE = {"shell":"powershell"') && text.includes(`"dir":"${kitDir}"`) && !text.includes('\r'), f)
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(kitDir, 'profile.json'), 'utf8')).name, 'acme-api')
  // the stamped wave nests the stamped task by its absolute path
  const w = await loadText(fs.readFileSync(path.join(kitDir, 'sdd-wave.js'), 'utf8'))
  const seen = []
  await run(w, waveArgs({ tasks: [{ task: 1, title: 'One', briefPath: 'C:/w/b.md' }] }), none(), { workflow: nest({ [r.scriptPaths['sdd-task']]: stub }, seen) })
  assert.equal(seen[0].path, r.scriptPaths['sdd-task'])
  assert.throws(() => install({ forRepo: path.join(TMP, 'repos', 'other'), sddHome: home }), /no profile for repo "other".*acme-api.json/)
  // --repo alone looks up the same folder and installs into the repo
  const inRepo = install({ repo, sddHome: home })
  assert.equal(inRepo.dir, fwdp(path.join(repo, '.claude', 'workflows')))
})

scenario('profiles: sdd-args build finds the kit through the repo profile; a changed profile warns', () => {
  const home = path.join(TMP, 'home2')
  fs.mkdirSync(path.join(home, 'profiles'), { recursive: true })
  const pf = path.join(home, 'profiles', 'shop.json')
  fs.writeFileSync(pf, JSON.stringify(TS))
  const repo = gitRepo(path.join(TMP, 'repos', 'shop'))
  install({ forRepo: repo, sddHome: home })
  const plan = path.join(TMP, 'shop-plan.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (r, a) => ({ 'branch --show-current': 'feat/s', 'rev-parse HEAD': sha(3), 'status --porcelain': '' })[a.join(' ')]
  const o = { plan, task: '1', repo, sddHome: home }
  const r = build(o, fakeGit)
  assert.equal(r.scriptPath, fwdp(path.join(repo, '.claude', 'sdd-kit', 'sdd-task.js')))
  assert.equal(r.tasks[0].args.workDir, fwdp(path.join(home, 'runs', 'shop', `shop-plan-${runsKey(repo, plan)}`)))
  assert.deepEqual(r.warnings, [])
  fs.writeFileSync(pf, JSON.stringify(Object.assign({}, TS, { budget: 'lean' })))
  assert.ok(build(o, fakeGit).warnings.some((w) => w.includes('changed since the kit was installed')))
  fs.writeFileSync(path.join(home, 'profiles', 'fresh.json'), JSON.stringify(TS))
  assert.throws(() => build(Object.assign({}, o, { repo: gitRepo(path.join(TMP, 'repos', 'fresh')) }), fakeGit), /no sdd install: run \/sdd install .*install.mjs --for .*fresh for this repo only/)
  assert.throws(() => build(Object.assign({}, o, { repo: path.join(TMP, 'repos', 'nope') }), fakeGit), /no profile for repo "nope"/)
})

scenario('build: commit from --commit, else from a "Commit: none|controller" line in the brief; wave entries carry it', () => {
  const kitDir = path.join(TMP, 'kit-commit')
  install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kitDir })
  const plan = path.join(TMP, 'commit-plan.md')
  fs.writeFileSync(plan, '# P\n\n### Task 1: Audit\n\nCommit: none\n\nread only\n\n### Task 2: Build\n\nwrite code\n')
  const fakeGit = (r, a) => ({ 'branch --show-current': 'b', 'rev-parse HEAD': sha(5), 'status --porcelain': '' })[a.join(' ')]
  const o = { kit: kitDir, plan, repo: path.join(TMP, 'repo-c'), workDir: path.join(TMP, 'work-c'), budget: 'lean' }
  assert.equal(build(Object.assign({ task: '1' }, o), fakeGit).tasks[0].args.commit, 'none')
  assert.equal(build(Object.assign({ task: '2' }, o), fakeGit).tasks[0].args.commit, undefined)
  assert.equal(build(Object.assign({ task: '1', commit: 'controller', force: true }, o), fakeGit).tasks[0].args.commit, 'controller')
  assert.throws(() => build(Object.assign({ task: '2', commit: 'x' }, o), fakeGit), /--commit must be/)
  const w = build(Object.assign({ task: '1,2', wave: 'cw' }, o), fakeGit)
  assert.deepEqual(w.wave.args.tasks.map((t) => t.commit), ['none', undefined])
})

scenario('worktree: profile by the main checkout name, work folder in the worktree and git-ignored, --add-dir note', () => {
  const home = path.join(TMP, 'home-wt')
  fs.mkdirSync(path.join(home, 'profiles'), { recursive: true })
  fs.writeFileSync(path.join(home, 'profiles', 'bayou.json'), JSON.stringify(TS))
  const main = gitRepo(path.join(TMP, 'repos', 'bayou'))
  const g = (...a) => execFileSync('git', ['-C', main, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' })
  g('commit', '--allow-empty', '-q', '-m', 'init')
  const wt = path.join(TMP, 'repos', 'bayou-pages-a')
  g('worktree', 'add', '-q', '-b', 'pages-a', wt)
  // the folder name has no profile; the main checkout's name does
  assert.equal(repoProfile(wt, home).folder, 'bayou')
  assert.equal(repoProfile(main, home).folder, 'bayou')
  // an explicit name wins, and a missing one is named in the error
  fs.writeFileSync(path.join(home, 'profiles', 'other.json'), JSON.stringify(TS))
  assert.equal(repoProfile(wt, home, 'other').folder, 'other')
  assert.throws(() => repoProfile(wt, home, 'nope'), /no profile for repo "nope"/)
  // a folder-name profile still works as the fallback
  fs.writeFileSync(path.join(home, 'profiles', 'plain.json'), JSON.stringify(TS))
  assert.equal(repoProfile(gitRepo(path.join(TMP, 'repos', 'plain')), home).folder, 'plain')
  // install excludes the kit and the work folder
  install({ forRepo: wt, sddHome: home })
  const ex = fs.readFileSync(path.join(main, '.git', 'info', 'exclude'), 'utf8').split(/\r?\n/)
  assert.ok(ex.includes('/.claude/sdd-kit/') && ex.includes('/sandbox/sdd/'))
  // build: a worktree's work folder defaults inside it; a plain repo's stays in the sdd home
  const plan = path.join(main, 'plan-wt.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (r, a) => ({ 'branch --show-current': 'pages-a', 'rev-parse HEAD': sha(4), 'status --porcelain': '' })[a.join(' ')]
  const r = build({ plan, task: '1', repo: wt, sddHome: home }, fakeGit)
  assert.ok(r.tasks[0].args.workDir.startsWith(`${fwdp(wt)}/sandbox/sdd/plan-wt-`), r.tasks[0].args.workDir)
  assert.ok(r.warnings.some((w) => w.includes('--add-dir') && w.includes(fwdp(path.dirname(plan)))), r.warnings.join('|'))
  assert.equal(execFileSync('git', ['-C', wt, 'check-ignore', '-q', '--', 'sandbox/sdd/x'], { stdio: 'pipe' }).length, 0)
  // centimanus#79: scratch in the repo sits where a bare `node --test` does not walk, and git ignores it
  const scratchRoot = r.tasks[0].args.scratchRoot
  assert.ok(scratchRoot.startsWith(`${fwdp(wt)}/node_modules/.sdd-scratch/`), scratchRoot)
  const stray = path.join(scratchRoot, 'plan-wt-t1', 'ruler-review', 'tests', 'copy.test.mjs')
  fs.mkdirSync(path.dirname(stray), { recursive: true })
  fs.writeFileSync(stray, "import test from 'node:test'\ntest('scratch copy', () => { throw new Error('walked into scratch') })\n")
  fs.mkdirSync(path.join(wt, 'tests'), { recursive: true })
  fs.writeFileSync(path.join(wt, 'tests', 'own.test.mjs'), "import test from 'node:test'\ntest('own', () => {})\n")
  const bare = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], { cwd: wt, encoding: 'utf8' })
  assert.equal(bare.status, 0, bare.stdout + bare.stderr)
  assert.ok(/# pass 1\b/.test(bare.stdout), bare.stdout)
  assert.equal(execFileSync('git', ['-C', wt, 'status', '--porcelain', '--', 'node_modules'], { encoding: 'utf8' }), '')
  fs.rmSync(path.join(wt, 'tests'), { recursive: true })
  // an explicit --work-dir wins, and --profile-name reaches the lookup
  const w2 =build({ plan, task: '1', repo: wt, sddHome: home, workDir: path.join(TMP, 'elsewhere'), profileName: 'other' }, fakeGit)
  assert.equal(w2.tasks[0].args.workDir, fwdp(path.join(TMP, 'elsewhere')))
})

scenario('build --wave: one sdd-wave args file, tasks in order, runs through the stamped wave', async () => {
  const kitDir = path.join(TMP, 'kit-wave')
  const inst = install({ profile: path.join(KIT, 'profiles', 'ts-pnpm.json'), to: kitDir })
  const plan = path.join(TMP, 'my-plan.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (r, a) => ({ 'branch --show-current': 'feat/w', 'rev-parse HEAD': sha(6), 'status --porcelain': '' })[a.join(' ')]
  const o = { kit: kitDir, plan, task: '12,1', repo: path.join(TMP, 'repo-w'), workDir: path.join(TMP, 'work-w'), wave: 'w2', budget: 'lean', ticket: 'ABC-1' }
  const r = build(o, fakeGit)
  assert.equal(r.scriptPath, inst.scriptPaths['sdd-wave'])
  assert.ok(!r.warnings.some((w) => w.includes('only task')))
  const a = JSON.parse(fs.readFileSync(r.wave.argsFile, 'utf8'))
  assert.ok(r.wave.argsFile.endsWith('/my-plan-w2-wave-args.json'))
  assert.deepEqual(a.tasks.map((t) => [t.task, t.title, t.runLabel, t.ticket]), [[12, 'Twelve', 'my-plan-t12', 'ABC-1'], [1, 'First thing', 'my-plan-t1', 'ABC-1']])
  assert.equal(a.base, sha(6))
  assert.equal(a.budget, 'lean')
  assert.ok(fs.readFileSync(a.tasks[0].briefPath, 'utf8').startsWith('### Task 12'))
  assert.equal(build(o, fakeGit).wave.status, 'unchanged')
  assert.throws(() => build(Object.assign({}, o, { ids: 'X-1' }), fakeGit), /--ids names one task/)
  assert.throws(() => build(Object.assign({}, o, { wave: 'bad name' }), fakeGit), /--wave must be/)
  assert.throws(() => build(Object.assign({}, o, { task: '1,1' }), fakeGit), /repeats a task id/)
  const w = await loadText(fs.readFileSync(path.join(kitDir, 'sdd-wave.js'), 'utf8'))
  const git = new Git()
  git.head = sha(6)
  const seen = []
  const { res } = await run(w, a, responder(git), { workflow: nest({ [inst.scriptPaths['sdd-task']]: stub }, seen) })
  assert.equal(res.status, 'complete')
  assert.deepEqual(seen.map((s) => s.args.task), [12, 1])
})

// ---------- user-level install ----------
scenario('user install: stamps no profile, writes the three workflows by name and a kit.json in the sdd home; refuses a profile', async () => {
  const home = path.join(TMP, 'uhome1')
  const wfDir = path.join(TMP, 'uconfig1', 'workflows')
  const r = userInstall({ sddHome: home, workflowsDir: wfDir })
  assert.equal(r.dir, fwdp(wfDir))
  assert.deepEqual(Object.keys(r.names), ['sdd-task', 'sdd-wave', 'branch-review'])
  for (const f of ['sdd-task.js', 'sdd-wave.js', 'branch-review.js']) {
    const text = fs.readFileSync(path.join(wfDir, f), 'utf8')
    assert.ok(text.includes('const STAMPED_PROFILE = null // sdd-kit:profile') && text.includes('"scope":"user"') && !text.includes('\r'), f)
  }
  assert.deepEqual(fs.readdirSync(wfDir).sort(), ['branch-review.js', 'sdd-task.js', 'sdd-wave.js'])
  const kit = JSON.parse(fs.readFileSync(path.join(home, 'kit.json'), 'utf8'))
  assert.equal(kit.scope, 'user')
  assert.equal(kit.version, kitVersion())
  assert.equal(kit.dir, fwdp(wfDir))
  assert.throws(() => userInstall({ sddHome: home, workflowsDir: wfDir, profile: JSON.stringify(TS) }), /takes no profile/)
  // the user wave nests sdd-task by name, never by path
  const w = await loadText(fs.readFileSync(path.join(wfDir, 'sdd-wave.js'), 'utf8'))
  const seen = []
  const { res } = await run(w, waveArgs({ profile: TS, tasks: [{ task: 1, title: 'One', briefPath: 'C:/w/b.md' }] }), none(), { workflow: nest({ 'sdd-task': stub }, seen) })
  assert.equal(res.status, 'complete')
  assert.equal(seen[0].path, 'sdd-task')
  // sddTaskPath still wins over the name
  const seen2 = []
  await run(w, waveArgs({ profile: TS, sddTaskPath: 'C:/k/sdd-task.js', tasks: [{ task: 1, title: 'One', briefPath: 'C:/w/b.md' }] }), none(), { workflow: nest({ 'C:/k/sdd-task.js': stub }, seen2) })
  assert.equal(seen2[0].path, 'C:/k/sdd-task.js')
})

scenario('user install: sdd-args build launches by name and carries the repo profile whole; a repo install still wins', () => {
  const home = path.join(TMP, 'uhome2')
  fs.mkdirSync(path.join(home, 'profiles'), { recursive: true })
  fs.writeFileSync(path.join(home, 'profiles', 'store.json'), JSON.stringify(Object.assign({}, TS, { name: undefined })))
  userInstall({ sddHome: home, workflowsDir: path.join(TMP, 'uconfig2', 'workflows') })
  const repo = gitRepo(path.join(TMP, 'repos', 'store'))
  const plan = path.join(TMP, 'store-plan.md')
  fs.writeFileSync(plan, PLAN)
  const fakeGit = (r, a) => ({ 'branch --show-current': 'feat/u', 'rev-parse HEAD': sha(4), 'status --porcelain': '' })[a.join(' ')]
  const o = { plan, task: '1', repo, sddHome: home }
  const r = build(o, fakeGit)
  assert.equal(r.name, 'sdd-task')
  assert.equal(r.scriptPath, undefined)
  assert.deepEqual(r.tasks[0].args.profile.verify, TS.verify)
  assert.equal(r.tasks[0].args.profile.name, 'store')
  // a per-run --profile merges over the repo profile; null removes a key
  const r2 = build(Object.assign({}, o, { label: 'b', trailer: 'Run: b', profile: JSON.stringify({ budget: 'lean', trailer: null }) }), fakeGit)
  assert.equal(r2.tasks[0].args.profile.budget, 'lean')
  assert.ok(!('trailer' in r2.tasks[0].args.profile))
  assert.equal(build(Object.assign({}, o, { label: 'w', wave: 'w1' }), fakeGit).name, 'sdd-wave')
  // a bad repo profile is refused before anything is written
  fs.writeFileSync(path.join(home, 'profiles', 'store.json'), JSON.stringify({ verify: {} }))
  assert.throws(() => build(Object.assign({}, o, { label: 'c' }), fakeGit), /verify: needs at least one command/)
  fs.writeFileSync(path.join(home, 'profiles', 'store.json'), JSON.stringify(TS))
  // a repo-local install, when present, is used as before
  install({ forRepo: repo, sddHome: home })
  assert.equal(build(Object.assign({}, o, { label: 'd' }), fakeGit).scriptPath, fwdp(path.join(repo, '.claude', 'sdd-kit', 'sdd-task.js')))
  // no install at all names both ways to install
  const bare = path.join(TMP, 'uhome3')
  fs.mkdirSync(path.join(bare, 'profiles'), { recursive: true })
  fs.writeFileSync(path.join(bare, 'profiles', 'store2.json'), JSON.stringify(TS))
  assert.throws(() => build({ plan, task: '1', repo: gitRepo(path.join(TMP, 'repos', 'store2')), sddHome: bare }, fakeGit), /no sdd install: run \/sdd install/)
})

// ---------- dispatch.mjs: what the kit says it calls, held against what its workflows called ----------
const DISPATCH_SRC = fs.readFileSync(path.join(KIT, 'scripts', 'dispatch.mjs'), 'utf8')
const dispatchMods = new Map()
async function dispatchOf(profile, kit) {
  const key = JSON.stringify([profile, kit])
  if (!dispatchMods.has(key)) dispatchMods.set(key, await import(`data:text/javascript;base64,${Buffer.from(stamp(DISPATCH_SRC, profile, kit)).toString('base64')}`))
  return dispatchMods.get(key).dispatch
}
// The shape onetool's engine accepts (dispatchedOf in engine/src/kit.ts).
function dispatchedShape(v) {
  assert.ok(Array.isArray(v) && v.length, 'dispatch returns a non-empty list')
  for (const part of v) {
    assert.ok(isObj(part) && typeof part.who === 'string' && part.who.trim() && Array.isArray(part.roles), `part ${JSON.stringify(part)}`)
    if (part.unknown !== undefined) assert.ok(typeof part.unknown === 'string' && part.unknown.trim() && !part.roles.length)
    for (const r of part.roles) {
      assert.ok(typeof r.role === 'string' && r.role && Array.isArray(r.labels) && r.labels.length && r.labels.every((l) => typeof l === 'string' && l.trim()), `role ${JSON.stringify(r)}`)
      assert.ok(typeof r.model === 'string' && ['haiku', 'sonnet', 'opus'].includes(r.model), `role ${r.role} model`)
      if (r.model === 'haiku') assert.ok(!('effort' in r), `role ${r.role}: no effort on haiku`)
      else assert.ok(typeof r.effort === 'string' && r.effort, `role ${r.role} effort`)
    }
  }
}
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

scenario('dispatch.mjs: implemented is task-only', async () => {
  const dispatch = await dispatchOf(TS, { dir: KITDIR })
  const a = waveArgs({ implemented: { head: BASE }, commit: 'controller' })
  Object.assign(a.tasks[1], { implemented: { head: BASE }, commit: 'implementer' })
  const parts = dispatch('sdd-wave', a)
  assert.deepEqual(parts[1].roles.filter((r) => ['implementer', 'committer'].includes(r.role)).map((r) => r.role), ['implementer', 'committer'])
  assert.ok(!parts[2].roles.some((r) => ['implementer', 'committer'].includes(r.role)))
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  await assert.rejects(run(w, a, none()), /implemented.*task/)
})

scenario('dispatch.mjs: only ruler-review retries', async () => {
  const dispatch = await dispatchOf(TS, { dir: KITDIR })
  const ruler = dispatch('sdd-task', { maxRounds: 3 })[0].roles.find((r) => r.role === 'ruler')
  assert.deepEqual(ruler.labels.filter((l) => l.endsWith('-retry')), ['ruler-review-retry'])
})

// The same fixer label can mean either role. The task logs the choice just before the call.
function calledRole(label, logs) {
  const l = label.replace(/-retry$/, '')
  if (l.startsWith('fixer-r') && logs.at(-1).includes('escalated for')) return 'escalatedFixer'
  if (l === 'review') return 'reviewer'
  if (l.startsWith('reviewer-')) return l
  if (l.startsWith('verify-head')) return 'verifyHead'
  if (l.startsWith('re-review')) return 'reReviewer'
  if (l.startsWith('progress')) return 'progressChecker'
  return l.split('-')[0]
}

const preAnswers = (...labels) => labels.map((l) => ({ at: `precondition:${l}`, text: 'tree clean' }))
const answered = (a, label) => [a.answers || []].flat().some((e) => e.at === `precondition:${label}` || e.at === 'precondition')
const blocked = (g) => ({ status: 'BLOCKED', commits: [], head: g.head, testSummary: '', concerns: [], questions: [], preconditionFailed: 'dirty' })

// Exercise alternate paths without changing the recorded args, profile or kit.
async function probeReview(m, a, journal) {
  const reviewers = ['reviewer', ...(a.slices || []).map((s) => `reviewer-${s.tier}`)]
  for (const retry of [null, ...(answered(a, 'reviewer') ? reviewers : []), ...(answered(a, 'verifyHead') ? ['verify-head-review', 'verify-head-fix'] : [])]) {
    const over = { 'reviewer*': fixesWith(bfinding('P', { planMandated: true })) }
    if (retry?.startsWith('verify-head')) over[retry] = () => null
    else if (retry) over[retry] = (p, g) => ({ ...fixesWith()(p, g), preconditionFailed: 'dirty' })
    if (answered(a, 'fixer')) over.fixer = (p, g) => blocked(g)
    await run(m, a, responder(atHead(), over), { allowHot: true, journal })
  }
}

async function probeTask(m, a, journal) {
  const controller = a.commit === 'controller'
  const work = (p, g) => ({ status: 'DONE', commits: controller ? [] : [g.commit()], head: g.head, testSummary: 'ok', concerns: [], questions: [], files: ['src/a.ts'], commitMessage: 'fix: x' })
  const play = (over) => {
    const git = new Git()
    git.n = 100 // a wave child's base may already be sha(1)
    git.head = a.implemented?.head || a.base
    return run(m, a, responder(git, {
      'implementer*': work,
      'committer*': (p, g) => committed(g, ['src/a.ts']),
      ...over,
      'fixer*': work,
    }), { allowHot: true, journal })
  }
  const concern = { implementer: (p, g) => ({ ...work(p, g), concerns: [{ kind: 'correctness', text: 'unsure' }] }) }
  await play(concern)
  if (controller) await play({ implementer: (p, g) => ({ ...work(p, g), files: [] }), 'committer-check': (p, g) => ({ head: g.head, treeClean: true, dirtyFiles: [] }) })
  if ([a.answers || []].flat().some((e) => e.at === 'implementer')) await play({ implementer: (p, g) => ({ ...blocked(g), preconditionFailed: '' }) })
  const review = () => ({ verdict: 'fail', findings: [finding('P')], cannotVerify: [] })
  if (a.maxAgents === 5) await play({ review: () => ({ ...review(), findings: [finding('P', { planMandated: true })] }) })
  const retry = {}
  if (answered(a, 'implementer')) retry.implementer = (p, g) => blocked(g)
  if (answered(a, 'checker')) retry.checker = (p, g) => ({ results: [], head: g.head, treeClean: false, dirtyFiles: ['a'] })
  if (answered(a, 'ruler-review')) retry['ruler-review'] = (p, g) => ({ rulings: [], head: g.head, treeClean: false, dirtyFiles: ['a'] })
  if (answered(a, 'gate-0')) retry['gate-0'] = (p, g) => ({ ok: false, head: g.head, problems: [], preconditionFailed: 'dirty' })
  // A plain precondition answer covers only the first failure in a run.
  const plain = [a.answers || []].flat().some((e) => e.at === 'precondition')
  const retries = plain ? Object.entries(retry).map(([k, v]) => ({ [k]: v })) : [retry]
  for (const over of retries) await play({ ...over, review: () => ({ verdict: 'fail', findings: [finding('P', { planMandated: true })], cannotVerify: [{ item: 'x', check: 'y', kind: 'spec' }] }) })
  // A declined item goes back to the ruler in each round. A repeated item steps up on round three.
  await play({ review, 'fixer-r*': (p, g) => ({ ...work(p, g), declined: [{ id: 'quality:P', kind: 'noChangeNeeded', reason: 'already done' }] }) })
  const repeat = await play({ review, 're-review*': () => null })
  const rounds = repeat.res.rounds
  if (answered(a, 'verifyHead')) {
    for (const stage of ['impl', 'pre', ...Array.from({ length: rounds }, (_, i) => `r${i + 1}`)]) {
      await play({ ...(stage === 'pre' ? concern : {}), review, 're-review*': () => null, [`verify-head-${stage}`]: () => null })
    }
  }
  // Fresh findings keep the ordinary fixer through round three. Close on each possible gate.
  for (let r = 1; r <= rounds; r++) {
    const gate = `gate-r${r}`
    const over = { review }
    for (let i = 1; i < r; i++) over[`re-review-r${i}`] = (p) => ({ verdicts: itemIds(p).map((id) => ({ id, verdict: 'ADDRESSED', evidence: 'a:1' })), newFindings: [finding('P')], outOfScope: [] })
    if (answered(a, gate)) over[gate] = (p, g) => ({ ok: false, head: g.head, problems: [], preconditionFailed: 'dirty' })
    await play(over)
  }
}

// Only labels unreachable with these exact args may go uncalled.
function unreachable(a, r, label) {
  // Retries and continuation require an answer at the corresponding stop.
  if (label === 'implementer-continue') return r.labels.includes('implementer') && ![a.answers || []].flat().some((e) => e.at === 'implementer' && e.text)
  if (label.endsWith('-retry')) {
    const l = label.slice(0, -6)
    if (!r.labels.includes(l)) return false
    if (['implementer', 'checker', 'ruler-review', 'gate-0', 'gate-r1', 'gate-r2', 'gate-r3', 'gate-r4', 'fixer'].includes(l)) return !answered(a, l)
    if (l === 'reviewer' || a.slices?.some((s) => l === `reviewer-${s.tier}`)) return !answered(a, 'reviewer')
    if (/^verify-head-(impl|pre|r[1-4]|review|fix)$/.test(l)) return !answered(a, 'verifyHead')
  }
  // The four- and five-seat budget-stop fixtures cannot get past the first fix or the pre-review check.
  if (a.maxAgents <= 5 && !a.answers) {
    if (['verify-head-pre', 'progress-r1', 'verify-head-r1', 'ruler-r1', 're-review-r1', 'gate-r1'].includes(label)) return true
    if (a.maxAgents === 4 && ['checker', 'ruler-review', 'fixer-r1', 'progress-pre'].includes(label)) return true
  }
  return false
}

const seat = ({ role, model, effort }, label) => `${role} ${label} ${model}/${effort || '-'}`
function compareSeats(name, args, roles, calls) {
  const declared = roles.flatMap((r) => r.labels.map((l) => seat(r, l)))
  const actual = new Set(calls.map((c) => seat(c, c.label)))
  assert.equal(new Set(declared).size, declared.length, `${name}: duplicate declaration`)
  for (const c of actual) assert.ok(declared.includes(c), `${name}: undeclared call ${c}`)
  for (const r of roles) for (const l of r.labels) {
    assert.ok(actual.has(seat(r, l)) || unreachable(args, r, l), `${name}: uncalled declaration ${seat(r, l)}`)
  }
}

// Compare each child with its own wave group, including groups shared by several task ids.
function waveGroups(e, parts) {
  const groups = new Map()
  const ids = e.args.tasks.map((t) => String(t.task))
  const foreign = e.args.sddTaskPath && fwdp(e.args.sddTaskPath).toLowerCase() !== `${e.kit?.dir}/sdd-task.js`.toLowerCase()
  for (const p of parts) {
    if (p.who === 'the wave') continue
    const m = /^tasks? (.+) \((sdd-task|task script not known)\)$/.exec(p.who)
    assert.ok(m && !!p.unknown === !!foreign && !!p.unknown === (m[2] !== 'sdd-task'), `unexpected dispatch part ${p.who}`)
    for (const id of m[1].split(', ')) {
      assert.ok(ids.includes(id) && !groups.has(id), `unexpected task group ${id}`)
      groups.set(id, p)
    }
  }
  assert.equal(groups.size, ids.length, 'missing wave task group')
  return groups
}

async function checkDispatch(entries, getDispatch = dispatchOf) {
  const runs = new Map()
  function record(e) {
    const key = JSON.stringify([e.name, e.profile, e.kit, e.args])
    if (!runs.has(key)) runs.set(key, { ...e, calls: [] })
    runs.get(key).calls.push(...e.calls)
  }
  // A stopped wave may not have reached every child or between-task read.
  for (const e of entries.slice()) {
    if (e.name !== 'sdd-wave' || e.children.length === e.args.tasks.length) continue
    await run(e.mod, e.args, none(), { journal: entries, workflow: async (ref, a) => ({ task: a.task, head: BASE, status: 'complete' }) })
  }
  for (const e of entries) {
    record(e)
    if (e.name !== 'sdd-wave') continue
    const dispatch = await getDispatch(e.profile, e.kit)
    const parts = dispatch(e.name, e.args)
    dispatchedShape(parts)
    const groups = waveGroups(e, parts)
    for (const child of e.children) {
      const part = groups.get(String(child.args.task))
      if (part.unknown) {
        // Only foreign, zero-agent stubs lack a kit declaration. Still check the wave's own calls.
        assert.equal(child.calls.length, 0, `unknown child called an agent: ${part.who}`)
        continue
      }
      assert.deepEqual(part.roles, dispatch('sdd-task', child.args)[0].roles, `wrong roles for task ${child.args.task}`)
      const m = await loadText(stamp(wfText('sdd-task.js'), e.profile, e.kit))
      record({ ...child, mod: m, ...LOADED_AS.get(m) })
    }
  }
  for (const e of runs.values()) {
    const dispatch = await getDispatch(e.profile, e.kit)
    const parts = dispatch(e.name, e.args)
    dispatchedShape(parts)
    const wave = e.name === 'sdd-wave'
    const own = wave ? parts.filter((p) => p.who === 'the wave') : parts
    assert.equal(own.length, wave && e.args.tasks.length === 1 ? 0 : 1)
    assert.ok(!own.some((p) => p.unknown), `unknown ${e.name}`)
    const probes = []
    if (e.name === 'sdd-task') await probeTask(e.mod, e.args, probes)
    if (e.name === 'branch-review') await probeReview(e.mod, e.args, probes)
    for (const probe of probes) record(probe)
    compareSeats(e.name, e.args, own[0]?.roles || [], e.calls)
  }
  return [...runs.values()].flatMap((e) => e.calls)
}

async function mixedWave() {
  const w = await stampedMod('sdd-wave.js', TS, KITDIR)
  const t = await stampedMod('sdd-task.js', TS, KITDIR)
  const a = waveArgs()
  a.tasks[1].budget = 'strict'
  const { res } = await run(w, a, none(), { workflow: nest({ [`${KITDIR}/sdd-task.js`]: t }) })
  assert.equal(res.status, 'complete')
  return JOURNAL.at(-1)
}

async function dispatchCoverage() {
  await mixedWave()
  // Answer every precondition so the probes can reach both sides of each retry.
  const answers = preAnswers('implementer', 'gate-0', 'checker', 'ruler-review', 'verifyHead', 'gate-r1', 'gate-r2', 'gate-r3', 'gate-r4')
  await run(task, baseArgs({ commit: 'controller', maxRounds: 4, maxAgents: 60, answers }), responder(new Git(), {
    implementer: () => ({ status: 'DONE', commits: [], head: BASE, testSummary: 'x', concerns: [], questions: [], files: [] }),
    'committer-check': () => ({ head: BASE, treeClean: true, dirtyFiles: [] }),
  }))
  const r = await mod('branch-review.js')
  for (const slices of [undefined, [{ tier: 'gate', files: ['a.ts'] }, { tier: 'critical', files: ['b.ts'] }]]) {
    await run(r, reviewArgs({ slices, answers: preAnswers('reviewer', 'fixer', 'verifyHead') }), responder(atHead()))
  }
  const calls = await checkDispatch(JOURNAL.slice())
  assert.ok(calls.length > 300, `only ${calls.length} calls checked`)
  const seen = new Set(calls.map((c) => c.label))
  for (const l of ['verify-head-t1', 'implementer-retry', 'checker-retry', 'ruler-review-retry', 'gate-0-retry', 'gate-r4-retry', 'reviewer-retry', 'reviewer-critical-retry', 'fixer-retry', 'committer-pre', 'committer-r4']) {
    assert.ok(seen.has(l), `no mock reached ${l}`)
  }
  for (const role of ['fixer', 'escalatedFixer']) assert.ok(calls.some((c) => c.role === role && c.label === 'fixer-r3'), role)
}
scenario('dispatch.mjs: every agent call and declaration agrees per child and role', dispatchCoverage)

scenario('dispatch.mjs: rejects swapped children, wrong roles, unknown parts and surplus labels', async () => {
  const e = await mixedWave()
  await checkDispatch([e])
  const dispatch = await dispatchOf(e.profile, e.kit)
  const broken = (change) => () => (name, args) => {
    const parts = dispatch(name, args)
    if (name === 'sdd-wave') change(parts)
    return parts
  }
  await assert.rejects(checkDispatch([e], broken(([, one, two]) => {
    [one.roles, two.roles] = [two.roles, one.roles]
  })), /wrong roles for task 1/)
  const swapped = structuredClone(e.children)
  const [one, two] = swapped.map((c) => c.calls.find((x) => x.label === 'implementer'))
  one.model = two.model
  await assert.rejects(checkDispatch([{ ...e, children: swapped }]), /undeclared call/)
  await assert.rejects(checkDispatch([e], broken(([wave]) => { wave.roles[0].role = 'checker' })), /undeclared call/)
  await assert.rejects(checkDispatch([e], broken((parts) => { parts.push({ who: 'extra', unknown: 'missing', roles: [] }) })), /unexpected dispatch part/)
  await assert.rejects(checkDispatch([e], broken(([wave]) => { wave.roles[0].labels.push('never-called') })), /uncalled declaration/)
})

scenario('dispatch.mjs: install writes it beside the workflows, stamped; a wave groups tasks; a foreign task script is unknown', async () => {
  const repo = gitRepo(path.join(TMP, 'repo-dispatch'))
  const profile = Object.assign({}, TS, { name: 'disp', roles: { implementer: { model: 'opus', effort: 'high' } } })
  const r = install({ profile: JSON.stringify(profile), forRepo: repo })
  const file = path.join(r.dir, DISPATCH_FILE)
  assert.ok(r.files.includes(fwdp(file)) && fs.existsSync(file))
  const src = fs.readFileSync(file, 'utf8')
  assert.ok(!/^\s*import\b/m.test(src) && !src.includes('\r'), 'no imports, LF only')
  const { dispatch } = await import(`${pathToFileURL(file).href}?t=${Date.now()}`)
  const t = dispatch('sdd-task', { task: 1, commit: 'controller' })
  dispatchedShape(t)
  const impl = t[0].roles.find((x) => x.role === 'implementer')
  assert.deepEqual([impl.model, impl.effort], ['opus', 'high'], 'the stamped profile decides')
  assert.ok(t[0].roles.find((x) => x.role === 'committer').labels.includes('committer-check'))
  assert.ok(!dispatch('sdd-task', { task: 1 })[0].roles.some((x) => x.role === 'committer'))
  assert.equal(dispatch('nope', {}), null)
  const w = dispatch('sdd-wave', { tasks: [{ task: 3 }, { task: 4 }, { task: 5, budget: 'strict', maxRounds: 3 }] })
  dispatchedShape(w)
  assert.deepEqual(w.map((p) => p.who), ['the wave', 'tasks 3, 4 (sdd-task)', 'task 5 (sdd-task)'])
  assert.deepEqual(w[0].roles[0].labels, ['verify-head-t3', 'verify-head-t4'])
  assert.ok(w[2].roles.some((x) => x.role === 'escalatedFixer'))
  const own = dispatch('sdd-wave', { tasks: [{ task: 1 }], sddTaskPath: `${r.dir}/sdd-task.js` })
  assert.ok(!own.some((p) => p.unknown))
  const foreign = dispatch('sdd-wave', { tasks: [{ task: 1 }], sddTaskPath: 'C:/elsewhere/sdd-task.js' })
  assert.ok(foreign.some((p) => p.unknown && !p.roles.length))
  dispatchedShape(dispatch('branch-review', { slices: [{ tier: 'gate', files: ['a.ts'] }] }))
  // --repo and --user write into a workflows folder the runtime scans: no dispatch.mjs there
  const r2 = install({ profile: JSON.stringify(profile), repo: gitRepo(path.join(TMP, 'repo-dispatch2')), dryRun: true })
  assert.ok(!r2.files.some((f) => f.endsWith(DISPATCH_FILE)))
})
// ---------- run ----------
let failed = 0
for (const s of scenarios) {
  if (ONLY && !s.name.includes(ONLY) && !(JOURNAL.length && s.fn === dispatchCoverage)) continue
  try {
    await s.fn()
    console.log(`ok   ${s.name}`)
  } catch (e) {
    failed++
    console.log(`FAIL ${s.name}\n     ${String(e.message).split('\n').join('\n     ')}`)
  }
}
fs.rmSync(TMP, { recursive: true, force: true })
console.log(failed ? `${failed} scenario(s) failed` : `all ${ONLY ? 'selected ' : ''}scenarios passed`)
process.exit(failed ? 1 : 0)
