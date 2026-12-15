// dispatch.mjs: the roles an installed kit's workflows call, so a tool that shows every seat's model and
// effort before a paid run (onetool's engine) asks the kit instead of keeping a table per kit version.
// install.mjs stamps the profile and kit into the two lines below and writes this file beside the
// installed workflows. No imports: the caller imports it and calls dispatch(name, args), nothing else.
//
// dispatch(name, args) -> [{ who, roles: [{ role, labels, model, effort? }], unknown? }]
//   name: 'sdd-task' | 'sdd-wave' | 'branch-review'; args: the Workflow args, as the workflow gets them.
//   labels: every label the workflow may pass agent() for the role (retries, fixer-r<n>, committer-r<n>,
//   verify-head-t<N> between a wave's tasks). model and effort: what the workflow resolves from the
//   stamped profile, args.profile, budget, tier and args.roles; no effort for haiku. A wave is one part
//   for its own calls, then a part per group of tasks whose roles come out the same. unknown: why a
//   part's roles are not known (roles is then []). Returns null for any other name.
// The harness (test/harness.mjs) holds this against the labels, models and efforts the workflows call.

// Stamped by scripts/install.mjs. Keep each on one line: the installer replaces the null.
const STAMPED_PROFILE = null // sdd-kit:profile
const KIT = null // sdd-kit:kit

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const obj = (v) => (isObj(v) ? v : {})
const str = (v) => typeof v === 'string' && v.trim() !== ''
// The workflows' merge: objects merge, arrays and scalars replace, null removes the key.
function merge(base, over) {
  const out = Object.assign({}, obj(base))
  for (const [k, v] of Object.entries(obj(over))) {
    if (v === null) delete out[k]
    else out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v
  }
  return out
}
const roleOf = (r) => (r.model === 'haiku' ? { model: 'haiku' } : Object.assign({}, r.model ? { model: r.model } : {}, r.effort ? { effort: r.effort } : {}))
const withRetry = (labels) => labels.flatMap((l) => [l, `${l}-retry`])
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
const given = (v) => v !== undefined && v !== null
function capArg(raw, dflt, lo, hi) {
  if (!given(raw)) return dflt
  const n = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : Number.NaN
  const v = Number.isFinite(n) ? Math.trunc(n) : dflt
  return Math.min(hi, Math.max(lo, v))
}

// ---------- sdd-task ----------
const TASK_PRESETS = {
  lean: { maxRounds: 1, checkerIsRuler: true, progressInGate: true, roles: {} },
  standard: { maxRounds: 1, checkerIsRuler: false, progressInGate: false, roles: {} },
  strict: {
    maxRounds: 2,
    checkerIsRuler: false,
    progressInGate: false,
    roles: { implementer: { model: 'opus', effort: 'medium' }, ruler: { model: 'opus', effort: 'medium' }, reReviewer: { model: 'opus', effort: 'medium' }, escalatedFixer: { model: 'opus', effort: 'high' } },
  },
}
const TASK_COMMON = {
  implementer: { model: 'sonnet', effort: 'medium' },
  reviewer: { model: 'opus', effort: 'medium' },
  ruler: { model: 'opus', effort: 'low' },
  checker: { model: 'sonnet', effort: 'low' },
  progressChecker: { model: 'sonnet', effort: 'low' },
  reReviewer: { model: 'sonnet', effort: 'medium' },
  gate: { model: 'sonnet', effort: 'low' },
  verifyHead: { model: 'haiku' },
  committer: { model: 'sonnet', effort: 'low' },
}
const LADDER = {
  'haiku/': { model: 'sonnet', effort: 'medium' },
  'sonnet/low': { model: 'sonnet', effort: 'medium' },
  'sonnet/medium': { model: 'sonnet', effort: 'high' },
  'sonnet/high': { model: 'opus', effort: 'medium' },
  'sonnet/xhigh': { model: 'opus', effort: 'medium' },
  'opus/low': { model: 'opus', effort: 'medium' },
  'opus/medium': { model: 'opus', effort: 'high' },
  'opus/high': { model: 'opus', effort: 'high' },
}

