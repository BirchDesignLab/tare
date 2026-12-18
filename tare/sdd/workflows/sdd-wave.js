export const meta = {
  name: 'sdd-wave',
  description: 'Run the tasks of one wave through sdd-task in order, carrying rulings and carryForward from task to task',
  whenToUse: 'Several plan tasks on one branch, back to back; stops at the first task that does not complete',
  phases: [{ title: 'Wave', detail: 'one nested sdd-task run per task, in order, with a verifyHead read between tasks' }],
}

/*
 * sdd-wave (tare sdd): the tasks of one wave in order, each a nested sdd-task run (one level of
 * nesting). Generic workflow; reference: tare/sdd/CONTROLLER.md. Test the
 * control flow after any edit: node tare/sdd/test/harness.mjs
 *
 * The profile and the kit are stamped by scripts/install.mjs, like sdd-task. The nested sdd-task is
 * KIT.dir/sdd-task.js, an absolute path stamped at install: a relative scriptPath resolves against
 * the session cwd, which a cd moves. A user-level install (install.mjs --user, KIT.scope "user")
 * nests sdd-task by name instead, and its profile comes whole in args.profile. args.sddTaskPath
 * overrides either and must be absolute (a relative one throws before anything runs). Build the args with scripts/sdd-args.mjs build --wave <name>.
 *
 * Invoke: Workflow({ scriptPath: "<abs>/sdd-wave.js", args: {
 *   wave: "w4", repoDir, branch, base: "<full sha, HEAD before the first task>",
 *   workDir, scratchRoot,                                    // required
 *   globalConstraints?, trailer?,                            // else the profile's
 *   ledgerPath?, requirementsDoc?, profile?,                 // passed to every task
 *   budget?, tier?, maxAgents?, maxRounds?, ui?, commit?,    // wave defaults; a task's own value wins
 *   roles?: { ... },                                         // wave defaults; a task's roles merge per role
 *   sddTaskPath?: "<absolute path to sdd-task.js>",
 *   tasks: [{ task: 17, title, briefPath, specRefs?, ticket?, ids?, carries?, reportPath?, runLabel?,
 *             budget?, tier?, ui?, criticFocus?, maxAgents?, maxRounds?, roles?, implemented?, commit? }, ...],
 *   answers?: { "18": [{ at, text?, decisions? }] },         // per task, only on a re-run after a stop
 *   carried?: ["- Task 17 carry forward: ..."]               // a follow-on run: the carried of the run before
 * } })
 * Between tasks the script adds, to the next task's carries, each earlier task's carryForward items
 * (always) and its stands and verified ruler and controller rulings (precedents; the most recent
 * RULING_CAP lines), and sets the next base to the previous head. A fix ruling is settled inside its
 * own task and is not forwarded. The only agent the wave itself runs is verifyHead (Haiku): between
 * two tasks it reads git rev-parse HEAD and git cat-file, and the next task's base is that value,
 * never a head an earlier agent reported. The wave stops at the first task whose status is not
 * "complete". Nothing here pushes, merges or writes to a remote.
 *
 * Returns { wave, status: "complete" | "stopped" | "parked", stoppedTask?, stop?, base, head, tasks:
 * [sdd-task result without ledgerLines], totals (agents: the tasks' agent calls plus the wave's),
 * carried, ledgerLines }: every task's lines in order plus one "- Wave <w>: ..." line (append them
 * with scripts/append-ledger.mjs). carried is the flow so far: after a parked task or a thrown child,
 * adjudicate, then run the remaining tasks as a new sdd-wave with base: head and carried: carried.
 * Answering a stop: keep every arg identical, add answers["<stoppedTask>"] exactly as for sdd-task,
 * and re-run with resumeFromRunId and the full args; earlier tasks replay from cache.
 */

// Stamped by scripts/install.mjs. Keep each on one line: the installer replaces the null.
const STAMPED_PROFILE = null // sdd-kit:profile
const KIT = null // sdd-kit:kit

