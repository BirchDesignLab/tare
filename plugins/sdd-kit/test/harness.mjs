// harness.mjs: mock harness for the sdd-kit workflows, install.mjs and sdd-args.mjs. It runs no
// agents; it writes only to a temp folder it removes.
//
// Usage (PowerShell or Git Bash): node plugins/sdd-kit/test/harness.mjs [--only <text>]
//
// Each workflow body is wrapped in an async function, imported from a data: URL (which also proves
// it parses), and run against stubbed agent(), parallel(), phase(), log() and workflow(). The agent
// stub checks every call: a model from haiku, sonnet, opus; effort set unless Haiku and never xhigh
// or max; no "undefined" or "[object Object]" in a prompt; the no-remote rule in every prompt; the
// read-only rule in every reviewer; every schema well formed and every mock return valid against
// it. A fixture plays git (the head moves when an implementer or fixer "commits") and answers every
// verify-head agent. A Map plays the runtime's cache so a resumed run can be shown to replay.
// Exit code 0 when every scenario passes, 1 otherwise.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { install } from '../scripts/install.mjs'
import { PRESETS, PROFILE_MARKER, checkProfile, loadProfile, stamp } from '../scripts/lib/profile.mjs'
import { briefTitle, build, extractBrief } from '../scripts/sdd-args.mjs'

const NL = '\n'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const KIT = path.resolve(HERE, '..')
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-kit-harness-'))
const TS = loadProfile(path.join(KIT, 'profiles', 'ts-pnpm.json'))
const DOTNET = loadProfile(path.join(KIT, 'profiles', 'dotnet.json'))