function taskRoles(args) {
  const a = obj(args)
  const profile = merge(STAMPED_PROFILE, a.profile)
  const tiers = obj(profile.tiers)
  const tier = str(a.tier) && a.tier !== 'ordinary' ? a.tier : 'ordinary'
  const tierCfg = tier === 'ordinary' ? {} : obj(tiers[tier])
  const preset = TASK_PRESETS[a.budget || tierCfg.budget || profile.budget || 'standard'] || TASK_PRESETS.standard
  const R = capArg(a.maxRounds, preset.maxRounds, 1, 8)
  const layers = [preset.roles, profile.roles, tierCfg.roles, a.roles].map(obj)
  const layered = (name) => layers.reduce((acc, l) => (l[name] ? Object.assign(acc, l[name]) : acc), {})
  const resolve = (name) => {
    if (name === 'fixer') return Object.assign({}, resolve('implementer'), layered('fixer'))
    if (name === 'escalatedFixer') {
      const f = resolve('fixer')
      return Object.assign({}, LADDER[`${f.model}/${f.effort || ''}`] || { model: f.model, effort: f.effort }, layered('escalatedFixer'))
    }
    return Object.assign({}, TASK_COMMON[name], layered(name))
  }
  const implemented = given(a.implemented)
  const rounds = range(1, R)
  const out = [
    ['implementer', implemented ? [] : ['implementer', 'implementer-retry', 'implementer-continue']],
    ['reviewer', ['review']],
    ['ruler', ['ruler-concerns', 'ruler-review', 'ruler-review-retry', ...rounds.map((r) => `ruler-r${r}`)]],
    ['checker', preset.checkerIsRuler ? [] : ['checker', 'checker-retry']],
    // From the third round the fixer may step up, under the same label; from the fourth it always does.
    ['fixer', ['fixer-pre', ...range(1, Math.min(R, 3)).map((r) => `fixer-r${r}`)]],
    ['escalatedFixer', range(3, R).map((r) => `fixer-r${r}`)],
    ['progressChecker', preset.progressInGate ? [] : ['progress-pre', ...rounds.map((r) => `progress-r${r}`)]],
    ['reReviewer', rounds.map((r) => `re-review-r${r}`)],
    ['gate', withRetry(['gate-0', ...rounds.map((r) => `gate-r${r}`)])],
    ['verifyHead', withRetry(['verify-head-impl', 'verify-head-pre', ...rounds.map((r) => `verify-head-r${r}`)])],
    ['committer', a.commit === 'controller' && !implemented ? ['committer', 'committer-check', 'committer-pre', ...rounds.map((r) => `committer-r${r}`)] : []],
  ]
  return out.filter(([, labels]) => labels.length).map(([role, labels]) => Object.assign({ role, labels }, roleOf(resolve(role))))
}

// ---------- branch-review ----------
const REVIEW_ORDER = ['lean', 'standard', 'strict']
const REVIEW_PRESETS = {
  lean: { reviewer: { model: 'opus', effort: 'medium' }, ruler: { model: 'opus', effort: 'low' }, fixer: { model: 'sonnet', effort: 'medium' }, progressChecker: { model: 'sonnet', effort: 'low' }, reReviewer: { model: 'sonnet', effort: 'medium' }, verifyHead: { model: 'haiku' } },
  standard: { reviewer: { model: 'opus', effort: 'medium' }, ruler: { model: 'opus', effort: 'low' }, fixer: { model: 'opus', effort: 'medium' }, progressChecker: { model: 'sonnet', effort: 'low' }, reReviewer: { model: 'opus', effort: 'medium' }, verifyHead: { model: 'haiku' } },
  strict: { reviewer: { model: 'opus', effort: 'high' }, ruler: { model: 'opus', effort: 'medium' }, fixer: { model: 'opus', effort: 'medium' }, progressChecker: { model: 'sonnet', effort: 'low' }, reReviewer: { model: 'opus', effort: 'high' }, verifyHead: { model: 'haiku' } },
}

