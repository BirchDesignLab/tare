// mutants.mjs: proves the harness can fail. Copies the kit's workflows, breaks one rule at a time
// and runs the harness against the copy (--workflows-dir), limited (--only) to the scenario that
// guards that rule. Every mutant must make that scenario FAIL; a mutant the harness lets through is a
// hole in the harness (or a rule nothing guards). Birch's pattern, made profile-aware: several
// mutants drop a profile field on the floor (verify commands, shell, no-remote list, guards) and
// only the dotnet, PowerShell or minimal-profile scenarios can see it.
//
// Usage (PowerShell or Git Bash): node tare/sdd/test/mutants.mjs [--list] [name-fragment]
// Scratch copies go to a temp folder that is removed afterwards. Exit code 0 when every mutant is
// caught, 1 otherwise.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const NL = '\n'
const CR = '\r'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const KIT = path.resolve(HERE, '..')
const SRC = path.join(KIT, 'workflows')
const TASK = 'sdd-task.js'
const WAVE = 'sdd-wave.js'
const REVIEW = 'branch-review.js'
// A file with a folder (scripts/...) is a script mutant: the whole kit is copied, with the plugin
// manifest the installer reads, and the copy's own harness runs.
const ARGS = 'scripts/sdd-args.mjs'
const LEDGER = 'scripts/append-ledger.mjs'
const lines = (...l) => l.join(NL)