// ---------- loading ----------
function wrap(src) {
  const at = src.indexOf('export const meta')
  const close = src.indexOf(`${NL}}${NL}`, at)
  assert.ok(at === 0 && close > at, 'the script must start with an export const meta literal closed by a brace on its own line')
  const end = close + 3
  return `${src.slice(0, end)}export default async function __wf__(agent, parallel, phase, log, args, workflow) {${NL}${src.slice(end)}${NL}}${NL}`
}
async function loadText(src) {
  assert.ok(!src.includes('\r'), 'workflow text holds a CR (Workflow({ scriptPath }) refuses CRLF)')
  return import(`data:text/javascript;base64,${Buffer.from(wrap(src)).toString('base64')}`)
}
const SRC = fs.readFileSync(path.join(KIT, 'workflows', 'sdd-task.js'), 'utf8')
const task = await loadText(SRC)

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
  }
  commit() {
    this.head = sha(++this.n)
    return { sha: this.head, subject: `commit ${this.n}` }
  }
}
const itemIds = (prompt) => [...prompt.matchAll(/^- \[([^\]]+)\]/gm)].map((m) => m[1])
// over: { [label or label prefix]: (prompt, git, opts) => result | null }; exact label wins.
function responder(git, over = {}) {
  return (label, prompt, opts) => {
    const key = label in over ? label : Object.keys(over).find((k) => k.endsWith('*') && label.startsWith(k.slice(0, -1)))
    if (key) return over[key](prompt, git, opts)
    if (/^verify-head/.test(label)) return { revParse: `${git.head}\n`, catFile: `EXISTS ${git.head}\n` }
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
const finding = (id, extra = {}) => Object.assign({ id, severity: 'important', file: 'src/a.ts', line: '3', summary: `problem ${id}`, fix: 'fix it', planMandated: false, contestsRuling: '', kind: 'quality' }, extra)

// ---------- the runner ----------
const NO_REMOTE = 'the controller and the developer own the remote'
const READONLY = 'read-only on this checkout'
async function run(mod, args, respond, o = {}) {
  const calls = [], logs = [], violations = []
  const agent = async (prompt, opts) => {
    try {
      assert.ok(['haiku', 'sonnet', 'opus'].includes(opts.model), `agent ${opts.label} model ${opts.model}`)
      if (opts.model === 'haiku') assert.equal(opts.effort, undefined, `Haiku with effort on ${opts.label}`)
      else assert.ok(['low', 'medium', 'high'].includes(opts.effort) || o.allowHot, `bad effort ${opts.effort} on ${opts.label}`)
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
    const key = `${opts.label}\u0000${prompt}`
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
  const workflow = async () => {
    throw new Error('sdd-task must not nest')
  }
  const res = await mod.default(agent, parallel, () => {}, (m) => logs.push(m), args, workflow)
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
  assert.equal(find('implementer').model + '/' + find('implementer').effort, 'sonnet/medium')
  assert.equal(find('review').model + '/' + find('review').effort, 'opus/medium')
  assert.ok(res.ledgerLines.at(-1).includes('complete') && res.ledgerLines.at(-1).includes('budget standard'))
})

scenario('standard fix round: fixer, progress checker, verify-head, re-reviewer, gate', async () => {
  const git = new Git()
  const { res, labels, find } = await run(task, baseArgs(), responder(git, { review: () => ({ verdict: 'fail', findings: [finding('Q1')], cannotVerify: [] }) }))
  assert.equal(res.status, 'complete')
  assert.deepEqual(labels, ['implementer', 'verify-head-impl', 'review', 'gate-0', 'fixer-r1', 'progress-r1', 'verify-head-r1', 're-review-r1', 'gate-r1'])
  assert.ok(find('progress-r1').prompt.includes('run pnpm test once'))
  assert.ok(find('progress-r1').prompt.includes('vitest "Test Files"'))
  assert.ok(find('progress-r1').prompt.includes('biome-ignore'))
  assert.ok(!find('gate-r1').prompt.includes('fix-round checks'))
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
  const { res } = await run(task, baseArgs(), responder(git, { 'verify-head-impl': () => ({ revParse: 'deadbeef', catFile: 'MISSING' }) }))
  assert.equal(res.status, 'stopped')
  assert.equal(res.stopPoint, 'precondition:verifyHead')
})

scenario('implementer that moves no head stops at implementer (git decides, not its list)', async () => {
  const git = new Git()
  const { res } = await run(task, baseArgs(), responder(git, { implementer: (p, g) => ({ status: 'DONE', commits: [{ sha: sha(99), subject: 'x' }], head: sha(99), testSummary: 'x', concerns: [], questions: [] }) }))
  assert.equal(res.stopped, 'implementer')
  assert.ok(res.questions.some((q) => /still the base/.test(q)))
})

const COUPLING = [/pnpm/, /vitest/i, /biome/i, /\btsc\b/, /CJIS/, /\bFR-/, /master plan/, /#\d/]
scenario('dotnet profile on PowerShell: no queryModule coupling in any prompt, every stage', async () => {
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
  await assert.rejects(run(task, baseArgs({ profile: Object.assign({}, TS, { trailer: undefined }) }), none), /trailer is missing/)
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
  assert.ok(logs.some((l) => l.includes('profile ts-pnpm, kit 0.1.0')))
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
  assert.throws(() => extractBrief(PLAN, 'x'), /positive integer/)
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

scenario('build: refuses a missing kit, task, constraints, a dirty tree warns, several tasks warn', () => {
  const kitDir = path.join(TMP, 'kit-build2')
  install({ profile: JSON.stringify(Object.assign({}, DOTNET, { globalConstraints: undefined })), to: kitDir })
  const plan = path.join(TMP, 'plan2.md')
  fs.writeFileSync(plan, PLAN)
  const dirty = (repo, a) => ({ 'branch --show-current': 'main', 'rev-parse HEAD': sha(1), 'status --porcelain': ' M a.cs' })[a.join(' ')]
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
})

// ---------- run ----------
let failed = 0
for (const s of scenarios) {
  if (ONLY && !s.name.includes(ONLY)) continue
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