// ---------- arguments ----------
const A = args || {}
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
// Objects merge, arrays and scalars replace, null removes the key (the same rule as sdd-task).
function merge(base, over) {
  const out = Object.assign(Object.create(null), isObj(base) ? base : {})
  for (const [k, v] of Object.entries(isObj(over) ? over : {})) {
    if (v === null) delete out[k]
    else out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v
  }
  return out
}
const fail = (m) => {
  throw new Error(`sdd-wave: ${m}`)
}
if (A.profile !== undefined && A.profile !== null && !isObj(A.profile)) fail('profile must be an object when given')
const PROFILE = merge(STAMPED_PROFILE, A.profile)
const TIERS = Object.assign(Object.create(null), isObj(PROFILE.tiers) ? PROFILE.tiers : {})
const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
const fwd = (p) => String(p).replace(/\\/g, '/')
for (const k of ['wave', 'repoDir', 'branch', 'base', 'workDir', 'scratchRoot']) {
  if (blank(A[k])) fail(`required arg "${k}" is missing or empty (build the args with scripts/sdd-args.mjs build --wave)`)
}
if (!/^[0-9a-f]{40}$/.test(String(A.base))) fail('base must be a full 40-hex sha (git rev-parse HEAD before the first task)')
if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(String(A.wave))) fail('wave must be letters, digits, dot, dash and underscore, at most 40 characters')
if (!Array.isArray(A.tasks) || !A.tasks.length) fail('tasks must be a non-empty list of task entries')
if (Object.hasOwn(A, 'implemented')) fail('implemented belongs on a task entry, not on the wave')
const seen = new Set()
const labels = new Set()
A.tasks.forEach((t, i) => {
  if (!isObj(t)) fail(`tasks[${i}] is not an object`)
  for (const k of ['task', 'title', 'briefPath']) if (blank(t[k])) fail(`tasks[${i}].${k} is missing or empty`)
  for (const k of ['base', 'waveBase', 'answers']) {
    if (k in t) fail(`tasks[${i}].${k} is set by the wave (${{ base: 'the previous task head', waveBase: 'the wave base' }[k] || 'use answers["<task>"] at the top level'}); remove it`)
  }
  const key = String(t.task)
  if (seen.has(key)) fail(`duplicate task ${key} in tasks`)
  seen.add(key)
  const label = t.runLabel || `${A.wave}-t${t.task}`
  if (labels.has(label)) fail(`tasks[${i}] repeats run label "${label}"`)
  labels.add(label)
})
const ANSWERS = A.answers === undefined || A.answers === null ? {} : A.answers
if (!isObj(ANSWERS)) fail('answers must be an object keyed by task number')
for (const k of Object.keys(ANSWERS)) if (!seen.has(k)) fail(`answers for task ${k}, which is not in tasks`)
if (A.carried !== undefined && A.carried !== null && (!Array.isArray(A.carried) || A.carried.some((l) => typeof l !== 'string'))) {
  fail('carried must be a list of strings (the carried of an earlier sdd-wave result)')
}

// ---------- the nested sdd-task: an absolute path, or by name for a user-level install ----------
const isAbsolute = (p) => /^(?:[A-Za-z]:[\\/]|[\\/])/.test(String(p))
let SDD_TASK
if (!blank(A.sddTaskPath)) {
  if (!isAbsolute(A.sddTaskPath)) fail(`sddTaskPath "${A.sddTaskPath}" is relative; pass an absolute path (a relative scriptPath resolves against the session cwd, not this script's folder)`)
  SDD_TASK = fwd(A.sddTaskPath)
} else if (KIT && KIT.scope === 'user') SDD_TASK = 'sdd-task'
else if (KIT && !blank(KIT.dir)) SDD_TASK = `${fwd(KIT.dir).replace(/\/+$/, '')}/sdd-task.js`
else fail('no sdd-task path: this sdd-wave is not stamped (install it with scripts/install.mjs) and args.sddTaskPath is not given')

// ---------- profile pieces the wave uses ----------
const SHELL = PROFILE.shell || 'bash'
if (!['bash', 'powershell'].includes(SHELL)) fail(`profile.shell must be "bash" or "powershell", got ${JSON.stringify(SHELL)}`)
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const NO_REMOTE_CMDS = PROFILE.noRemote === undefined ? ['git push', 'gh pr (any subcommand)', 'gh api writes', 'glab mr', 'az repos pr'] : PROFILE.noRemote
if (!Array.isArray(NO_REMOTE_CMDS) || NO_REMOTE_CMDS.some(blank)) fail('profile.noRemote must be a list of non-empty strings')
const NO_REMOTE = `Never run ${and(NO_REMOTE_CMDS.concat(['git merge into another branch']))}; the controller and the developer own the remote.`

