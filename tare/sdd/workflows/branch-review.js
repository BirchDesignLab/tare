export const meta = {
  name: 'branch-review',
  description: 'Whole-branch review of a finished branch, one ruled fix pass, one re-review, and an optional review artifact',
  whenToUse: 'Once per branch (or PR) after every task on it has run through sdd-task, before it merges',
  phases: [
    { title: 'Review', detail: 'whole-branch review against the plan, the spec and the ledger (or a fast-path or sliced review)' },
    { title: 'Rule', detail: 'ruler on plan-mandated or contested findings' },
    { title: 'Fix', detail: 'one fixer pass with the complete findings list, then the progress checker' },
    { title: 'Re-review', detail: 'one fresh re-review of the fix diff; writes the artifact on approve' },
  ],
}

/*
 * branch-review (tare sdd): whole-branch review, one ruled fix pass, one re-review, and an optional
 * review artifact. Generic workflow; reference: tare/sdd/CONTROLLER.md.
 * Test the control flow after any edit: node tare/sdd/test/harness.mjs
 *
 * The profile (verify commands, shell, guards, requirements, tiers, no-remote list, trailer, and
 * review: { roles, artifactDir, fastPathMaxLines }) is stamped by scripts/install.mjs; args.profile
 * overrides it field by field. Nothing here talks to a code host: the PR number is a label only.
 *
 * Invoke (always an absolute scriptPath): Workflow({ scriptPath: "<abs>/branch-review.js", args: {
 *   base: "<merge-base sha>", head: "<branch head sha>", repoDir, branch,
 *   workDir, scratchRoot, runLabel,                       // required
 *   planPath,                                             // required unless contextPath is given
 *   trailer?,                                             // else profile.trailer; neither: no attribution line
 *   pr?: 32,                                              // optional: named in prompts only
 *   ledgerPath?, specPath?, requirementsDoc?, questions?: ["..."], focusFiles?: ["..."],
 *   contextPath?,         // a controller-written excerpt that replaces the whole plan and ledger
 *   slices?: [{ tier: "gate", files: [...], budget? }, { tier: "critical", files: [...] }],
 *                         // one reviewer per slice, in order; the last one may write the artifact
 *   reviewedLines?: 12,   // added plus deleted lines under review; <= fastPathMaxLines runs one reviewer
 *   artifactPath?,        // repo-relative; default <profile.review.artifactDir>/<branch, "/" to "-">.md;
 *                         // with neither, no artifact is written and approve is the outcome
 *   budget?: "lean" | "standard" | "strict", tier?: "<a key of profile.tiers>",
 *   roles?: { reviewer: { model, effort }, "reviewer-<slice tier>": {...}, ... },
 *   date?: "MM-DD-YY", answers?: [{ at, text?, decisions? }], profile?: { ... }
 * } })
 *
 * Roles (no default is xhigh or max): budget lean: reviewer opus/medium, ruler opus/low, fixer
 * sonnet/medium, progressChecker sonnet/low, reReviewer sonnet/medium. standard: reviewer
 * opus/medium, ruler opus/low, fixer opus/medium, progressChecker sonnet/low, reReviewer
 * opus/medium. strict: reviewer opus/high, ruler opus/medium, fixer opus/medium, progressChecker
 * sonnet/low, reReviewer opus/high. verifyHead is Haiku in all three. Precedence: preset <
 * profile.review.roles < args.roles; a slice reviewer starts from its slice's budget, and
 * roles["reviewer-<tier>"] wins over roles.reviewer. Budget: args.budget > the tier's budget > the
 * strictest slice budget > profile.review.budget > profile.budget > standard.
 *
 * Returns { verdict: "approve" | "fixes", reviewedSha, artifactWritten, artifactPath, findings,
 * residual, concerns, answers, declined, rulings, supersededRulings, fixCommits?, strayArtifact?,
 * answersUnconsumed?, stopped?, stopPoint?, problem?, escalated?, questions? }.
 * Shas come only from verifyHead (Haiku: git rev-parse and git cat-file), never from a reviewer,
 * fixer or progress checker field; a reported sha that differs is logged.
 * It reviews whatever is on base..head (a branch holds commits of many hands), so it has no foreign-commit
 * range guard like sdd-task. Its one fix pass checks only that HEAD is the fixer's own; a stray beneath
 * the fixer's commit shows in the fix diff the re-reviewer reads.
 *   verdict "approve" with artifactWritten (or with no artifact configured): done; commit the
 *     artifact if there is one (it records reviewedSha, so the artifact commit sits on top).
 *   verdict "approve" without artifactWritten when an artifact is configured: re-run the review;
 *     never hand-write the artifact.
 *   verdict "fixes" without stopped: the single fix pass left residual findings; adjudicate them.
 *   stopped (a stop point for answers, with the agent that consumes them):
 *     "reviewer"     a reviewer returned nothing; text goes to the ruler, fixer, re-reviewer.
 *     "precondition" HEAD, base ancestry or a dirty tree (problem says which); stopPoint is
 *                    precondition:<reviewer | fixer | verifyHead>. Fix the repo, then answer: the
 *                    failing agent re-runs once as <label>-retry.
 *     "ruler"        escalated lists the rulings to decide; decisions settle them.
 *     "fixer"        questions from a BLOCKED or NEEDS_CONTEXT fixer; text goes to the fixer.
 *     "re-review"    the re-reviewer returned nothing; text goes to the re-reviewer.
 *   stopped "minorsOnly" is not a stop point: the reviewer returned fixes with minor findings only,
 *   so no fix pass ran. File the minors, then run the review again fresh (no resumeFromRunId).
 *   strayArtifact set: an artifact file was written without a final approve; delete it.
 * Answering a stop: re-run with resumeFromRunId and the SAME args plus answers, a list with one
 * entry per answered stop, appended across re-runs and never replaced: [{ at, text, decisions: [{
 * item, decision: "fix" | "stands" | "verified", reason, fixInstruction? }] }]. The reviewer prompt
 * never carries answers, so the review replays from cache. A fresh run is always safe: nothing
 * changes before the fixer. The controller commits nothing while a run is active, and the script
 * checks nothing out. This script never pushes or merges; every agent is told the same.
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
  throw new Error(`branch-review: ${m}`)
}
if (A.profile !== undefined && A.profile !== null && !isObj(A.profile)) fail('profile must be an object when given')
const PROFILE = merge(STAMPED_PROFILE, A.profile)
const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''
for (const k of ['base', 'head', 'repoDir', 'branch', 'workDir', 'scratchRoot', 'runLabel']) {
  if (blank(A[k])) fail(`required arg "${k}" is missing or empty (see tare/sdd/CONTROLLER.md)`)
}
const CONTEXT_PATH = nonEmpty(A.contextPath) ? A.contextPath : ''
if (!CONTEXT_PATH && blank(A.planPath)) fail('required arg "planPath" is missing or empty (required unless contextPath is given)')
// No trailer set: the fixer's commit carries no attribution line at all.
const trailerText = nonEmpty(A.trailer) ? A.trailer : nonEmpty(PROFILE.trailer) ? PROFILE.trailer : ''
const strList = (v, what) => {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || !v.every(nonEmpty)) fail(`${what} must be a list of non-empty strings, got ${JSON.stringify(v)}`)
  return v
}
const QUESTIONS = strList(A.questions, 'questions')
const HAS_PR = !blank(A.pr)
const prLabel = () => `branch ${A.branch}${HAS_PR ? ` (PR ${A.pr})` : ''}`

// ---------- profile ----------
const V = isObj(PROFILE.verify) ? PROFILE.verify : {}
for (const k of Object.keys(V)) {
  if (!['lint', 'typecheck', 'test', 'coverage', 'all'].includes(k)) fail(`profile.verify.${k} is not a verify step (lint, typecheck, test, coverage, all)`)
  if (!nonEmpty(V[k])) fail(`profile.verify.${k} must be a non-empty command`)
}
const GATE_CMDS = V.all ? [V.all] : [V.lint, V.typecheck, V.coverage || V.test].filter(Boolean)
if (!GATE_CMDS.length) fail('profile.verify needs at least one command (lint, typecheck, test, coverage or all); stamp a profile with install.mjs or pass args.profile')
const TEST_CMD = V.test || V.coverage || V.all
const SHELL = PROFILE.shell || 'bash'
if (!['bash', 'powershell'].includes(SHELL)) fail(`profile.shell must be "bash" or "powershell", got ${JSON.stringify(SHELL)}`)
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const CMDS = and(GATE_CMDS)
const TEST_SUMMARY = nonEmpty(PROFILE.testSummaryHint) ? PROFILE.testSummaryHint : "the test runner's final summary lines"
const GUARDS = isObj(PROFILE.guards) ? PROFILE.guards : {}
const GUARD_FILES = strList(GUARDS.files, 'profile.guards.files')
const GUARD_SUPPRESS = strList(GUARDS.suppressions, 'profile.guards.suppressions')
const GUARD_SKIPS = strList(GUARDS.skipMarkers, 'profile.guards.skipMarkers')
const TEST_FILES = nonEmpty(GUARDS.testFiles) ? GUARDS.testFiles : "test files (the repo's test file naming)"
const REQ = isObj(PROFILE.requirements) ? PROFILE.requirements : {}
const REQ_DOC = nonEmpty(A.requirementsDoc) ? A.requirementsDoc : REQ.doc || ''
const SPEC = nonEmpty(A.specPath) ? A.specPath : ''
const DATA_POLICY = nonEmpty(PROFILE.dataPolicy) ? PROFILE.dataPolicy.trim() : ''
const NO_REMOTE_CMDS = PROFILE.noRemote === undefined ? ['git push', 'gh pr (any subcommand)', 'gh api writes', 'glab mr', 'az repos pr'] : strList(PROFILE.noRemote, 'profile.noRemote')
const REVIEW_CFG = isObj(PROFILE.review) ? PROFILE.review : {}
const TIERS = Object.assign(Object.create(null), isObj(PROFILE.tiers) ? PROFILE.tiers : {})
const MAX_LISTED_FILES = 200

// ---------- tier, slices and budget ----------
if (!blank(A.tier) && A.tier !== 'ordinary' && !isObj(TIERS[A.tier])) {
  fail(`tier ${JSON.stringify(A.tier)} is not in profile.tiers (${Object.keys(TIERS).join(', ') || 'none'})`)
}
const TIER = !blank(A.tier) && A.tier !== 'ordinary' ? A.tier : ''
const TIER_CFG = TIER ? TIERS[TIER] : {}
// lean < standard < strict; the review roles of each.
const PRESET_ORDER = ['lean', 'standard', 'strict']
const REVIEW_PRESETS = {
  lean: {
    reviewer: { model: 'opus', effort: 'medium' },
    ruler: { model: 'opus', effort: 'low' },
    fixer: { model: 'sonnet', effort: 'medium' },
    progressChecker: { model: 'sonnet', effort: 'low' },
    reReviewer: { model: 'sonnet', effort: 'medium' },
    verifyHead: { model: 'haiku' },
  },
  standard: {
    reviewer: { model: 'opus', effort: 'medium' },
    ruler: { model: 'opus', effort: 'low' },
    fixer: { model: 'opus', effort: 'medium' },
    progressChecker: { model: 'sonnet', effort: 'low' },
    reReviewer: { model: 'opus', effort: 'medium' },
    verifyHead: { model: 'haiku' },
  },
  strict: {
    reviewer: { model: 'opus', effort: 'high' },
    ruler: { model: 'opus', effort: 'medium' },
    fixer: { model: 'opus', effort: 'medium' },
    progressChecker: { model: 'sonnet', effort: 'low' },
    reReviewer: { model: 'opus', effort: 'high' },
    // Reads shas from git for the script (model only: the API rejects effort on Haiku).
    verifyHead: { model: 'haiku' },
  },
}
const checkBudget = (b, what) => {
  if (!Object.hasOwn(REVIEW_PRESETS, b)) fail(`${what} must be one of ${PRESET_ORDER.join(', ')}, got ${JSON.stringify(b)}`)
  return b
}
let SLICES = []
if (A.slices !== undefined && A.slices !== null) {
  if (!Array.isArray(A.slices) || !A.slices.length) fail('slices must be a non-empty list of { tier, files, budget? }')
  const tiersSeen = new Set()
  SLICES = A.slices.map((s, i) => {
    if (!isObj(s) || !/^[A-Za-z0-9_-]+$/.test(String(s.tier || ''))) fail(`slices[${i}].tier must be a name of letters, digits, dash and underscore`)
    if (tiersSeen.has(s.tier)) fail(`slices[${i}] repeats tier "${s.tier}"`)
    tiersSeen.add(s.tier)
    // A non-list files must throw, not become []: an empty slice drops its real files from review.
    const files = strList(s.files, `slices[${i}].files`)
    const t = isObj(TIERS[s.tier]) ? TIERS[s.tier] : {}
    const budget = checkBudget(s.budget || t.budget || 'standard', `slices[${i}].budget`)
    return { tier: s.tier, files, budget, focus: nonEmpty(t.focus) ? t.focus : '' }
  }).filter((s) => s.files.length)
  if (!SLICES.length) fail('every slice has an empty files list (nothing to review)')
}
const strictest = SLICES.reduce((acc, s) => (PRESET_ORDER.indexOf(s.budget) > PRESET_ORDER.indexOf(acc) ? s.budget : acc), SLICES.length ? 'lean' : '')
const BUDGET = checkBudget(A.budget || TIER_CFG.budget || strictest || REVIEW_CFG.budget || PROFILE.budget || 'standard', 'budget')
const FOCUS_FILES = SLICES.length ? [...new Set(SLICES.flatMap((s) => s.files))] : strList(A.focusFiles, 'focusFiles')

// timeoutMin: the fixer seat's time limit (the same arg as sdd-task's); its prompt says it.
if (A.timeoutMin !== undefined && A.timeoutMin !== null && !(Number.isInteger(A.timeoutMin) && A.timeoutMin > 0 && A.timeoutMin <= 1440)) {
  fail(`timeoutMin must be a whole number of minutes from 1 to 1440, got ${JSON.stringify(A.timeoutMin)}`)
}
const TIME_LINE = A.timeoutMin === undefined || A.timeoutMin === null
  ? ''
  : `Time: your seat has ${A.timeoutMin} minutes in all and is stopped when they run out; what is not committed by then is lost. Plan for it: keep slow proofs (a real browser, a full suite run more than once) to what the findings need, commit and write your report with at least a tenth of the time to spare, and if the fixes will not fit, stop with what is done and report the rest as a concern rather than run out.`

// Small-diff fast path: one reviewer, and a clean approve ends the run.
const FAST_PATH_MAX_LINES = Number.isInteger(REVIEW_CFG.fastPathMaxLines) && REVIEW_CFG.fastPathMaxLines >= 0 ? REVIEW_CFG.fastPathMaxLines : 50
let REVIEWED_LINES = null
if (A.reviewedLines !== undefined && A.reviewedLines !== null) {
  if (!Number.isInteger(A.reviewedLines) || A.reviewedLines < 0) fail(`reviewedLines must be a non-negative integer, got ${JSON.stringify(A.reviewedLines)}`)
  REVIEWED_LINES = A.reviewedLines
}
const FAST_PATH = REVIEWED_LINES !== null && REVIEWED_LINES <= FAST_PATH_MAX_LINES
const usingSlices = SLICES.length > 0 && !FAST_PATH

// ---------- artifact (optional) ----------
const REF_SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/
const fwd = (p) => String(p).replace(/\\/g, '/')
let ARTIFACT = ''
if (nonEmpty(A.artifactPath)) {
  const p = fwd(A.artifactPath).trim()
  if (/^(?:[A-Za-z]:|\/)/.test(p) || p.split('/').some((s) => s === '..' || s === '')) fail(`artifactPath "${A.artifactPath}" must be a plain repo-relative path`)
  ARTIFACT = p
} else if (nonEmpty(REVIEW_CFG.artifactDir)) {
  const segments = String(A.branch).split('/')
  if (!segments.every((seg) => REF_SEGMENT_RE.test(seg) && !seg.includes('..'))) {
    fail(`branch "${A.branch}" is not a plain branch name (each "/"-separated segment must match ^[A-Za-z0-9_][A-Za-z0-9._-]*$ and contain no "..")`)
  }
  ARTIFACT = `${fwd(REVIEW_CFG.artifactDir).replace(/\/+$/, '')}/${segments.join('-')}.md`
}

// ---------- answers to stopped runs: a history, one entry per answered stop ----------
// Positions: reviewer 0 (never gets answers), ruler 2, fixer 3, re-reviewer 5. Each entry's text is
// delivered to exactly one agent: the first consumer at or after its stop point that runs, so a
// later entry never changes an earlier agent's prompt. Decisions from all entries apply; a later
// entry wins for the same item.
const STOP_POS = { reviewer: 1, ruler: 2, fixer: 3, 're-review': 5 }
const STOP_POINTS = 'reviewer, precondition (or precondition:<label> from stopPoint: reviewer, fixer, verifyHead), ruler, fixer, re-review'
const PRECONDITION_AT = /^precondition(?::(reviewer|fixer|verifyHead))?$/
let ANSWERS = null
const CONTROLLER = new Map()
if (A.answers !== undefined && A.answers !== null) {
  const list = Array.isArray(A.answers) ? A.answers : [A.answers]
  if (!list.length) fail('answers is an empty list')
  const entries = list.map((e, i) => {
    const at = String((e && e.at) || '')
    const pre = PRECONDITION_AT.exec(at)
    if (!pre && !Object.hasOwn(STOP_POS, at)) fail(`answers[${i}].at "${at}" is not a stop point; use the returned stopped value: ${STOP_POINTS}`)
    const text = typeof e.text === 'string' ? e.text.trim() : ''
    const decisions = Array.isArray(e.decisions) ? e.decisions : []
    if (!text && !decisions.length) fail(`answers[${i}] needs text or decisions (or both)`)
    for (const d of decisions) {
      if (!d || typeof d.item !== 'string' || !['fix', 'stands', 'verified'].includes(d.decision) || typeof d.reason !== 'string') {
        fail(`answers[${i}].decisions entry ${JSON.stringify(d)} needs item, decision (fix | stands | verified) and reason`)
      }
      CONTROLLER.set(d.item, { decision: d.decision, reason: d.reason, fixInstruction: d.fixInstruction || '' })
    }
    return { index: i, at, pos: pre ? -1 : STOP_POS[at], preLabel: pre ? pre[1] || '' : null, text, delivered: !text }
  })
  ANSWERS = { entries, decisionsUsed: new Set() }
  log(`answers: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} (${entries.map((e) => e.at).join(', ')}), ${CONTROLLER.size} controller decision(s); the review replays from cache`)
}
const answerBlock = (es, what) => `Controller answers to ${what} (binding):\n${es.map((e) => `* (stop point ${e.at}) ${e.text}`).join('\n')}`
function answersFor(consumerPos) {
  if (!ANSWERS) return ''
  const es = ANSWERS.entries.filter((e) => !e.delivered && e.pos >= 0 && e.pos <= consumerPos)
  if (!es.length) return ''
  for (const e of es) e.delivered = true
  return answerBlock(es, 'the questions of the stopped run')
}
function preconditionAnswers(label) {
  if (!ANSWERS) return ''
  let es = ANSWERS.entries.filter((e) => e.preLabel === label && !e.usedPre)
  if (!es.length) es = ANSWERS.entries.filter((e) => e.preLabel === '' && !e.usedPre).slice(0, 1)
  if (!es.length) return ''
  for (const e of es) {
    e.usedPre = true
    e.delivered = true
  }
  const withText = es.filter((e) => e.text)
  return withText.length ? answerBlock(withText, 'the precondition failure') : 'The controller reports the precondition failure resolved; check again.'
}

// ---------- roles (no default is xhigh or max anywhere) ----------
const MODELS = ['haiku', 'sonnet', 'opus']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const ROLE_NAMES = Object.keys(REVIEW_PRESETS.standard)
const OVR = isObj(A.roles) ? A.roles : {}
const PROFILE_ROLES = isObj(REVIEW_CFG.roles) ? REVIEW_CFG.roles : {}
const SLICE_ROLE_NAMES = SLICES.map((s) => `reviewer-${s.tier}`)
for (const [src, l] of [['args.roles', OVR], ['profile.review.roles', PROFILE_ROLES]]) {
  for (const k of Object.keys(l)) if (!ROLE_NAMES.includes(k) && !SLICE_ROLE_NAMES.includes(k)) fail(`${src}: unknown role "${k}" (roles: ${ROLE_NAMES.concat(SLICE_ROLE_NAMES).join(', ')})`)
}
const warnedHotRoles = new Set()
function resolveRole(r, name) {
  if (!r.model) fail(`role "${name}" has no model`)
  if (!MODELS.includes(r.model)) fail(`role "${name}" model "${r.model}" is not one of ${MODELS.join(', ')}`)
  if (r.model === 'haiku') return { model: 'haiku' }
  if (!r.effort) fail(`role "${name}" (${r.model}) has no effort`)
  if (!EFFORTS.includes(r.effort)) fail(`role "${name}" effort "${r.effort}" is invalid`)
  if ((r.effort === 'xhigh' || r.effort === 'max') && !warnedHotRoles.has(name)) {
    warnedHotRoles.add(name)
    log(`roles: "${name}" overridden to effort "${r.effort}" (xhigh or max; no default role uses it)`)
  }
  return { model: r.model, effort: r.effort }
}
// Returns { model, effort } for agent(); effort omitted for Haiku.
function role(name) {
  return resolveRole(Object.assign({}, REVIEW_PRESETS[BUDGET][name], PROFILE_ROLES[name] || {}, OVR[name] || {}), name)
}
function sliceRole(s) {
  const name = `reviewer-${s.tier}`
  return resolveRole(Object.assign({}, REVIEW_PRESETS[s.budget].reviewer, PROFILE_ROLES.reviewer || {}, PROFILE_ROLES[name] || {}, OVR.reviewer || {}, OVR[name] || {}), name)
}
const tierText = (r) => (r.effort ? `${r.model}/${r.effort}` : r.model)
for (const n of ROLE_NAMES) role(n) // validate every override now, before any agent runs
for (const s of SLICES) sliceRole(s)
function frontMatter(roleObj, sha, mode) {
  const lines = ['---', `reviewer: "${roleObj.model}"`, `effort: "${roleObj.effort || 'n/a'}"`, `reviewedSha: "${sha}"`, 'verdict: "approve"']
  if (mode) lines.push(`mode: "${mode}"`)
  lines.push('---')
  return lines.join('\n')
}

// ---------- paths ----------
const join = (...p) => p.map((s, i) => (i === 0 ? fwd(s).replace(/\/+$/, '') : fwd(s).replace(/^\/+|\/+$/g, ''))).join('/')
const REPO = fwd(A.repoDir)
const scratch = (label) => join(A.scratchRoot, A.runLabel, label)
const REVIEW_FILE = join(A.workDir, `${A.runLabel}-review.md`)
const sliceReviewFile = (t) => join(A.workDir, `${A.runLabel}-review-${t}.md`)
const REVIEW_FILE_REF = usingSlices ? SLICES.map((s) => sliceReviewFile(s.tier)).join(' and ') : REVIEW_FILE
const FIX_REPORT = join(A.workDir, `${A.runLabel}-fix-report.md`)
const REREVIEW_FILE = join(A.workDir, `${A.runLabel}-re-review.md`)
const ARTIFACT_ABS = ARTIFACT ? join(REPO, ARTIFACT) : ''

// ---------- schemas ----------
const COMMITS = { type: 'array', items: { type: 'object', properties: { sha: { type: 'string' }, subject: { type: 'string' } }, required: ['sha', 'subject'] } }
const FINDING = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    severity: { type: 'string', enum: ['critical', 'important', 'minor'] },
    file: { type: 'string' },
    line: { type: 'string', description: 'line or range; "" if not line-bound' },
    summary: { type: 'string' },
    fix: { type: 'string' },
    planMandated: { type: 'boolean' },
    contests: { type: 'string', description: 'the ledger Ruling line this finding disputes, verbatim; "" if none' },
  },
  required: ['id', 'severity', 'file', 'line', 'summary', 'fix', 'planMandated', 'contests'],
}
const ANSWERS_SCHEMA = { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, answer: { type: 'string' } }, required: ['question', 'answer'] } }
const REVIEW = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['approve', 'fixes'] },
    reviewedSha: { type: 'string', description: 'full sha of the reviewed head (git rev-parse)' },
    preconditionFailed: { type: 'string', description: 'what failed in the precondition check; "" when it holds' },
    findings: { type: 'array', items: FINDING },
    answers: ANSWERS_SCHEMA,
    declined: { type: 'array', items: { type: 'object', properties: { behavior: { type: 'string' }, reason: { type: 'string' } }, required: ['behavior', 'reason'] } },
    artifactWritten: { type: 'boolean' },
  },
  required: ['verdict', 'reviewedSha', 'preconditionFailed', 'findings', 'answers', 'declined', 'artifactWritten'],
}
const RULINGS = {
  type: 'object',
  properties: {
    rulings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          item: { type: 'string', description: 'the finding id exactly as given' },
          decision: { type: 'string', enum: ['fix', 'stands', 'verified', 'escalate'] },
          reason: { type: 'string' },
          costIfWrong: { type: 'string' },
          fixInstruction: { type: 'string' },
          command: { type: 'string' },
        },
        required: ['item', 'decision', 'reason', 'costIfWrong'],
      },
    },
  },
  required: ['rulings'],
}
const WORK = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['DONE', 'DONE_WITH_CONCERNS', 'BLOCKED', 'NEEDS_CONTEXT'] },
    commits: COMMITS,
    head: { type: 'string' },
    testSummary: { type: 'string' },
    concerns: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['planVsSpec', 'correctness', 'observation'] }, text: { type: 'string' }, unfinished: { type: 'boolean', description: 'true for any unfinished work, including checks left undone' } }, required: ['kind', 'text', 'unfinished'] } },
    questions: { type: 'array', items: { type: 'string' } },
    preconditionFailed: { type: 'string', description: 'set (with what you found) only when the stated precondition does not hold; then change nothing' },
  },
  required: ['status', 'commits', 'head', 'testSummary', 'concerns', 'questions'],
}
const PROGRESS = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    problems: { type: 'array', items: { type: 'string' } },
    head: { type: 'string' },
    newCommits: COMMITS,
    testCount: { type: 'integer' },
  },
  required: ['ok', 'problems', 'head', 'newCommits', 'testCount'],
}
const REREVIEW = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['approve', 'fixes'] },
    reviewedSha: { type: 'string' },
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['ADDRESSED', 'NOT ADDRESSED', 'STANDS'] }, evidence: { type: 'string' } },
        required: ['id', 'verdict', 'evidence'],
      },
    },
    acceptedStands: {
      type: 'array',
      description: 'every important finding you accept as STANDS, with the id of the ruling that keeps it',
      items: { type: 'object', properties: { id: { type: 'string' }, rulingId: { type: 'string' } }, required: ['id', 'rulingId'] },
    },
    newFindings: { type: 'array', items: FINDING },
    artifactWritten: { type: 'boolean' },
  },
  required: ['verdict', 'reviewedSha', 'verdicts', 'acceptedStands', 'newFindings', 'artifactWritten'],
}

// ---------- shared prompt pieces ----------
const SHELL_NAME = SHELL === 'powershell' ? 'PowerShell' : 'bash (Git Bash on Windows)'
const GIT = `Shell: ${SHELL_NAME}. Run every git and shell command in ${REPO} (cd there, or git -C "${REPO}"). Branch: ${A.branch}.`
const NO_REMOTE = `Never run ${and(NO_REMOTE_CMDS.concat(['git merge into another branch']))}; the controller and the developer own the remote.`
const HOUSE = [
  'Rules:',
  '- Never dispatch subagents. Do all of this work yourself; if the diff is too large for one pass, review it in passes and say so.',
  '- Finish every command before you reply; leave nothing running in the background. Wait for a long command once, never in a sleep loop.',
  '- No filesystem-wide searches: read the files named here and the files they lead you to.',
  '- Read git status as stdout only. A line that starts with "warning:" (a sandbox cannot read the user\'s git ignore file) is not a dirty file: ignore it, and never count it as a finding.',
  '- Commit nothing unless this prompt says to commit.',
  `- ${NO_REMOTE}`,
].join('\n')
const CLEAN = 'first run git update-index -q --refresh (stat cache only), then git diff --quiet --ignore-submodules=none HEAD and git diff --cached --quiet --ignore-submodules=none must both exit 0, and git ls-files -u and git ls-files --others --exclude-standard must both print nothing (a path git status lists but these checks show no change for, such as a line-ending restat, is not dirty)'
const DIRTY_FILES = 'the union of paths from git diff --name-only HEAD --ignore-submodules=none, git diff --cached --name-only --ignore-submodules=none, git ls-files -u (paths only) and git ls-files --others --exclude-standard'
const READONLY = 'Your review is read-only on this checkout: never change the working tree, the index, HEAD or any branch. For another revision use a separate worktree under your scratch directory. You write only your report file, your scratch directory, and (when this prompt allows it) the artifact.'
const GUARDED_RULE = nonEmpty(TIER_CFG.rulerRule)
  ? TIER_CFG.rulerRule
  : 'In branch-review the ruler must escalate any ruling that would: (a) weaken a security, audit, credential or permission invariant; (b) change a contract or shape the plan or spec freezes; (c) keep a Critical finding with stands. Everything else it rules. A Critical finding may be ruled fix or escalate, never stands.'
const findingsText = (fs) => fs.map((f) => `- [${f.id}] ${f.severity.toUpperCase()} ${f.file}${f.line ? ':' + f.line : ''}: ${f.summary}${f.fix ? ' Fix: ' + f.fix : ''}`).join('\n')
const DATE_RULE = nonEmpty(A.date) ? `Date: ${A.date}.` : `Date: today in MM-DD-YY (${SHELL === 'powershell' ? 'Get-Date -Format MM-dd-yy' : 'date +%m-%d-%y'}).`
const CROSS_CUTTING = 'Cross-cutting budget: at most 3 checks outside the diff, each for a named risk (examples: a new file in a sensitive area that the focus list misses; a guard or check that a changed path can now bypass; a dependency or lockfile rule). List each one, with the risk and what you found, under "Cross-cutting checks" in your review file.'
const GUARD_WHAT = `${GUARD_FILES.length ? and(GUARD_FILES) : "the repo's test, lint, typecheck and build configuration"}, or coverage thresholds or excludes`
const SUPPRESS_WHAT = GUARD_SUPPRESS.length ? `suppression comments (${GUARD_SUPPRESS.join(', ')})` : 'lint, type or coverage suppression comments'
const GATE_GUARD = `Never change ${GUARD_WHAT}, never add ${SUPPRESS_WHAT}, and never delete the code a gate complains about, unless a finding's ruled fix asks for it.`
const SKIP_WHAT = GUARD_SKIPS.length ? GUARD_SKIPS.join(' / ') : "the test framework's skip, focus or todo markers"
function planLedgerLines() {
  if (CONTEXT_PATH) {
    return [`Context excerpt (in place of the whole plan and ledger): ${CONTEXT_PATH}. It holds the ledger rulings and the plan and spec lines that touch the changed files; read only what it cites unless a named risk needs more.${SPEC ? ' The spec and the requirements stay binding.' : ''}`]
  }
  return [
    `Plan: ${A.planPath} (the tasks this range delivers).`,
    A.ledgerPath ? `Ledger: ${A.ledgerPath}. Read every "Ruling:" and "minor (deferred):" line for these tasks. A deferred minor is known, not new; re-raise it only if it is worse than recorded, and a deferred item that breaks a deploy, a build or a data path is a new finding at its real severity (critical or important), whatever the ledger called it. A finding that disputes a Ruling sets contests to that Ruling line.` : 'No ledger given.',
  ]
}
const planRef = () => (CONTEXT_PATH ? `the context excerpt ${CONTEXT_PATH}` : `the plan ${A.planPath}`)
function artifactRule(roleObj, shaWord, opts = {}) {
  if (!ARTIFACT) return 'No review artifact is configured for this run: write no artifact file. Set artifactWritten to false.'
  const condition = opts.condition || 'your verdict is approve with no open critical or important finding'
  return [
    `Write the artifact ${ARTIFACT_ABS} ONLY when ${condition}. Do not commit it. It starts with exactly this front matter, with <sha> replaced by the full ${shaWord} sha:`,
    '```',
    frontMatter(roleObj, '<sha>', opts.mode),
    '```',
    `Then a short body: Scope (${prLabel()}, range, what the branch delivers), Findings summary (counts by severity, how each critical or important was resolved, each ruling id kept as stands, each controller ruling), Cross-cutting checks (each named risk checked outside the diff and what you found), Answers to the controller's questions, Remaining Minors. ${DATE_RULE}`,
    'Otherwise do not create or touch the artifact. Set artifactWritten accordingly.',
  ].join('\n')
}
// Shell-specific: the commits, stat and diff of base..head (limited to files when given) into out.
function diffCommand(base, head, out, files) {
  const dir = out.replace(/\/[^/]+$/, '')
  const ps = files && files.length ? ` -- ${files.map((f) => `"${f}"`).join(' ')}` : ''
  if (SHELL === 'powershell') {
    return [
      '```powershell',
      `New-Item -ItemType Directory -Force "${dir}" | Out-Null`,
      `& { "## Commits"; git -C "${REPO}" log --oneline ${base}..${head}${ps}; ""; "## Files changed"; git -C "${REPO}" diff --stat ${base}..${head}${ps}; ""; "## Diff"; git -C "${REPO}" diff -U10 ${base}..${head}${ps} } | Out-File -Encoding utf8 "${out}"`,
      '```',
    ].join('\n')
  }
  return [
    '```bash',
    `mkdir -p "${dir}"`,
    `cd "${REPO}" && { echo "## Commits"; git log --oneline ${base}..${head}${ps}; echo; echo "## Files changed"; git diff --stat ${base}..${head}${ps}; echo; echo "## Diff"; git diff -U10 ${base}..${head}${ps}; } > "${out}"`,
    '```',
  ].join('\n')
}
function catFileCommand(rev) {
  return SHELL === 'powershell'
    ? `$sha = git -C "${REPO}" rev-parse ${rev}; git -C "${REPO}" cat-file -e "$sha^{commit}"; if ($LASTEXITCODE -eq 0) { "EXISTS $sha" } else { "MISSING" }`
    : `sha=$(git -C "${REPO}" rev-parse ${rev}) && git -C "${REPO}" cat-file -e "$sha^{commit}" && echo "EXISTS $sha" || echo MISSING`
}

// ---------- rulings: one in force per item; controller > ruler, later > earlier ----------
const state = { rulings: new Map(), superseded: [], fixCommits: [], concerns: [], answers: [], declined: [] }
const blocking = (f) => f.severity === 'critical' || f.severity === 'important'
const inForce = () => [...state.rulings.values()]
function setRuling(rec) {
  const old = state.rulings.get(rec.item)
  if (old && old.source === 'controller' && rec.source !== 'controller') {
    log(`rule: ruler ruling on ${rec.item} ignored; the controller ruling stays`)
    return
  }
  if (old) state.superseded.push({ item: rec.item, old, new: rec })
  state.rulings.set(rec.item, rec)
}
function rulingsText() {
  const list = inForce()
  if (!list.length) return ''
  return ['Rulings in force (binding; never reverse one):', ...list.map((r) => `* ruling ${r.item}: ${r.decision}${r.source === 'controller' ? ' (controller, final)' : ''}: ${r.reason}`)].join('\n')
}

// ---------- verifyHead ----------
// The only source of a reviewed or fix-head sha in this script. One Haiku agent reads git; the
// script accepts only a 40-hex sha it confirmed exists (exactly one 40-hex run in revParse,
// tolerating a wrapped answer, and "EXISTS <that sha>" in catFile). agentSha is compared and
// logged on a difference, never used. Returns { head, differs } or { problem }.
const SHA40_IN = /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g
function confirmedSha(revParse, catFile) {
  const found = String(revParse || '').match(SHA40_IN) || []
  if (found.length !== 1) return null
  const sha = found[0]
  return new RegExp(`(?<![A-Za-z])EXISTS ${sha}(?![0-9a-f])`).test(String(catFile || '')) ? sha : null
}
const VERIFY_HEAD = {
  type: 'object',
  properties: {
    revParse: { type: 'string', description: 'the raw stdout of the rev-parse command, copied exactly' },
    catFile: { type: 'string', description: 'the raw stdout of the cat-file check: EXISTS <sha> or MISSING' },
  },
  required: ['revParse', 'catFile'],
}
const gitSha = (v) => confirmedSha(v && v.revParse, v && v.catFile)
// own: { base, shas }, the fix base and the shas the fixer itself reported. A git head that is
// neither is a commit the fixer did not make (another session in the same checkout): a stop at
// precondition:verifyHead, and an answer there re-reads it once and goes on with it.
async function verifyHead(agentSha, label, rev, own = null) {
  const prompt = [
    `Read-only git check in ${REPO}. Run these two commands in ${SHELL_NAME} and return the raw stdout of each, copied exactly, with no interpretation. Change nothing.`,
    `1. git -C "${REPO}" rev-parse ${rev}`,
    `2. ${catFileCommand(rev)}`,
    'Return revParse (the stdout of command 1) and catFile (the stdout of command 2).',
    HOUSE,
  ].join('\n')
  const run = (p, l) => agent(p, { label: l, phase: 'Review', schema: VERIFY_HEAD, ...role('verifyHead') })
  let v = await run(prompt, label)
  let head = gitSha(v)
  if (!head) {
    const ans = preconditionAnswers('verifyHead')
    if (ans) {
      log(`verifyHead: ${label} returned no valid sha; retrying with the controller answer`)
      v = await run(`${prompt}\n\n${ans}`, `${label}-retry`)
      head = gitSha(v)
    }
  }
  if (!head) {
    const shown = v ? JSON.stringify({ revParse: String(v.revParse).slice(0, 60), catFile: String(v.catFile).slice(0, 20) }) : 'no result'
    return { problem: `verifyHead: ${label} did not return a 40-hex sha that exists in git (${shown}); check the repository in ${REPO}, then answer at precondition:verifyHead to re-run it once` }
  }
  const a = String(agentSha || '').trim().toLowerCase()
  const differs = !!a && !(a.length >= 7 && head.startsWith(a))
  if (differs) log(`agent-reported head ${a.slice(0, 16)}... differs from git; using git`)
  const same = (s) => {
    const x = String(s || '').trim().toLowerCase()
    return x.length >= 7 && head.startsWith(x)
  }
  if (own && head !== own.base && !own.shas.some(same)) {
    const ans = preconditionAnswers('verifyHead')
    if (!ans) return { problem: `verifyHead: ${label}: git HEAD ${head} is neither the head the fixer reported (${a.slice(0, 12) || 'none'}) nor one of its commits, so a commit the fix pass did not make is on the branch: another session may have committed in ${REPO}. Check git log ${own.base}..HEAD; reset that commit away or keep it, then answer at precondition:verifyHead to re-read HEAD once and go on with it` }
    log(`verifyHead: ${label}: git HEAD ${head.slice(0, 7)} is no commit the fixer reported; re-reading it once with the controller answer`)
    const again = gitSha(await run(`${prompt}\n\n${ans}`, `${label}-retry`))
    if (!again) return { problem: `verifyHead: ${label}-retry did not return a 40-hex sha that exists in git; check the repository in ${REPO}, then answer at precondition:verifyHead again` }
    return { head: again, differs: false }
  }
  return { head, differs }
}
function done(extra) {
  const out = Object.assign({ artifactPath: ARTIFACT || null, answers: state.answers, concerns: state.concerns, declined: state.declined, rulings: inForce(), supersededRulings: state.superseded }, extra)
  if (ANSWERS) {
    const unused = [...CONTROLLER.keys()].filter((k) => !ANSWERS.decisionsUsed.has(k))
    if (unused.length) log(`answers: decision(s) matched no finding and were not applied: ${unused.join(', ')}`)
    const pending = ANSWERS.entries.filter((e) => !e.delivered)
    if (pending.length) {
      log(`answers not consumed: ${pending.map((e) => `answers[${e.index}] (${e.at})`).join(', ')} (no consumer ran in this run)`)
      out.answersUnconsumed = true
    }
  }
  return out
}

// ================= 1. Whole-branch review (single, sliced, or fast path) =================
phase('Review')
{
  const roleSummary = usingSlices ? SLICES.map((s) => `reviewer-${s.tier} ${tierText(sliceRole(s))}`).join(', ') : `reviewer ${tierText(role('reviewer'))}`
  log(`branch-review ${prLabel()} ${String(A.base).slice(0, 7)}..${String(A.head).slice(0, 7)}; budget ${BUDGET}${TIER ? `; tier ${TIER}` : ''}${FAST_PATH ? `; fast path (reviewedLines ${REVIEWED_LINES})` : usingSlices ? `; ${SLICES.length} slice(s)` : ''}; artifact ${ARTIFACT || 'none'}; roles: ${roleSummary}, ruler ${tierText(role('ruler'))}, fixer ${tierText(role('fixer'))}, progress ${tierText(role('progressChecker'))}, re-review ${tierText(role('reReviewer'))}; profile ${PROFILE.name || '(unnamed)'}${KIT ? `, kit ${KIT.version}` : ', unstamped'}`)
}

const SPEC_INTRO = SPEC
  ? [
      `Spec: ${SPEC}.${REQ_DOC ? ` Requirements: "${REQ_DOC}".` : ''}`,
      "The spec is binding authority: where the plan and the spec disagree, the spec wins unless a ledger Ruling or a decision record the plan cites says otherwise; say which governs each such finding. For behaviour the spec is silent on, a reasonable user's expectation is a requirement, and a spec's silence is not permission.",
    ]
  : [`No spec given: the plan${REQ_DOC ? `, the requirements "${REQ_DOC}"` : ''} and the ledger Rulings are the authority. For behaviour they are silent on, a reasonable user's expectation is a requirement.`]
const focusText = (focus) => (focus ? `Focus: ${focus}.` : '')
const CHECKS = [
  `Check: plan alignment (all planned functionality present, deviations justified); correctness and edge cases; error handling; type safety; security and data exposure in the focus files (credentials, audit or log records that can be skipped or rewritten, permission checks, fail-open paths${DATA_POLICY ? `; fixtures: ${DATA_POLICY}` : ''}); architecture and integration; tests verify real behaviour; production readiness (migrations, backward compatibility, docs).`,
  'Severity: critical = broken behaviour, security or data risk; important = must fix before merge; minor = polish. A defect the plan explicitly mandates is still a finding: important, planMandated true. Every finding cites file:line and says why it matters and how to fix.',
  'Declined to judge: list every behaviour you considered and set aside as outside the plan or spec, one per entry with the reason. The controller rules on each; nothing set aside is dropped silently.',
]
const TESTS_LINE = `Tests: each task already ran its suite and an independent gate. Run ${CMDS} at the head only for a named doubt; record the result.`
function preconditionLine() {
  return `Precondition, checked first: git rev-parse ${A.head} resolves, ${A.base} is its ancestor (git merge-base --is-ancestor ${A.base} ${A.head}), and the tree is clean: ${CLEAN}. If any fails, set preconditionFailed to what you found, write nothing, report no findings, and stop. It is never a finding. For a dirty tree, name ${DIRTY_FILES}${ARTIFACT ? `; an untracked ${ARTIFACT} is a stray artifact from an earlier run, so say "stray artifact ${ARTIFACT}: delete it before re-running"` : ''}.`
}
const VERDICT_LINE = 'verdict: approve only with no critical or important finding. Minor findings alone are an approve: verdict approve, list them under Remaining Minors. preconditionFailed: "" when the precondition holds.'

let review
if (usingSlices) {
  // ---- slices, sequential, in the order given; only the last may write the artifact ----
  async function runSliceReviewer(s, isLast, earlier) {
    const label = `reviewer-${s.tier}`
    const roleObj = sliceRole(s)
    const out = sliceReviewFile(s.tier)
    const isCapped = s.files.length > MAX_LISTED_FILES
    const capped = isCapped ? s.files.slice(0, MAX_LISTED_FILES) : s.files
    if (isCapped) log(`cap: slice ${s.tier} has ${s.files.length} files; ${label} lists the first ${MAX_LISTED_FILES}`)
    // The diff pathspec always covers every file in the slice, even when the printed list is capped.
    const earlierNote = earlier.length
      ? `Earlier slices already ran: ${earlier.map((e) => `${e.tier} ${e.verdict} with ${e.openCount} open critical or important finding(s)`).join('; ')}.${isLast ? ' Write the artifact only when your own verdict is also approve with no open critical or important finding, and every count above is 0.' : ''}`
      : ''
    const artifactClause = isLast
      ? artifactRule(roleObj, 'reviewed head', { condition: earlier.length ? 'your verdict is approve with no open critical or important finding, and every earlier slice also approved with none open' : 'your verdict is approve with no open critical or important finding' })
      : ARTIFACT
        ? `Do not write the artifact ${ARTIFACT_ABS}: only the last slice's reviewer may write it, and only when every slice approved clean. Set artifactWritten to false.`
        : artifactRule(roleObj, 'reviewed head')
    const prompt = [
      `You are the ${s.tier} reviewer for ${prLabel()}, one slice of this run (${SLICES.map((x) => x.tier).join(', then ')}): review every commit in ${A.base}..${A.head} that touches your files. Review completed work against its plan and requirements and find issues before they merge.`,
      ...SPEC_INTRO,
      ...planLedgerLines(),
      `Your files, ${s.tier} slice only (read each in full, not only its hunks):\n${capped.map((f) => `* ${f}`).join('\n')}${isCapped ? `\n(and ${s.files.length - MAX_LISTED_FILES} more not listed here; the diff still covers them)` : ''}`,
      focusText(s.focus),
      QUESTIONS.length ? `Controller questions (answer each in answers, with file:line evidence):\n${QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join('\n')}` : 'No controller questions.',
      earlierNote,
      '',
      preconditionLine(),
      `Build your view first (${SHELL_NAME}), then read it once:`,
      diffCommand(A.base, A.head, `${scratch(label)}/branch.diff`, s.files),
      `Resolve reviewedSha with git rev-parse ${A.head}.`,
      'Diff scope: your files only. After the diff, read outside them only files that call or are called by the changed code, and only for a concrete risk you can name, one focused check per risk; the plan, spec and requirement lines the changed tasks cite and the ledger Rulings still apply; do not read unrelated files. Name each file you read outside your files and the risk that sent you there.',
      READONLY,
      TESTS_LINE,
      '',
      ...CHECKS,
      CROSS_CUTTING,
      `Write your full report to ${out}: Strengths, Issues (Critical, Important, Minor), Cross-cutting checks, Answers, Declined to judge, Assessment (approve or fixes, with reasoning).`,
      artifactClause,
      HOUSE,
      VERDICT_LINE,
    ].filter(Boolean).join('\n')
    let res = await agent(prompt, { label, phase: 'Review', schema: REVIEW, ...roleObj })
    const pre = res && res.preconditionFailed ? preconditionAnswers('reviewer') : ''
    if (pre) {
      log(`review: cached precondition failure (${res.preconditionFailed}) on the ${s.tier} slice; retrying with the controller answer`)
      res = await agent(`${prompt}\n\n${pre}`, { label: `${label}-retry`, phase: 'Review', schema: REVIEW, ...roleObj })
    }
    return res
  }

  const sliceResults = []
  for (let i = 0; i < SLICES.length; i++) {
    const s = SLICES[i]
    const isLast = i === SLICES.length - 1
    const res = await runSliceReviewer(s, isLast, sliceResults)
    if (!res) {
      log(`review: ${s.tier} slice reviewer returned null (skipped or died); stopping`)
      return done({ verdict: 'fixes', stopped: 'reviewer', problem: `${s.tier} slice reviewer returned no result`, reviewedSha: null, artifactWritten: false, findings: [], residual: [] })
    }
    if (res.preconditionFailed) {
      log(`review: ${s.tier} slice precondition failed: ${res.preconditionFailed}; stopping before any ruler or fixer`)
      return done({ verdict: 'fixes', stopped: 'precondition', stopPoint: 'precondition:reviewer', problem: `${s.tier} slice reviewer: ${res.preconditionFailed}`, reviewedSha: null, artifactWritten: false, findings: [], residual: [] })
    }
    const findings = res.findings.map((f) => Object.assign({}, f, { id: `${s.tier}:${f.id}` }))
    const openCount = findings.filter(blocking).length
    log(`review: ${s.tier} slice ${res.verdict}, ${findings.length} finding(s) (${openCount} critical/important), artifact ${isLast && res.artifactWritten ? 'written' : 'not written'}`)
    // artifactWritten counts only for the last slice; rawArtifactWritten is never masked, so a write
    // by any slice (including one told not to) still surfaces as a stray artifact.
    sliceResults.push({ tier: s.tier, verdict: res.verdict, openCount, findings, answers: res.answers, declined: res.declined, reviewedSha: res.reviewedSha, artifactWritten: !!(isLast && res.artifactWritten), rawArtifactWritten: !!res.artifactWritten })
  }
  const last = sliceResults[sliceResults.length - 1]
  const allApprove = sliceResults.every((s) => s.verdict === 'approve' && s.openCount === 0)
  review = {
    verdict: allApprove ? 'approve' : 'fixes',
    rawArtifactWritten: sliceResults.some((s) => s.rawArtifactWritten),
    reviewedSha: last.reviewedSha,
    preconditionFailed: '',
    findings: sliceResults.flatMap((s) => s.findings),
    answers: sliceResults.flatMap((s) => s.answers),
    declined: sliceResults.flatMap((s) => s.declined),
    artifactWritten: allApprove && last.artifactWritten,
  }
} else {
  // ---- single reviewer: the whole branch, or the fast path over every focus file ----
  const roleObj = role('reviewer')
  const capped = FOCUS_FILES.length > MAX_LISTED_FILES ? FOCUS_FILES.slice(0, MAX_LISTED_FILES) : FOCUS_FILES
  if (FOCUS_FILES.length > MAX_LISTED_FILES) log(`cap: ${FOCUS_FILES.length} focus files; the prompt lists the first ${MAX_LISTED_FILES}`)
  const reviewPrompt = [
    `You are the whole-branch reviewer for ${prLabel()}: every commit in ${A.base}..${A.head}.${FAST_PATH ? ` Small-diff fast path: reviewedLines ${REVIEWED_LINES} (<= ${FAST_PATH_MAX_LINES}); you are the only reviewer.` : ''} Review completed work against its plan and requirements and find issues before they merge.`,
    ...SPEC_INTRO,
    ...planLedgerLines(),
    FOCUS_FILES.length ? `Focus files in this range (read each in full, not only its hunks):\n${capped.map((f) => `* ${f}`).join('\n')}${FOCUS_FILES.length > MAX_LISTED_FILES ? `\n(and ${FOCUS_FILES.length - MAX_LISTED_FILES} more)` : ''}` : 'No focus-file list given: weigh every changed file by its risk.',
    focusText(nonEmpty(TIER_CFG.focus) ? TIER_CFG.focus : ''),
    QUESTIONS.length ? `Controller questions (answer each in answers, with file:line evidence):\n${QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join('\n')}` : 'No controller questions.',
    '',
    preconditionLine(),
    `Build your view first (${SHELL_NAME}), then read it once:`,
    diffCommand(A.base, A.head, `${scratch('reviewer')}/branch.diff`),
    `Resolve reviewedSha with git rev-parse ${A.head}.`,
    'Diff scope: after the diff, read outside the diff only files that call or are called by the changed code, and only for a concrete risk you can name, one focused check per risk; the plan, spec and requirement lines the changed tasks cite and the ledger Rulings still apply; do not read unrelated files. The controller questions and the focus files steer where you look first. Name each file you read outside the diff and the risk that sent you there.',
    READONLY,
    TESTS_LINE,
    '',
    ...CHECKS,
    CROSS_CUTTING,
    `Write your full report to ${REVIEW_FILE}: Strengths, Issues (Critical, Important, Minor), Cross-cutting checks, Answers, Declined to judge, Assessment (approve or fixes, with reasoning).`,
    artifactRule(roleObj, 'reviewed head', FAST_PATH ? { mode: 'fast' } : {}),
    HOUSE,
    VERDICT_LINE,
  ].filter(Boolean).join('\n')
  review = await agent(reviewPrompt, { label: 'reviewer', phase: 'Review', schema: REVIEW, ...roleObj })
  const reviewPre = review && review.preconditionFailed ? preconditionAnswers('reviewer') : ''
  if (reviewPre) {
    log(`review: cached precondition failure (${review.preconditionFailed}); retrying the reviewer with the controller answer`)
    review = await agent(`${reviewPrompt}\n\n${reviewPre}`, { label: 'reviewer-retry', phase: 'Review', schema: REVIEW, ...roleObj })
  }
}

if (!review) {
  log('review: reviewer returned null (skipped or died); stopping')
  return done({ verdict: 'fixes', stopped: 'reviewer', reviewedSha: null, artifactWritten: false, findings: [], residual: [] })
}
if (review.preconditionFailed) {
  log(`review: precondition failed: ${review.preconditionFailed}; stopping before any ruler or fixer`)
  return done({ verdict: 'fixes', stopped: 'precondition', stopPoint: 'precondition:reviewer', problem: `reviewer: ${review.preconditionFailed}`, reviewedSha: null, artifactWritten: false, findings: [], residual: [] })
}
if (review.rawArtifactWritten === undefined) review.rawArtifactWritten = !!review.artifactWritten
// With no artifact configured, a claimed write is a stray file, never a result.
if (!ARTIFACT && review.rawArtifactWritten) log('review: a reviewer claims an artifact although none is configured; ignored')
if (!ARTIFACT) review.artifactWritten = review.rawArtifactWritten = false
// The reviewed sha is read from git, never taken from the reviewer's JSON.
let badArtifact = false
{
  const vr = await verifyHead(review.reviewedSha, 'verify-head-review', A.head)
  if (vr.problem) {
    log(`review: ${vr.problem}; stopping`)
    return done({ verdict: 'fixes', stopped: 'precondition', stopPoint: 'precondition:verifyHead', problem: vr.problem, reviewedSha: null, artifactWritten: false, findings: [], residual: [], strayArtifact: review.artifactWritten || review.rawArtifactWritten ? ARTIFACT : undefined })
  }
  review.reviewedSha = vr.head
  // An artifact records the sha the reviewer reported; when that is not git's, the file vouches for
  // a head that was not reviewed, so it is never returned as the written artifact.
  if (vr.differs && (review.artifactWritten || review.rawArtifactWritten)) {
    log('review: the reviewer reported a reviewedSha that differs from git, so the artifact it wrote records the wrong sha; returned as strayArtifact, re-run the review')
    review.artifactWritten = false
    badArtifact = true
  }
}
state.answers = review.answers
state.declined = review.declined
const firstBlocking = review.findings.filter(blocking)
log(`review: ${review.verdict}, ${review.findings.length} finding(s) (${firstBlocking.length} critical/important), ${review.answers.length} answer(s), ${review.declined.length} declined, artifact ${review.artifactWritten ? 'written' : ARTIFACT ? 'not written' : 'none configured'}`)
if (review.declined.length) log(`review: ${review.declined.length} declined-to-judge item(s) returned for the controller to rule on`)

if (review.verdict === 'approve' && firstBlocking.length === 0) {
  if (ARTIFACT && !review.artifactWritten) log('review: approve but the artifact was not written; re-run the review, never hand-write it')
  return done({ verdict: 'approve', reviewedSha: review.reviewedSha, artifactWritten: review.artifactWritten, findings: review.findings, residual: review.findings.filter((f) => !blocking(f)), strayArtifact: badArtifact ? ARTIFACT : undefined })
}
if (review.verdict === 'approve') log(`review: verdict approve but ${firstBlocking.length} critical/important finding(s); treating as fixes`)
// Minor findings alone never start the paid fix pass. Every reviewer prompt says minors alone are an
// approve; a fixes verdict anyway stops here with the minors as residual for the controller to file.
// minorsOnly is not an answerable stop point: re-run the review fresh (a resume replays it from cache).
if (firstBlocking.length === 0) {
  log(`review: verdict ${review.verdict} with no critical/important finding; no fix pass for minor findings (stopped minorsOnly; file the minors and re-run fresh, not with resumeFromRunId)`)
  return done({ verdict: 'fixes', reviewedSha: review.reviewedSha, artifactWritten: false, stopped: 'minorsOnly', findings: review.findings, residual: review.findings, strayArtifact: review.artifactWritten || review.rawArtifactWritten ? ARTIFACT : undefined })
}
let stray = !!(review.artifactWritten || review.rawArtifactWritten)
if (stray) log('review: artifact written despite blocking findings; the re-review overwrites it on approve, otherwise it is returned as strayArtifact')

// ================= 2. Controller decisions, then the ruler =================
let toFix = review.findings.map((f) => Object.assign({}, f))
for (const f of review.findings) {
  const d = CONTROLLER.get(f.id)
  if (!d) continue
  ANSWERS.decisionsUsed.add(f.id)
  setRuling({ item: f.id, what: f.summary.slice(0, 160), decision: d.decision, reason: d.reason, costIfWrong: 'controller decision', fixInstruction: d.fixInstruction, command: '', source: 'controller' })
  log(`rule: ${f.id} settled by controller decision: ${d.decision}`)
  if (d.decision === 'fix') toFix = toFix.map((x) => (x.id === f.id ? Object.assign({}, x, { fix: d.fixInstruction || d.reason }) : x))
  else toFix = toFix.filter((x) => x.id !== f.id)
}
const contested = toFix.filter((f) => !CONTROLLER.has(f.id) && blocking(f) && (f.planMandated || (f.contests && f.contests.trim())))
if (contested.length) {
  phase('Rule')
  log(`rule: ${contested.length} plan-mandated or contested finding(s) to the ruler (${tierText(role('ruler'))})`)
  const res = await agent(
    [
      `You are the ruler for ${prLabel()} (${A.base}..${review.reviewedSha}). ${SPEC ? `The spec (${SPEC}) is binding; the plan is not when it conflicts.` : 'The plan and the ledger Rulings are binding.'} ${CONTEXT_PATH ? `Context excerpt: ${CONTEXT_PATH} (ledger rulings and the plan and spec lines that touch the changed files); read only what it cites unless an item needs more.` : `Ledger Rulings${A.ledgerPath ? ` (${A.ledgerPath})` : ''} and decision records the plan cites are in force unless the spec contradicts them.`}`,
      `The full review is ${REVIEW_FILE_REF}. Read only the ${SPEC ? 'spec sections, ' : ''}${CONTEXT_PATH ? 'context excerpt' : 'plan text'} and files each item needs. ${GIT}`,
      rulingsText(),
      answersFor(2),
      '',
      'Items:',
      ...contested.map((f) => `- [${f.id}] ${f.severity} ${f.file}${f.line ? ':' + f.line : ''}: ${f.summary}${f.planMandated ? ' (plan-mandated)' : ''}${f.contests ? ` (contests: ${f.contests})` : ''} Reviewer fix: ${f.fix}`),
      '',
      'Decide each: fix (give fixInstruction, the smallest change), stands (code stays; cite why), verified (you checked it and it passed; put the command and result in command; a failed check is fix), or escalate (only when every path is a guess, or the action is irreversible or security-sensitive).',
      GUARDED_RULE,
      `costIfWrong: one line. You are read-only: edit and commit nothing. Scratch: ${scratch('ruler')}`,
      HOUSE,
      'Return one ruling per item, item = the id exactly as given.',
    ].filter(Boolean).join('\n'),
    { label: 'ruler', phase: 'Rule', schema: RULINGS, ...role('ruler') },
  )
  const byId = new Map(((res && res.rulings) || []).map((r) => [r.item.replace(/^\[|\]$/g, '').trim(), r]))
  const escalated = []
  for (const f of contested) {
    let r = byId.get(f.id)
    if (!r) {
      log(`rule: no ruling for ${f.id}; it stays in the fix list`)
      continue
    }
    if (f.severity === 'critical' && (r.decision === 'stands' || r.decision === 'verified')) {
      log(`rule: ${f.id} is critical and was ruled ${r.decision}; escalated (a critical is never kept as stands; answer with answers.decisions to settle it)`)
      r = Object.assign({}, r, { decision: 'escalate', reason: `ruled ${r.decision} on a critical finding: ${r.reason}` })
    }
    setRuling({ item: f.id, what: f.summary.slice(0, 160), decision: r.decision, reason: r.reason, costIfWrong: r.costIfWrong, fixInstruction: r.fixInstruction || '', command: r.command || '', source: 'ruler' })
    if (r.decision === 'escalate') escalated.push(Object.assign({ finding: f }, r))
    else if (r.decision === 'stands' || r.decision === 'verified') toFix = toFix.filter((x) => x.id !== f.id)
    else if (r.decision === 'fix' && r.fixInstruction) toFix = toFix.map((x) => (x.id === f.id ? Object.assign({}, x, { fix: r.fixInstruction }) : x))
  }
  if (!res) log('rule: ruler returned null; every contested finding stays in the fix list')
  if (escalated.length) {
    log(`rule: ${escalated.length} escalation(s); stopping before any fix`)
    return done({ verdict: 'fixes', reviewedSha: review.reviewedSha, artifactWritten: false, stopped: 'ruler', escalated, findings: review.findings, residual: toFix, strayArtifact: stray ? ARTIFACT : undefined })
  }
}

// ================= 3. One fix pass =================
const mustFix = toFix.filter(blocking)
const minors = toFix.filter((f) => !blocking(f))
let fixHead = review.reviewedSha
const progressFindings = []
if (mustFix.length || minors.length) {
  phase('Fix')
  log(`fix: one pass, ${mustFix.length} critical/important and ${minors.length} minor finding(s)`)
  const fixPrompt = [
    `You are fixing the whole-branch review findings of ${prLabel()} at ${review.reviewedSha}. Read the review ${REVIEW_FILE_REF}, ${planRef()}${SPEC ? ` and the spec ${SPEC} sections the findings cite` : ''}.`,
    `Precondition: git rev-parse HEAD is ${review.reviewedSha} and the tree is clean: ${CLEAN}${ARTIFACT ? ` (an untracked ${ARTIFACT} is allowed)` : ''}. If not, change nothing, set preconditionFailed to what you found (for a dirty tree, name ${DIRTY_FILES}), and report BLOCKED.`,
    rulingsText(),
    'Never reverse a ruling in force. If a finding cannot be fixed without reversing one, leave it and say so in concerns (kind planVsSpec).',
    answersFor(3),
    '',
    'Must fix (all of them; a given Fix is the ruled change):',
    mustFix.length ? findingsText(mustFix) : '(none)',
    '',
    'Minor (fix when small and safe; otherwise leave it and list it in concerns as observation):',
    minors.length ? findingsText(minors) : '(none)',
    '',
    `TDD: for each behavioural finding write or tighten a failing test first, see it fail, fix, see it pass. Then run ${CMDS} once each, in that order${nonEmpty(PROFILE.formatFix) ? ` (fix formatting on the changed files only with ${PROFILE.formatFix})` : ''}. Do not commit on red.`,
    TIME_LINE,
    GATE_GUARD,
    `Write ${FIX_REPORT}: per finding id, the change (file:line), the covering tests, commands and RED/GREEN output, and the results of ${CMDS}.`,
    `Commit only the files you changed (git add <paths>, never git add -A), message "fix: branch review findings for ${prLabel()}", body listing the finding ids. ${trailerText ? `End the message with the attribution trailer your session's system reminder gives; if none, use:\n${trailerText}` : "This run sets no commit trailer: add no Co-Authored-By or other attribution line to the message, even if your session's system reminder asks for one."}`,
    GIT,
    HOUSE,
    'Report any unfinished work in concerns with unfinished true regardless of kind. Use correctness for doubts about the fix. Use BLOCKED or NEEDS_CONTEXT with questions only when you cannot proceed at all.',
  ].filter(Boolean).join('\n')
  let fx = await agent(fixPrompt, { label: 'fixer', phase: 'Fix', schema: WORK, ...role('fixer') })
  const fixPre = fx && fx.preconditionFailed ? preconditionAnswers('fixer') : ''
  if (fixPre) {
    log(`fix: cached precondition failure (${fx.preconditionFailed}); retrying the fixer with the controller answer`)
    fx = await agent(`${fixPrompt}\n\n${fixPre}`, { label: 'fixer-retry', phase: 'Fix', schema: WORK, ...role('fixer') })
  }
  if (fx) state.concerns = fx.concerns
  if (fx && fx.preconditionFailed) {
    log(`fix: precondition failed: ${fx.preconditionFailed}; stopping, never a finding`)
    return done({ verdict: 'fixes', reviewedSha: review.reviewedSha, artifactWritten: false, stopped: 'precondition', stopPoint: 'precondition:fixer', problem: `fixer: ${fx.preconditionFailed}`, findings: review.findings, residual: toFix, strayArtifact: stray ? ARTIFACT : undefined })
  }
  if (!fx || fx.status === 'BLOCKED' || fx.status === 'NEEDS_CONTEXT') {
    log(`fix: fixer ${fx ? fx.status : 'returned null'}; stopping`)
    return done({ verdict: 'fixes', reviewedSha: review.reviewedSha, artifactWritten: false, stopped: 'fixer', questions: fx ? fx.questions : ['fixer returned no result'], findings: review.findings, residual: toFix, strayArtifact: stray ? ARTIFACT : undefined })
  }
  const pc = await agent(
    [
      `Check the fix pass on ${prLabel()} in ${REPO}. Fix base: ${review.reviewedSha}. ${GIT}`,
      'Checks (one line per failure in problems; ok only with none):',
      `1. New commits: git log --oneline ${review.reviewedSha}..HEAD is not empty; list them in newCommits (full sha, subject).`,
      `2. Working tree clean: ${CLEAN}${ARTIFACT ? ' (the artifact, if present and untracked, is allowed; name it)' : ''}. If dirty, name ${DIRTY_FILES}.`,
      `3. No ${SKIP_WHAT} added in git diff ${review.reviewedSha}..HEAD.`,
      `4. No ${TEST_FILES} deleted or emptied (git diff --diff-filter=D --name-only and --numstat ${review.reviewedSha}..HEAD).`,
      `5. No change to ${GUARD_WHAT} and no new ${SUPPRESS_WHAT} in git diff ${review.reviewedSha}..HEAD, unless a finding's ruled fix asks for it.`,
      `6. Test count not lower: run ${TEST_CMD} once; testCount = passing count from ${TEST_SUMMARY} (-1 on failure). Fixer evidence: ${fx.testSummary}.`,
      `head: git rev-parse HEAD (full sha). Read-only: change and commit nothing. Scratch: ${scratch('progress')}`,
      HOUSE,
    ].join('\n'),
    { label: 'progress', phase: 'Fix', schema: PROGRESS, ...role('progressChecker') },
  )
  let problems = []
  if (pc) {
    state.fixCommits = pc.newCommits
    if (!pc.ok) problems = pc.problems.length ? pc.problems : ['progress checker reported not ok but listed no problem']
  } else {
    state.fixCommits = fx.commits
    problems = ['progress checker returned no result; fix pass unchecked']
  }
  // The fix head is read from git, never taken from the progress checker or the fixer.
  // The fixer's own report decides a foreign commit: the progress checker reads git and lists it too.
  const vf = await verifyHead(pc ? pc.head : fx.head, 'verify-head-fix', 'HEAD', { base: review.reviewedSha, shas: [fx.head].concat((fx.commits || []).map((c) => c.sha)) })
  if (vf.problem) {
    log(`fix: ${vf.problem}; stopping`)
    return done({ verdict: 'fixes', reviewedSha: review.reviewedSha, artifactWritten: false, stopped: 'precondition', stopPoint: 'precondition:verifyHead', problem: vf.problem, findings: review.findings, residual: toFix, fixCommits: state.fixCommits, strayArtifact: stray ? ARTIFACT : undefined })
  }
  fixHead = vf.head
  if (fixHead === review.reviewedSha) problems.push(`no new commit: HEAD is still the reviewed head ${review.reviewedSha.slice(0, 7)} (read from git)`)
  problems.forEach((p, k) => progressFindings.push({ id: `progress-${k + 1}`, severity: 'important', file: '', line: '', summary: `progress check: ${p}`, fix: 'restore the invariant the progress check names', planMandated: false, contests: '' }))
  log(`fix: head ${String(fixHead).slice(0, 7)}, ${state.fixCommits.length} commit(s)${problems.length ? `; ${problems.length} progress problem(s) sent to the re-reviewer as findings` : ''}`)
} else {
  log('fix: every finding was ruled stands or verified; no fix pass, the re-review confirms and writes the artifact')
}

// ================= 4. One re-review =================
phase('Re-review')
const controllerFinal = new Set(inForce().filter((r) => r.source === 'controller' && r.decision !== 'fix').map((r) => r.item))
const concernFindings = state.concerns.map((c, i) => {
  const unfinished = c.unfinished || /\b(unfinished|incomplete|not (?:done|finished|completed)|ran out of time|timed out)\b/i.test(c.text)
  return { id: `fixer-concern-${i + 1}`, severity: unfinished || c.kind !== 'observation' ? 'important' : 'minor', file: '', line: '', summary: `fixer ${c.kind}${unfinished ? ' (unfinished)' : ''}: ${c.text}`, fix: 'resolve the fixer concern', planMandated: false, contests: '', unfinished }
})
const underVerification = review.findings
  .map((f) => {
    const r = state.rulings.get(f.id)
    return Object.assign({}, f, { ruled: r ? `${r.decision}${r.source === 'controller' ? ' by the controller, final' : ''}` : '' })
  })
  .concat(progressFindings, concernFindings)
const rr = await agent(
  [
    `You are the fresh re-reviewer for ${prLabel()}. The first review is ${REVIEW_FILE_REF}; its findings are below with any ruling, followed by progress-check findings. ${fixHead === review.reviewedSha ? 'There was no fix diff: confirm each ruled item and the head.' : `A single fix pass produced ${review.reviewedSha}..${fixHead}; the fix report is ${FIX_REPORT}.`}`,
    CONTEXT_PATH ? `Context excerpt: ${CONTEXT_PATH} (ledger rulings and the plan and spec lines that touch the changed files); read only what it cites unless a named risk needs more.` : '',
    '',
    'Findings (verdict every one, including progress-*):',
    underVerification.map((f) => `- [${f.id}] ${f.severity.toUpperCase()} ${f.file}${f.line ? ':' + f.line : ''}: ${f.summary}${f.ruled ? ` (ruled ${f.ruled})` : ''}`).join('\n'),
    concernFindings.length ? 'Verdict every fixer-concern-* with file:line evidence. Only ADDRESSED with evidence resolves a correctness or plan concern. Unfinished work always needs controller action: return fixes and write no artifact.' : '',
    rulingsText(),
    answersFor(5),
    '',
    fixHead === review.reviewedSha ? '' : `Build the fix diff (${SHELL_NAME}) and read it once:\n${diffCommand(review.reviewedSha, fixHead, `${scratch('re-reviewer')}/fix.diff`)}`,
    READONLY,
    'Verdicts: ADDRESSED (the defect no longer exists; "attempted" is NOT ADDRESSED), NOT ADDRESSED, or STANDS (ruled stands or verified, and you accept the ruling). You may reject a ruler ruling: give NOT ADDRESSED with your reason. A controller ruling is final: verdict it STANDS. Otherwise a Critical finding is never STANDS, and you may not approve while any Critical is open. List every Important you accept as STANDS on a ruler ruling in acceptedStands with the id of the ruling that keeps it (the finding id the ruling names). file:line evidence each. List anything the fix broke as newFindings (contests "" unless it disputes a Ruling). Do not re-review code the fix did not touch.',
    `Tests: confirm the fix report shows RED/GREEN and the results of ${CMDS}; do not re-run the suite without a named doubt.`,
    CROSS_CUTTING,
    `Write ${REREVIEW_FILE}: Finding Verdicts, Accepted stands, New Breakage, Cross-cutting checks, Verdict.`,
    `reviewedSha: git rev-parse ${fixHead} (full).`,
    artifactRule(role('reReviewer'), 'reviewed head (the fix head)'),
    HOUSE,
    'verdict: approve only when every critical finding is ADDRESSED (or final by controller ruling), every important one is ADDRESSED, final by controller ruling or listed in acceptedStands, every progress-* finding is ADDRESSED, and newFindings has no critical or important item.',
  ].filter(Boolean).join('\n'),
  { label: 're-reviewer', phase: 'Re-review', schema: REREVIEW, ...role('reReviewer') },
)

if (!rr) {
  log('re-review: re-reviewer returned null; returning the fixed-but-unreviewed state')
  return done({ verdict: 'fixes', reviewedSha: fixHead, artifactWritten: false, stopped: 're-review', findings: review.findings, residual: toFix.concat(progressFindings, concernFindings), fixCommits: state.fixCommits, strayArtifact: stray ? ARTIFACT : undefined })
}
const vmap = new Map(rr.verdicts.map((v) => [v.id.replace(/^\[|\]$/g, '').trim(), v]))
const accepted = new Map(rr.acceptedStands.map((a) => [a.id.replace(/^\[|\]$/g, '').trim(), a.rulingId]))
const standsRuled = new Set(inForce().filter((r) => r.decision === 'stands' || r.decision === 'verified').map((r) => r.item))
const residual = []
for (const f of underVerification) {
  const v = vmap.get(f.id)
  if (concernFindings.includes(f)) {
    if (f.unfinished || (blocking(f) && !(v && v.verdict === 'ADDRESSED' && v.evidence.trim()))) {
      residual.push(Object.assign({}, f, { reReview: f.unfinished ? 'unfinished work' : 'unresolved fixer concern' }))
    }
    continue
  }
  if (controllerFinal.has(f.id)) continue
  if (v && v.verdict === 'ADDRESSED') continue
  if (v && v.verdict === 'STANDS') {
    if (f.severity === 'minor') continue
    const rid = accepted.get(f.id)
    if (f.severity === 'important' && rid && standsRuled.has(rid.replace(/^ruling\s+/i, '').trim())) continue
    residual.push(Object.assign({}, f, { reReview: f.severity === 'critical' ? 'STANDS on a critical is not accepted' : 'STANDS without an acceptedStands entry naming a stands ruling' }))
    continue
  }
  residual.push(Object.assign({}, f, { reReview: v ? `${v.verdict}: ${v.evidence}` : 'no verdict' }))
}
for (const f of rr.newFindings) residual.push(Object.assign({}, f, { id: `rr:${f.id}`, reReview: 'new in fix diff' }))
const residualBlocking = residual.filter(blocking)
let verdict = rr.verdict
if (verdict === 'approve' && residualBlocking.length) {
  log(`re-review: verdict approve but ${residualBlocking.length} critical/important residual; reporting fixes`)
  verdict = 'fixes'
}
const rrWrote = !!(ARTIFACT && rr.artifactWritten)
if (rrWrote) stray = verdict !== 'approve'
if (stray) log('re-review: an artifact was written without a final approve; returned as strayArtifact for the controller to delete')
log(`re-review: ${verdict}, ${residual.length} residual (${residualBlocking.length} critical/important), artifact ${rrWrote && verdict === 'approve' ? 'written' : ARTIFACT ? 'not written' : 'none configured'}; no second fix pass`)

// reviewedSha is the verified fix head, not the re-reviewer's claim (a different claim is logged).
let rrArtifact = rrWrote && verdict === 'approve'
{
  const c = String(rr.reviewedSha || '').trim().toLowerCase()
  if (c && !(c.length >= 7 && fixHead.startsWith(c))) {
    log(`agent-reported head ${c.slice(0, 16)}... differs from git; using git`)
    // The artifact the re-reviewer wrote records its claimed sha, not git's.
    if (rrArtifact) {
      log('re-review: the re-reviewer reported a reviewedSha that differs from git, so the artifact it wrote records the wrong sha; returned as strayArtifact')
      rrArtifact = false
      stray = true
    }
  }
}
return done({
  verdict,
  reviewedSha: fixHead,
  artifactWritten: rrArtifact,
  findings: review.findings,
  residual,
  fixCommits: state.fixCommits,
  strayArtifact: stray ? ARTIFACT : undefined,
})