// [name, file, find, replace, scenario fragment that must fail]
const MUTANTS = [
  // sdd-task: profile-driven parts
  ['the gate ignores profile.verify', TASK, 'const GATE_CMDS = V.all ? [V.all] : [V.lint, V.typecheck, V.coverage || V.test].filter(Boolean)', "const GATE_CMDS = ['pnpm lint', 'pnpm typecheck', 'pnpm coverage']", 'dotnet profile on PowerShell: no TypeScript-profile'],
  ['sdd-task ignores profile.shell', TASK, "const SHELL = PROFILE.shell || 'bash'", "const SHELL = 'bash'", 'dotnet profile on PowerShell: no TypeScript-profile'],
  ['sdd-task ignores profile.guards.files', TASK, "const GUARD_FILES = strList(GUARDS.files, 'profile.guards.files')", 'const GUARD_FILES = []', 'standard fix round'],
  ['sdd-task ignores args.profile', TASK, 'const PROFILE = merge(STAMPED_PROFILE, A.profile)', 'const PROFILE = merge(STAMPED_PROFILE, {})', 'standard happy path'],
  ['sdd-task drops the no-remote rule', TASK, '  `- ${NO_REMOTE}`,\n].join', "  '- omitted',\n].join", 'standard happy path'],
  ['sdd-task gives no effort', TASK, 'return { model: r.model, effort: r.effort }', 'return { model: r.model }', 'standard happy path'],
  ['lean sends cannot-verify items to a checker', TASK, "lean: { maxRounds: 1, maxAgents: 12, checker: 'ruler'", "lean: { maxRounds: 1, maxAgents: 12, checker: 'agent'", 'lean: cannot-verify items go to the ruler'],
  ['sdd-task drops the commit message fallback', TASK, 'with ${COMMIT_MSG}. ${TRAILER}`,\n  none:', "with the brief's commit message. ${TRAILER}`,\n  none:", 'standard happy path'],
  ['the reviewer may raise RED order as cannot-verify', TASK, 'one commit holding both test and code is the normal shape, never a cannotVerify item; ', '', 'standard happy path'],
  ['sdd-task verifyHead accepts a sha cat-file did not confirm', TASK, "return new RegExp(`(?<![A-Za-z])EXISTS ${sha}(?![0-9a-f])`).test(String(catFile || '')) ? sha : null", 'return sha', 'verifyHead: a fabricated head'],
  // sdd-wave
  ['the wave accepts a relative sddTaskPath', WAVE, 'if (!isAbsolute(A.sddTaskPath)) fail(', 'if (false) fail(', 'wave: a relative sddTaskPath'],
  ['the wave ignores the stamped KIT.dir', WAVE, "SDD_TASK = `${fwd(KIT.dir).replace(/\\/+$/, '')}/sdd-task.js`", "SDD_TASK = 'sdd-task.js'", 'wave: tasks run in order through the stamped'],
  ['the wave trusts the child head', WAVE, '    base = v.head', '    base = res.head', 'wave: verifyHead between tasks'],
  ['the wave accepts an unconfirmed verify read', WAVE, "  return new RegExp(`(?<![A-Za-z])EXISTS ${sha}(?![0-9a-f])`).test(String(catFile || '')) ? sha : null", '  return sha', 'wave: a bad verifyHead read'],
  ['sdd-task names review files by task number', TASK, 'const REVIEW_FILE = wjoin(`${A.runLabel}-review.md`)', 'const REVIEW_FILE = wjoin(`task-${N}-review.md`)', 'review files: named by the run label'],
  ['the fixer reads review files by pattern', TASK, 'and the implementer report ${A.reportPath} as you need them.${reviewFilesText()}`', 'and the implementer report ${A.reportPath} as you need them. Review files: ${A.workDir}/task-${N}-review*.md.`', 'review files: named by the run label'],
  ['a re-review file is not listed for the next fixer', TASK, '  if (rr) state.reviewFiles.push(out)', '', 'review files: named by the run label'],
  ['the wave names a default report by task number', WAVE, '/${runLabel}-report.md`)', '/task-${t.task}-report.md`)', 'wave: tasks run in order through the stamped'],
  ['sdd-task takes a head no agent of the task reported', TASK, '  if (!foreign.length) return head\n  if (own.adopt) {', '  return head\n  if (own.adopt) {', 'foreign commit: a head no agent'],
  ['sdd-task drops the range check: only HEAD is judged, as before #37', TASK, '  let foreign = foreignIn(got.commits)', '  let foreign = foreignIn(got.commits.slice(-1))', "foreign commit under the implementer's commit"],
  ['sdd-task drops the range check in a fix round (the gap after gate-0)', TASK, '  let foreign = foreignIn(got.commits)', '  let foreign = label === \'verify-head-impl\' ? foreignIn(got.commits) : foreignIn(got.commits.slice(-1))', 'foreign commit between gate-0 and a fix round'],
  ['sdd-task keep does not adopt the foreign commit as its own', TASK, '    addOwn([c.sha])\n    if (!state.commits.some', '    if (!state.commits.some', 'foreign commit: keep adopts it'],
  ['sdd-task ignores an abort answer', TASK, '  if (abortAnswer()) {', '  if (false) {', 'foreign commit: abort stops'],
  ['sdd-task keep adopts a stray that appeared after the stop', TASK, '.filter((f) => !shown.has(f.sha))', '.filter(() => false)', 'foreign commit: a further stray'],
  ['sdd-task stops on the controller\'s own hand commits at committer', TASK, '{ adopt: handCommitted }', '{}', 'controller verifies the dirty head'],
  ['sdd-task trusts a range that does not hold HEAD', TASK, 'commits: c && c.some((x) => x.sha === h) ? c : null', 'commits: c || []', 'foreign commit: an unreadable range'],
  ["sdd-task judges a fix round's head by the progress checker's read", TASK, 'ownShas(roundBase, fx))', 'ownShas(roundBase, pc || fx))', 'foreign commit inside a fix round'],
  ['the wave goes on from a head no task made', WAVE, '    if (/^[0-9a-f]{7,40}$/.test(c)) {', '    if (false) {', 'wave: a head that moved after a task finished'],
  ['branch-review takes a fix head the fixer did not report', REVIEW, '  if (own && head !== own.base && !own.shas.some(same)) {', '  if (false) {', 'review: a fix head the fixer did not report'],
  ['sdd-task ledger lines name no run', TASK, "' ')} [${A.runLabel}@${b7}]`)", "' ')}`)", 'append-ledger: each line names its run'],
  ["the wave's own ledger lines name no run", WAVE, 'const runTag = (label, b) => ` [${label}@${h7(b)}]`', "const runTag = () => ''", 'append-ledger: each line names its run'],
  // append-ledger
  ['append-ledger takes the lock without excluding another appender', LEDGER, "const fd = fs.openSync(file, 'wx')", "const fd = fs.openSync(file, 'w')", 'append-ledger CLI: one appender at a time'],
  ['append-ledger waits out a stale lock', LEDGER, '    if (age > LOCK_STALE_MS) {', '    if (false) {', 'append-ledger CLI: one appender at a time'],
  // sdd-args
  ['sdd-args keys the work folder by plan file name only', ARGS, '`${slug}-${runsKey(repo, plan)}`', 'slug', 'build: two plans with one file name'],
  ['sdd-args names a brief by task number only', ARGS, 'path.join(workDir, `${runLabel}-brief.md`)', 'path.join(workDir, `task-${n}-brief.md`)', 'build: two plans with one file name'],
  ['sdd-args names a report by task number only', ARGS, 'path.join(workDir, `${runLabel}-report.md`)', 'path.join(workDir, `task-${n}-report.md`)', 'build: two plans with one file name'],
  ['the wave goes on past a parked task', WAVE, "  if (res.status !== 'complete') {", '  if (false) {', 'wave: a parked task parks'],
  ['the wave forwards fix rulings', WAVE, "if (r.source === 'checker' || r.decision === 'fix') continue", "if (r.source === 'checker') continue", 'wave: verifyHead between tasks'],
  ['the wave git read drops the no-remote rule', WAVE, '    `- ${NO_REMOTE}`,\n  ].join', "    '- omitted',\n  ].join", 'wave: verifyHead between tasks'],
  ['the wave ignores profile.shell', WAVE, "const SHELL = PROFILE.shell || 'bash'", "const SHELL = 'bash'", 'wave: dotnet profile'],
  ['the wave rethrows sdd-task argument errors', WAVE, " && !/^sdd-task: /.test(msg)) throw e", ') throw e', 'wave: a child that throws'],
  ['the wave lets a wave default beat the task value', WAVE, 'for (const k of DEFAULT_KEYS) if (!(k in out)) put(k, A[k])', 'for (const k of DEFAULT_KEYS) put(k, A[k])', 'wave: wave defaults fill task gaps'],
  ['the wave replaces roles instead of merging them', WAVE, 'roles[k] = Object.assign({}, roles[k] || {}, v)', 'roles[k] = v', 'wave: wave defaults fill task gaps'],
  ['the wave override check is skipped', WAVE, "role('verifyHead') // validate the override now, before any task runs", '', 'wave: a relative sddTaskPath'],
  // centimanus#83: a break the branch caused is never a deferred minor
  ['an older serious review finding goes to the fixer', TASK, '  else if (parkOlder(g)) continue\n', '', 'origin: a serious finding outside the task diff'],
  ['the reviewer is not told the wave base', TASK, '  originText(reviewHead),\n', '', 'origin: a serious finding outside the task diff'],
  ['a serious out-of-scope item is deferred', TASK, "        if (g.severity === 'minor') state.deferredMinors.push(`r${r} out of scope:", "        if (true) state.deferredMinors.push(`r${r} out of scope:", 'origin: the re-review outOfScope'],
  ['an older re-review finding goes to the fixer', TASK, '        else if (!parkOlder(g)) next.push(g)\n      })\n      rr.outOfScope', '        else next.push(g)\n      })\n      rr.outOfScope', 'origin: the re-review outOfScope'],
  ['deferred minors keep arrival order', TASK, '      deferredMinors: deferredSorted(),', '      deferredMinors: state.deferredMinors,', 'deferred minors: ordered by kind'],
  ['the ledger has no deferred count line', TASK, '  if (deferred.length) out.push(`- Task ${N}: deferred:', '  if (false) out.push(`- Task ${N}: deferred:', 'deferred minors: ordered by kind'],
  ['the implementer is not told to find readers', TASK, '  READERS_IMPL,\n', '', 'readers: the implementer greps'],
  ['the wave passes no waveBase', WAVE, "  put('waveBase', A.base)", '', 'wave: tasks run in order through the stamped'],
  ['branch-review excuses a deferred deploy break', REVIEW, ', and a deferred item that breaks a deploy, a build or a data path is a new finding at its real severity (critical or important), whatever the ledger called it', '', 'review: a deferred minor that breaks'],
  ['a CR byte in sdd-wave', WAVE, 'const W = String(A.wave)', `const W = String(A.wave)${CR}`, 'wave: a parked task parks'],
  // branch-review
  ['sdd-task asks for the reminder trailer with none set', TASK, 'const TRAILER = trailerText\n  ?', 'const TRAILER = true\n  ?', 'trailer: none set'],
  ['the committer still says "then the trailer" with none set', TASK, "${trailerText ? ', then the trailer' : ''}", ', then the trailer', 'trailer: none set'],
  ['branch-review asks for the reminder trailer with none set', REVIEW, '${trailerText ? `End the message', '${true ? `End the message', 'trailer: none set'],
  ['branch-review drops the no-remote rule', REVIEW, '  `- ${NO_REMOTE}`,\n].join', "  '- omitted',\n].join", 'review: approve with no artifact configured'],
  ['branch-review drops the read-only rule', REVIEW, "const READONLY = 'Your review is read-only on this checkout:", "const READONLY = 'Your review is careful on this checkout:", 'review: approve with no artifact configured'],
  ['branch-review keeps a claimed artifact with none configured', REVIEW, 'if (!ARTIFACT) review.artifactWritten = review.rawArtifactWritten = false', '', 'review: approve with no artifact configured'],
  ['branch-review keeps a critical as stands', REVIEW, "    if (f.severity === 'critical' && (r.decision === 'stands' || r.decision === 'verified')) {", '    if (false) {', 'review: a critical ruled stands escalates'],
  ['branch-review takes the reviewer sha', REVIEW, '  review.reviewedSha = vr.head', '  review.reviewedSha = review.reviewedSha', 'review: shas come from git'],
  ['branch-review runs a fix pass for minors', REVIEW, 'if (firstBlocking.length === 0) {', 'if (false) {', 'review: minor findings alone'],
  ['branch-review ignores the fast path', REVIEW, 'const FAST_PATH = REVIEWED_LINES !== null && REVIEWED_LINES <= FAST_PATH_MAX_LINES', 'const FAST_PATH = false', 'review: the fast path'],
  ['a slice reviewer ignores its slice budget', REVIEW, 'REVIEW_PRESETS[s.budget].reviewer', 'REVIEW_PRESETS[BUDGET].reviewer', 'review: slices run in order'],
  ['branch-review fixer ignores profile.verify', REVIEW, 'see it fail, fix, see it pass. Then run ${CMDS} once each', 'see it fail, fix, see it pass. Then run pnpm lint once each', 'review: dotnet profile on PowerShell'],
  ['branch-review diff ignores profile.shell', REVIEW, "  if (SHELL === 'powershell') {\n    return [\n      '```powershell',", "  if (false) {\n    return [\n      '```powershell',", 'review: dotnet profile on PowerShell'],
  ['branch-review misses a fixer with no commit', REVIEW, 'if (fixHead === review.reviewedSha) problems.push(', 'if (false) problems.push(', 'review: a fixer that commits nothing'],
  ['branch-review ignores profile.review.roles', REVIEW, 'REVIEW_PRESETS[BUDGET][name], PROFILE_ROLES[name] || {}, OVR[name] || {}', 'REVIEW_PRESETS[BUDGET][name], OVR[name] || {}', 'review: roles: lean preset'],
  ['branch-review drops the no-remote list from the profile', REVIEW, "strList(PROFILE.noRemote, 'profile.noRemote')", "['git push', 'gh pr']", 'review: dotnet profile on PowerShell'],
]