// Rulings forwarded as precedents are capped (most recent kept); carry-forward lines never are.
const RULING_CAP = 30
const W = String(A.wave)
const short = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 3)}...` : t
}
const h7 = (s) => String(s || '').slice(0, 7)
// The wave's own ledger lines name their run, as sdd-task's do: "[<run label>@<base>]".
const runTag = (label, b) => ` [${label}@${h7(b)}]`
const taskLabel = (t) => t.runLabel || `${W}-t${t.task}`

// ---------- roles ----------
// The wave's only agent is verifyHead; the same rules as sdd-task's role() (no effort on Haiku).
const MODELS = ['haiku', 'sonnet', 'opus']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
if (A.roles !== undefined && A.roles !== null && !isObj(A.roles)) fail('roles must be an object of role overrides')
function role(name) {
  const r = Object.assign({ model: 'haiku' }, (A.roles && A.roles[name]) || {})
  if (!MODELS.includes(r.model)) fail(`role "${name}" model "${r.model}" is not one of ${MODELS.join(', ')}`)
  if (r.model === 'haiku') return { model: 'haiku' }
  if (!EFFORTS.includes(r.effort)) fail(`role "${name}" (${r.model}) needs an effort of ${EFFORTS.join(', ')}`)
  return { model: r.model, effort: r.effort }
}
role('verifyHead') // validate the override now, before any task runs

// ---------- flow between tasks ----------
const isRuling = (l) => / ruling T[^/\s]+\//.test(l)
function flowText(lines) {
  const rulings = lines.filter(isRuling)
  const drop = Math.max(0, rulings.length - RULING_CAP)
  if (!drop) return lines.join('\n')
  const dropped = new Set(rulings.slice(0, drop))
  return [`(${drop} earlier ruling line(s) omitted; the ledger has them)`, ...lines.filter((l) => !dropped.has(l))].join('\n')
}

// Only defined values reach sdd-task, so an unset option stays unset there (the profile decides).
const WAVE_KEYS = ['repoDir', 'branch', 'workDir', 'scratchRoot', 'ledgerPath', 'globalConstraints', 'trailer', 'requirementsDoc', 'profile']
const TASK_KEYS = ['task', 'title', 'ticket', 'ids', 'specRefs', 'briefPath', 'budget', 'tier', 'ui', 'criticFocus', 'maxAgents', 'maxRounds', 'implemented', 'commit', 'timeoutMin']
const DEFAULT_KEYS = ['budget', 'tier', 'ui', 'maxAgents', 'maxRounds', 'commit', 'timeoutMin']
function childArgs(t, base, flow) {
  const out = {}
  const put = (k, v) => {
    if (v !== undefined && v !== null) out[k] = v
  }
  for (const k of WAVE_KEYS) put(k, A[k])
  for (const k of TASK_KEYS) put(k, t[k])
  for (const k of DEFAULT_KEYS) if (!(k in out)) put(k, A[k])
  // the report carries the run label, as every work file does, so two waves never share one
  const runLabel = taskLabel(t)
  put('reportPath', t.reportPath || `${fwd(A.workDir).replace(/\/+$/, '')}/${runLabel}-report.md`)
  put('runLabel', runLabel)
  put('base', base)
  // every task knows where the wave began, so an earlier task's change is never "pre-existing" (centimanus#83)
  put('waveBase', A.base)
  const carries = [t.carries, flow.length ? `Earlier in this wave (sdd-wave). Carry-forward lines are obligations on this task; ruling lines are precedents from earlier tasks (ids prefixed T<n>/, not this task's items):\n${flowText(flow)}` : '']
    .filter((x) => !blank(x))
    .join('\n\n')
  if (carries) out.carries = carries
  if (A.roles || t.roles) {
    const roles = {}
    for (const src of [A.roles || {}, t.roles || {}]) for (const [k, v] of Object.entries(src)) roles[k] = Object.assign({}, roles[k] || {}, v)
    out.roles = roles
  }
  if (Object.hasOwn(ANSWERS, t.task)) out.answers = ANSWERS[t.task]
  return out
}