function reviewRoles(args) {
  const a = obj(args)
  const profile = merge(STAMPED_PROFILE, a.profile)
  const review = obj(profile.review)
  const tiers = obj(profile.tiers)
  const tierCfg = str(a.tier) && a.tier !== 'ordinary' ? obj(tiers[a.tier]) : {}
  const slices = (Array.isArray(a.slices) ? a.slices : []).map((s) => {
    const o = obj(s)
    const files = Array.isArray(o.files) ? o.files.filter(str) : []
    const budget = o.budget || obj(tiers[o.tier]).budget || 'standard'
    return { tier: String(o.tier || ''), files, budget: REVIEW_PRESETS[budget] ? budget : 'standard' }
  }).filter((s) => s.files.length)
  const strictest = slices.reduce((acc, s) => (REVIEW_ORDER.indexOf(s.budget) > REVIEW_ORDER.indexOf(acc) ? s.budget : acc), slices.length ? 'lean' : '')
  const preset = REVIEW_PRESETS[a.budget || tierCfg.budget || strictest || review.budget || profile.budget || 'standard'] || REVIEW_PRESETS.standard
  const fastMax = Number.isInteger(review.fastPathMaxLines) && review.fastPathMaxLines >= 0 ? review.fastPathMaxLines : 50
  const fast = Number.isInteger(a.reviewedLines) && a.reviewedLines >= 0 && a.reviewedLines <= fastMax
  const own = obj(review.roles)
  const over = obj(a.roles)
  const role = (name) => roleOf(Object.assign({}, preset[name], own[name], over[name]))
  const out = []
  if (slices.length && !fast) {
    for (const s of slices) {
      const name = `reviewer-${s.tier}`
      out.push(Object.assign({ role: name, labels: withRetry([name]) }, roleOf(Object.assign({}, REVIEW_PRESETS[s.budget].reviewer, own.reviewer, own[name], over.reviewer, over[name]))))
    }
  } else out.push(Object.assign({ role: 'reviewer', labels: withRetry(['reviewer']) }, role('reviewer')))
  out.push(
    Object.assign({ role: 'ruler', labels: ['ruler'] }, role('ruler')),
    Object.assign({ role: 'fixer', labels: withRetry(['fixer']) }, role('fixer')),
    Object.assign({ role: 'progressChecker', labels: ['progress'] }, role('progressChecker')),
    Object.assign({ role: 'reReviewer', labels: ['re-reviewer'] }, role('reReviewer')),
    Object.assign({ role: 'verifyHead', labels: withRetry(['verify-head-review', 'verify-head-fix']) }, role('verifyHead')),
  )
  return out
}

// ---------- sdd-wave ----------
// The keys sdd-wave hands each task's sdd-task run that decide its roles.
const WAVE_KEYS = ['profile']
const DEFAULT_KEYS = ['budget', 'tier', 'ui', 'maxAgents', 'maxRounds', 'commit', 'timeoutMin']
const TASK_KEYS = [...DEFAULT_KEYS, 'implemented']
const fwd = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '')
function waveParts(args) {
  const a = obj(args)
  const tasks = Array.isArray(a.tasks) ? a.tasks.map(obj) : []
  const out = []
  // The wave reads git after each task but the last.
  const between = tasks.slice(0, -1)
  if (between.length) out.push({ who: 'the wave', roles: [Object.assign({ role: 'verifyHead', labels: between.map((t) => `verify-head-t${String(t.task)}`) }, roleOf(Object.assign({ model: 'haiku' }, obj(obj(a.roles).verifyHead))))] })
  const ids = tasks.map((t) => String(t.task))
  // A task script named in the args is this kit's only when it is the one beside this file.
  if (str(a.sddTaskPath) && !(KIT && str(KIT.dir) && fwd(a.sddTaskPath).toLowerCase() === `${fwd(KIT.dir)}/sdd-task.js`.toLowerCase())) {
    out.push({ who: `${ids.length === 1 ? 'task' : 'tasks'} ${ids.join(', ')} (task script not known)`, roles: [], unknown: `the args' sddTaskPath ${a.sddTaskPath} is not this kit's sdd-task, so the calls it makes are not known` })
    return out
  }
  const groups = new Map()
  for (const t of tasks) {
    const ca = {}
    for (const k of WAVE_KEYS) if (given(a[k])) ca[k] = a[k]
    for (const k of TASK_KEYS) if (given(t[k])) ca[k] = t[k]
    for (const k of DEFAULT_KEYS) if (!(k in ca) && given(a[k])) ca[k] = a[k]
    if (a.roles || t.roles) {
      const roles = {}
      for (const src of [obj(a.roles), obj(t.roles)]) for (const [k, v] of Object.entries(src)) roles[k] = Object.assign({}, roles[k], obj(v))
      ca.roles = roles
    }
    const roles = taskRoles(ca)
    const key = JSON.stringify(roles)
    const g = groups.get(key) || { tasks: [], roles }
    g.tasks.push(String(t.task))
    groups.set(key, g)
  }
  for (const g of groups.values()) out.push({ who: `${g.tasks.length > 1 ? 'tasks' : 'task'} ${g.tasks.join(', ')} (sdd-task)`, roles: g.roles })
  return out
}

export function dispatch(name, args) {
  if (name === 'sdd-task') return [{ who: 'sdd-task', roles: taskRoles(args) }]
  if (name === 'branch-review') return [{ who: 'branch-review', roles: reviewRoles(args) }]
  if (name === 'sdd-wave') return waveParts(args)
  return null
}