if (process.argv.includes('--list')) {
  for (const m of MUTANTS) console.log(`${m[0]}  [${m[1]}]  -> ${m[4]}`)
  process.exit(0)
}
const filter = process.argv.slice(2).find((a) => !a.startsWith('--'))
const count = (s, sub) => s.split(sub).length - 1
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-kit-mutants-'))
// dir: a workflows copy for the kit's harness; kitCopy: a whole-kit copy whose own harness runs.
function harness(dir, only, kitCopy) {
  const args = kitCopy ? [path.join(kitCopy, 'test', 'harness.mjs')] : [path.join(HERE, 'harness.mjs'), '--workflows-dir', dir]
  if (only) args.push('--only', only)
  return spawnSync(process.execPath, args, { encoding: 'utf8' })
}
const clean = harness(SRC, '')
if (clean.status !== 0) {
  console.log(`the unmodified workflows do not pass the harness:${NL}${clean.stdout}`)
  fs.rmSync(OUT, { recursive: true, force: true })
  process.exit(1)
}
let bad = 0
let ran = 0
let caught = 0
MUTANTS.forEach(([name, file, find, replace, scenario], i) => {
  if (filter && !name.includes(filter)) return
  const dir = path.join(OUT, String(i))
  const kitCopy = file.includes('/') ? path.join(dir, 'sdd') : null
  if (kitCopy) {
    fs.cpSync(KIT, kitCopy, { recursive: true })
    fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
    fs.copyFileSync(path.join(KIT, '..', '.claude-plugin', 'plugin.json'), path.join(dir, '.claude-plugin', 'plugin.json'))
  } else fs.cpSync(SRC, dir, { recursive: true })
  const target = path.join(kitCopy || dir, file)
  const text = fs.readFileSync(target, 'utf8').split(CR).join('')
  const n = count(text, find)
  if (n !== 1) {
    bad++
    console.log(`BAD MUTANT ${name}: the text to break occurs ${n} times in ${file}, not once`)
    return
  }
  fs.writeFileSync(target, text.replace(find, () => replace))
  ran++
  const r = harness(dir, scenario, kitCopy)
  const failed = String(r.stdout).split(NL).filter((l) => l.startsWith('FAIL '))
  if (r.status === 1 && failed.length) {
    caught++
    console.log(`caught   ${name}  (${failed[0].slice(5, 75)})`)
  } else {
    bad++
    const passed = String(r.stdout).split(NL).filter((l) => l.startsWith('ok ')).length
    console.log(`SURVIVED ${name}  (--only "${scenario}" exit ${r.status}; ${passed} scenario(s) passed)`)
  }
})
fs.rmSync(OUT, { recursive: true, force: true })
console.log(`${NL}mutants: ${caught}/${ran} caught${bad ? `, ${bad} bad or surviving` : ''}`)
process.exit(bad ? 1 : 0)