// Check even an overridden default and the last task before the first child can commit.
const TASK_ROLES = ['implementer', 'reviewer', 'ruler', 'checker', 'fixer', 'escalatedFixer', 'progressChecker', 'reReviewer', 'gate', 'verifyHead', 'committer']
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''
function checkOverrides(o, where) {
  const { timeoutMin, budget, tier, commit, roles } = o
  if (timeoutMin != null && !(Number.isInteger(timeoutMin) && timeoutMin >= 1 && timeoutMin <= 1440)) fail(`${where}.timeoutMin must be a whole number of minutes from 1 to 1440`)
  if (budget != null && !['lean', 'standard', 'strict'].includes(budget)) fail(`${where}.budget must be lean, standard or strict`)
  if (tier != null && tier !== 'ordinary' && !isObj(TIERS[tier])) fail(`${where}.tier "${tier}" is not in profile.tiers`)
  if (commit != null && !['implementer', 'none', 'controller'].includes(commit)) fail(`${where}.commit must be implementer, none or controller`)
  if (roles != null && !isObj(roles)) fail(`${where}.roles must be an object`)
  for (const [name, r] of Object.entries(roles || {})) {
    if (!TASK_ROLES.includes(name) || !isObj(r)) fail(`${where}.roles.${name} must be an override for a known role`)
    if ('model' in r && !MODELS.includes(r.model)) fail(`${where}.roles.${name}.model is invalid`)
    if ('effort' in r && !EFFORTS.includes(r.effort)) fail(`${where}.roles.${name}.effort is invalid`)
  }
}
function checkAnswers(c) {
  const list = Array.isArray(c.answers) ? c.answers : [c.answers]
  const where = `answers["${c.task}"]`
  if (!list.length) fail(`${where} is an empty list`)
  list.forEach((e, i) => {
    const at = e?.at
    const key = `${where}[${i}]`
    if (!/^(implementer|committer|ruler-concerns|fixer-pre|review|ruler-review|fixer-r[1-9]\d*|gate-0|gate-r[1-9]\d*|budget|precondition(:(implementer|checker|ruler-review|verifyHead|gate-0|gate-r[1-9]\d*))?)$/.test(at)) fail(`${key}.at is not a stop point`)
    if (c.implemented && ['implementer', 'precondition:implementer'].includes(at)) fail(`${key} cannot apply with implemented`)
    if (at === 'committer' && c.commit !== 'controller') fail(`${key} needs commit "controller"`)
    const decisions = Array.isArray(e.decisions) ? e.decisions : []
    if (!nonEmpty(e.text) && !decisions.length) fail(`${key} needs text or decisions`)
    if (e.noCode !== undefined && e.noCode !== false && !(e.noCode === true && /^fixer-r/.test(at) && nonEmpty(e.text))) fail(`${key}.noCode needs a fixer round and text`)
    if (at === 'precondition' && decisions.length) fail(`${key} needs a specific precondition for decisions`)
    for (const d of decisions) {
      if (typeof d?.item !== 'string' || !['fix', 'stands', 'verified'].includes(d.decision) || typeof d.reason !== 'string') fail(`${key} has an invalid decision`)
    }
  })
}
checkOverrides(A, 'wave')
A.tasks.forEach((t, i) => {
  const where = `tasks[${i}]`
  checkOverrides(t, where)
  const c = childArgs(t, A.base, [])
  for (const k of ['runLabel', 'reportPath']) if (blank(c[k])) fail(`${where}.${k} is empty`)
  if (c.criticFocus !== undefined && !nonEmpty(c.criticFocus)) fail(`${where}.criticFocus must be a non-empty string`)
  if (c.implemented !== undefined) {
    if (!nonEmpty(c.implemented.head)) fail(`${where}.implemented.head is missing or empty`)
    if (c.commit && c.commit !== 'implementer') fail(`${where}.implemented cannot apply with commit "${c.commit}"`)
  }
  // Only verifyHead has no default effort in the child.
  const verify = Object.assign({}, PROFILE.roles?.verifyHead, TIERS[c.tier]?.roles?.verifyHead, c.roles?.verifyHead)
  if (verify.model && verify.model !== 'haiku' && !verify.effort) fail(`${where}.roles.verifyHead needs an effort`)
  if (c.answers != null) checkAnswers(c)
})

// ---------- verifyHead ----------
// One Haiku agent reads git; only a 40-hex sha it confirmed exists is accepted (exactly one 40-hex
// run in revParse, tolerating a wrapped answer, and "EXISTS <that sha>" in catFile). The child head
// is compared, never used: a child sha that differs stops the wave. Returns { head } or { problem }.
const SHA40_IN = /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g
function confirmedSha(revParse, catFile) {
  const found = String(revParse || '').match(SHA40_IN) || []
  if (found.length !== 1) return null
  const sha = found[0]
  return new RegExp(`(?<![A-Za-z])EXISTS ${sha}(?![0-9a-f])`).test(String(catFile || '')) ? sha : null
}
const REPO = fwd(A.repoDir)
const SHELL_NAME = SHELL === 'powershell' ? 'PowerShell' : 'bash (Git Bash on Windows)'
const CAT_FILE = SHELL === 'powershell'
  ? `$sha = git -C "${REPO}" rev-parse HEAD; git -C "${REPO}" cat-file -e "$sha^{commit}"; if ($LASTEXITCODE -eq 0) { "EXISTS $sha" } else { "MISSING" }`
  : `sha=$(git -C "${REPO}" rev-parse HEAD) && git -C "${REPO}" cat-file -e "$sha^{commit}" && echo "EXISTS $sha" || echo MISSING`
const VERIFY_HEAD = {
  type: 'object',
  properties: {
    revParse: { type: 'string', description: 'the raw stdout of git rev-parse HEAD, copied exactly' },
    catFile: { type: 'string', description: 'the raw stdout of the cat-file check: EXISTS <sha> or MISSING' },
  },
  required: ['revParse', 'catFile'],
}
let verifyCalls = 0
async function verifyHead(childHead, label) {
  const prompt = [
    `Read-only git check in ${REPO}. Run these two commands in ${SHELL_NAME} and return the raw stdout of each, copied exactly, with no interpretation. Change nothing.`,
    `1. git -C "${REPO}" rev-parse HEAD`,
    `2. ${CAT_FILE}`,
    'Return revParse (the stdout of command 1) and catFile (the stdout of command 2).',
    'Rules:',
    '- Never dispatch subagents. Finish every command before you reply.',
    `- ${NO_REMOTE}`,
  ].join('\n')
  verifyCalls++
  const v = await agent(prompt, { label, phase: 'Wave', schema: VERIFY_HEAD, ...role('verifyHead') })
  const head = confirmedSha(v && v.revParse, v && v.catFile)
  if (!head) {
    const shown = v ? JSON.stringify({ revParse: String(v.revParse).slice(0, 60), catFile: String(v.catFile).slice(0, 20) }) : 'no result'
    return { problem: `verifyHead: ${label} did not return a 40-hex sha that exists in git (${shown}); fix the repository in ${REPO}, then start a fresh sdd-wave with base set to git rev-parse HEAD and carried set to the returned carried` }
  }
  const c = String(childHead || '').trim().toLowerCase()
  if (c && !(c.length >= 7 && head.startsWith(c))) {
    // sdd-task's head comes from git, so a sha that differs means HEAD moved after the task finished:
    // a commit no task made would join the next task's range. A head that is no sha (the smoke stub's)
    // is only logged.
    if (/^[0-9a-f]{7,40}$/.test(c)) {
      return { problem: `verifyHead: ${label}: git HEAD ${head} is not ${c}, the head the task finished at, so a commit no task of this wave made is on the branch: another session may have committed in ${REPO}. Check git log ${c}..HEAD; reset that commit away or keep it, then start a fresh sdd-wave with base set to git rev-parse HEAD and carried set to the returned carried` }
    }
    log(`agent-reported head ${c.slice(0, 16)}... differs from git; using git`)
  }
  return { head }
}

// ---------- run ----------
phase('Wave')
log(`wave ${W}: ${A.tasks.length} task(s) (${A.tasks.map((t) => t.task).join(', ')}) on ${A.branch} from ${h7(A.base)}; each runs as a nested ${SDD_TASK}; profile ${PROFILE.name || '(unnamed)'}${KIT ? `, kit ${KIT.version}` : ', unstamped'}`)
const results = []
const flow = (A.carried || []).slice()
const ledger = []
let base = A.base
let stop = null
for (const t of A.tasks) {
  const ca = childArgs(t, base, flow)
  log(`wave ${W}: Task ${t.task} starts from ${h7(base)}${flow.length ? `, with ${flow.length} line(s) carried from earlier tasks` : ''}${ca.answers ? ', with controller answers' : ''}`)
  let res = null
  let problem = ''
  try {
    res = await workflow(isAbsolute(SDD_TASK) ? { scriptPath: SDD_TASK } : SDD_TASK, ca)
  } catch (e) {
    const msg = e && e.message ? e.message : String(e)
    // A run the user stopped is not a task result; sdd-task's own argument errors are.
    if (/abort|cancel|budget/i.test(msg) && !/^sdd-task: /.test(msg)) throw e
    problem = `sdd-task threw: ${msg}`
  }
  if (!res || typeof res !== 'object') {
    problem = problem || 'sdd-task returned no result'
    results.push({ task: t.task, status: 'stopped', base, head: base, problem })
    stop = { task: t.task, status: 'stopped', problem }
    ledger.push(`- Task ${t.task}: stopped at sdd-task (${short(problem, 300)}); controller action needed${runTag(taskLabel(t), base)}`)
    break
  }
  const { ledgerLines, ...summary } = res
  results.push(summary)
  ledger.push(...(Array.isArray(ledgerLines) ? ledgerLines : []))
  log(`wave ${W}: Task ${t.task} ${res.status} at ${h7(res.head)}, ${res.rounds || 0} fix round(s), ${res.agents || 0} agent(s)`)
  if (res.status !== 'complete') {
    stop = {
      task: t.task,
      status: res.status,
      stopped: res.stopped,
      stopPoint: res.stopPoint,
      problem: res.problem,
      questions: res.questions || [],
      escalated: res.escalated || [],
      parked: res.parked || [],
    }
    break
  }
  // The completed task's obligations enter the flow before the verify read, so a verify stop still returns them in carried.
  for (const c of res.carryForward || []) flow.push(`- Task ${t.task} carry forward: ${short(c, 400)}`)
  for (const r of res.rulings || []) {
    // Checker rulings are verified checks; a fix ruling was settled inside its own task.
    if (r.source === 'checker' || r.decision === 'fix') continue
    flow.push(`- Task ${t.task} ruling T${t.task}/${r.item} (${r.source}): ${r.decision}: ${short(r.reason, 240)}`)
  }
  if (t === A.tasks[A.tasks.length - 1]) {
    base = res.head // no later task: nothing to carry the head into
  } else {
    const v = await verifyHead(res.head, `verify-head-t${t.task}`)
    if (v.problem) {
      log(`wave ${W}: ${v.problem}`)
      stop = { task: t.task, status: 'stopped', stopped: 'precondition', stopPoint: 'precondition:verifyHead', problem: v.problem, questions: [], escalated: [], parked: [] }
      ledger.push(`- Task ${t.task}: complete, but the wave stopped: ${short(v.problem, 300)}; controller action needed${runTag(taskLabel(t), base)}`)
      break
    }
    base = v.head
  }
}

// ---------- return ----------
const done = results.filter((r) => r.status === 'complete')
const totals = {
  tasks: A.tasks.length,
  run: results.length,
  completed: done.length,
  rounds: results.reduce((s, r) => s + (r.rounds || 0), 0),
  escalations: results.reduce((s, r) => s + (r.escalated || []).length, 0),
  parked: results.reduce((s, r) => s + (r.parked || []).length, 0),
  deferredMinors: results.reduce((s, r) => s + (r.deferredMinors || []).length, 0),
  agents: results.reduce((s, r) => s + (r.agents || 0), 0) + verifyCalls,
}
const head = results.length ? results[results.length - 1].head || base : base
if (stop) {
  log(`wave ${W}: stopped at Task ${stop.task} (${stop.status}${stop.stopped ? `: ${stop.stopped}` : ''}); answer with answers["${stop.task}"] and re-run with the full args`)
  ledger.push(`- Wave ${W}: stopped at Task ${stop.task} (${stop.status}${stop.stopped ? `: ${stop.stopped}` : ''}; ${done.length} of ${A.tasks.length} task(s) complete, head ${h7(head)}); controller action needed${runTag(W, A.base)}`)
  return { wave: W, status: stop.status === 'parked' ? 'parked' : 'stopped', stoppedTask: stop.task, stop, base: A.base, head, tasks: results, totals, carried: flow, ledgerLines: ledger }
}
log(`wave ${W}: complete, ${done.length} task(s), ${totals.rounds} fix round(s), ${totals.deferredMinors} deferred minor(s), ${totals.agents} agent(s)`)
ledger.push(`- Wave ${W}: complete (Tasks ${A.tasks.map((t) => t.task).join(', ')}; commits ${h7(A.base)}..${h7(head)}; ${totals.rounds} fix round(s); ${totals.agents} agent(s))${runTag(W, A.base)}`)
return { wave: W, status: 'complete', base: A.base, head, tasks: results, totals, carried: flow, ledgerLines: ledger }
