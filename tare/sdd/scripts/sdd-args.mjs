// sdd-args.mjs: build the Workflow args for sdd-task from the installed kit's profile, a plan and
// task numbers, and extract each task's brief from the plan. Node only, no dependencies.
//
// Usage (PowerShell or Git Bash; every path may be relative, every path written is absolute):
//   node <kit>/scripts/sdd-args.mjs brief <plan.md> <N> <out.md>
//     Writes the "Task N" section of the plan to out (a generic task-brief extractor). N is a task id:
//     a positive integer ("Task 7") or a name of letters, digits, dot, dash and underscore ("Task SW1").
//     Exit codes: 0 written, 2 usage or missing plan, 3 task not found.
//   node <kit>/scripts/sdd-args.mjs build [--kit <installed workflows dir>] --plan <plan.md> --task <N[,M...]>
//       --repo <repoDir> [--wave <name>] [--work-dir <dir>] [--label <prefix>] [--branch <b>] [--base <sha>]
//       [--budget lean|standard|strict] [--tier <name>] [--ui] [--ticket <ref>] [--ids <ids>]
//       [--spec-refs <text>] [--global-constraints <text|@file>] [--carries <text|@file>]
//       [--trailer <text>] [--profile <json|file>] [--profile-name <name>] [--commit implementer|none|controller] [--timeout-min <minutes>] [--force] [--sdd-home <dir>]
//     For each task: extracts the brief to <workDir>/<label>-t<N>-brief.md and writes
//     <workDir>/<label>-t<N>-args.json (report: <label>-t<N>-report.md), then prints the launch line
//     with the absolute scriptPath. Every work file carries the label, so another --label is a
//     separate run in the same folder.
//     --wave <name>: one sdd-wave args file instead, <workDir>/<label>-<name>-wave-args.json, with a
//     tasks entry per task in the order given (base is the first task's; the wave chains the rest).
//     --commit: who commits (default the implementer). A brief line "Commit: none" (the task changes no
//     tracked file; HEAD at the base is a finish) or "Commit: controller" (the implementer's seat cannot write
//     git; a committer agent commits its files) sets it per task; --commit overrides every task.
//     --timeout-min <minutes>: each build and fix seat's time limit (1 to 1440), as timeoutMin in the args; the
//     implementer and fixer prompts say it, so a seat plans its proofs and commits before it is stopped.
//     --profile-name <name>: look up <sddHome>/profiles/<name>.json instead of the main checkout's folder
//     name (a linked worktree takes its main checkout's name, then its own folder name).
//     --kit omitted: the kit install.mjs put in <repo>/.claude/sdd-kit for the repo's own profile,
//     ~/.claude/sdd/profiles/<repo folder>.json; a warning when that profile changed since the
//     install. With no repo install, the user-level one (install.mjs --user, <sdd home>/kit.json):
//     the launch is by name, Workflow({ name: "sdd-task", args }), and args.profile carries the repo
//     profile whole (checked first), --profile merged over it. --profile stays the per-run override.
//     base and branch come from git in repoDir (git rev-parse HEAD, git branch --show-current) unless
//     given. workDir defaults to ~/.claude/sdd/runs/<repo folder>/<plan file name>-<key>, outside the
//     repo (in a linked worktree: <repo>/sandbox/sdd/<plan file name>-<key>, which the engine needs and
//     install.mjs git-excludes; a warning when it is inside the repo and not ignored); <key> is 8 hex of a hash of the repo's and the plan's absolute paths, so two plans with
//     one file name, or two clones with one folder name, never share it.
//     Optional fields are written only when given, so the profile supplies the rest at run time.
//     An existing args file with different content is refused without --force: a resume needs the
//     same args, and a changed file silently re-runs every agent from the first changed prompt.
//     Exit codes: 0 written, 2 usage, a bad kit or a missing field, 3 task not found.
// Brief rules: the section starts at the heading "Task N" (the whole task id) and
// ends before the next heading of the same or a higher level. Headings inside fenced code blocks
// (``` or ~~~, any length, any info string) are ignored; a fence closes only on a bare run of the
// same character at least as long as the one that opened it (CommonMark).
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PRESETS, checkProfile, checkoutInfo, defaultSddHome, fwd, kitVersion, loadProfile, localKitDir, mergeProfile, readText, repoProfile, userKitFile } from './lib/profile.mjs'

const usage = (msg) => Object.assign(new Error(msg), { exitCode: 2 })

// A task id: a positive integer ("Task 7") or a name of letters, digits, dot, dash and underscore that
// starts and ends with a letter or digit ("Task SW1"), at most 40 characters.
const TASK_ID = /^(?!0)[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38}[A-Za-z0-9])?$/
export function checkTaskId(n) {
  if (!TASK_ID.test(String(n))) throw usage(`task id must be a positive integer or a name of letters, digits, dot, dash and underscore that starts and ends with a letter or digit, at most 40 characters: ${n}`)
  if (/^\d+$/.test(n) && !Number.isSafeInteger(Number(n))) throw usage(`numeric task id must be a safe integer: ${n}`)
  return String(n)
}
// A dot inside the id belongs to it; a final dot may punctuate the heading.
const HEADING = /^#+[ \t]+Task[ \t]+([^\s:),\u2014]+?)(?=[\s:),\u2014]|\.(?:\s|$)|$)[ \t]*[:.),\u2014-]?[ \t]*(.*)$/
// The id as written in the args: a number stays a number, a name a string.
export const taskValue = (n) => (/^\d+$/.test(String(n)) ? Number(n) : String(n))

// Returns the section text (LF, trailing newline) or null when there is no "Task N" heading.
export function extractBrief(planText, n) {
  const id = checkTaskId(n)
  const out = []
  let inFence = false, fchar = '', flen = 0, inTask = false, tlevel = 0
  for (const raw of planText.split('\n')) {
    const line = raw.replace(/\r$/, '')
    const fm = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (inFence) {
      if (fm && fm[1][0] === fchar && fm[1].length >= flen && /^[ \t]*$/.test(line.slice(fm[0].length))) inFence = false
      if (inTask) out.push(line)
      continue
    }
    if (fm) {
      inFence = true
      fchar = fm[1][0]
      flen = fm[1].length
      if (inTask) out.push(line)
      continue
    }
    const hm = /^(#+)[ \t]/.exec(line)
    if (hm) {
      if (inTask && hm[1].length <= tlevel) break
      if (!inTask && HEADING.exec(line)?.[1] === id) {
        inTask = true
        tlevel = hm[1].length
      }
    }
    if (inTask) out.push(line)
  }
  return inTask ? `${out.join('\n')}\n` : null
}

// Who commits this task, from a line of its own in the brief: "Commit: none" (the task changes no tracked
// file) or "Commit: controller" (the implementer's seat cannot write git; a committer agent commits).
// undefined when the brief has no such line (the implementer commits).
export function briefCommit(brief) {
  const m = /^[ \t>*_-]*Commit(?:\*\*|__)?:(?:\*\*|__)?[ \t]*(none|controller|implementer)\b/im.exec(brief)
  return m ? m[1].toLowerCase() : undefined
}
const COMMIT_MODES = ['implementer', 'none', 'controller']

// The title from a brief's heading: "### Task 7: SiteConfig schema" -> "SiteConfig schema".
export function briefTitle(brief, n) {
  const id = checkTaskId(n)
  const m = HEADING.exec(brief.split(/\r?\n/)[0])
  return m && m[1] === id && m[2].trim() ? m[2].trim() : `Task ${id}`
}

const textArg = (v) => (v !== undefined && v.startsWith('@') ? readText(path.resolve(v.slice(1))).replace(/\r\n?/g, '\n').trim() : v)
const gitDefault = (repo, gitArgs) => {
  const out = execFileSync('git', ['-C', repo, ...gitArgs], { encoding: 'utf8' })
  return gitArgs.includes('-z') ? out : out.trim()
}
function dirtyTree(repo, git) {
  // A stat refresh only; another git holding index.lock must not fail the build.
  try { git(repo, ['update-index', '-q', '--refresh']) } catch {}
  try {
    git(repo, ['diff', '--quiet', '--ignore-submodules=none', 'HEAD'])
    git(repo, ['diff', '--cached', '--quiet', '--ignore-submodules=none'])
  } catch (e) {
    if (e.status === 1) return true
    throw e
  }
  return git(repo, ['ls-files', '-u', '-z']) || git(repo, ['ls-files', '--others', '--exclude-standard', '-z'])
}

// The installed kit folder: --kit, else the kit of the repo's own profile
// (<sddHome>/profiles/<repo folder>.json; the kit install.mjs put in <repo>/.claude/sdd-kit).
export function findKit(o) {
  const sddHome = o.sddHome ? path.resolve(o.sddHome) : defaultSddHome()
  if (o.kit) return { kitDir: path.resolve(o.kit), warnings: [] }
  const rp = repoProfile(o.repo, sddHome, o.profileName)
  const kitDir = localKitDir(o.repo)
  if (!fs.existsSync(path.join(kitDir, 'sdd-kit.json'))) {
    // No repo install: the user-level one, launched by name, with the repo profile whole in args.profile.
    const userKit = userKitFile(sddHome)
    if (!fs.existsSync(userKit)) throw usage(`build: no sdd install: run /sdd install (once, for every repo), or install.mjs --for ${fwd(path.resolve(o.repo))} for this repo only; the profile is ${rp.file}`)
    const errs = checkProfile(rp.profile)
    if (errs.length) throw usage(`build: ${rp.file} has ${errs.length} problem(s):\n- ${errs.join('\n- ')}`)
    const manifest = JSON.parse(readText(userKit))
    const warnings = manifest.version === kitVersion() ? [] : [`the user install was stamped by version ${manifest.version}; tare's sdd is ${kitVersion()}: run /sdd install to restamp`]
    return { user: true, manifest, repoProfile: rp.profile, warnings, profileFile: rp.file }
  }
  const warnings = []
  const installed = path.join(kitDir, 'profile.json')
  if (fs.existsSync(installed) && JSON.stringify(JSON.parse(readText(installed))) !== JSON.stringify(rp.profile)) {
    warnings.push(`${rp.file} changed since the kit was installed; re-run install.mjs to stamp it (this run uses the installed profile)`)
  }
  return { kitDir, warnings, profileFile: rp.file }
}

// The default work folder's key: two plans with one file name, or two clones with one folder name,
// never share a folder. Windows paths compare without case.
const pathKey = (p) => (process.platform === 'win32' ? fwd(path.resolve(p)).toLowerCase() : fwd(path.resolve(p)))
export const runsKey = (repo, plan) => crypto.createHash('sha1').update(`${pathKey(repo)}\n${pathKey(plan)}`).digest('hex').slice(0, 8)
const refusal = (file, what, label) => usage(`build: ${fwd(file)} exists with ${what}: a run with label "${label}" already used it, and a resume needs the same input. Use another --label for a separate run beside it, or pass --force to replace it for a fresh run of this label (never while that run is active)`)

// Writes text to file unless an existing file differs (refused without force). Returns the status.
function writeArgs(file, text, o, label) {
  let status = 'written'
  if (fs.existsSync(file)) {
    const old = readText(file)
    if (old === text) status = 'unchanged'
    else if (!o.force) throw refusal(file, 'different args', label)
    else status = 'replaced'
  }
  if (!o.dryRun && status !== 'unchanged') {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  return status
}

// o: parsed options. git: (repo, args) => stdout, injectable for the harness.
// Returns { scriptPath, budget, preset, tasks: [{ task, title, briefPath, argsFile?, args, status? }],
// wave?: { argsFile, args, status }, warnings }. With --wave, one sdd-wave args file holds every task.
export function build(o, git = gitDefault) {
  for (const k of ['plan', 'task', 'repo']) if (!o[k]) throw usage(`build: --${k} is required`)
  const kit = findKit(o)
  const wave = o.wave
  if (wave !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(wave)) throw usage('build: --wave must be letters, digits, dot, dash and underscore, at most 40 characters')
  const scriptName = wave ? 'sdd-wave' : 'sdd-task'
  let scriptPath
  let name
  let stamped
  if (kit.user) {
    // launched by name; the workflows carry no profile, so the run's args carry all of it
    if (!kit.manifest.names || !kit.manifest.names[scriptName]) throw usage(`build: the user install names no ${scriptName}; run /sdd install again`)
    name = scriptName
    stamped = kit.repoProfile
  } else {
    const kitDir = kit.kitDir
    const manifestFile = path.join(kitDir, 'sdd-kit.json')
    if (!fs.existsSync(manifestFile)) throw usage(`build: ${fwd(kitDir)} has no sdd-kit.json; pass the folder install.mjs printed`)
    const manifest = JSON.parse(readText(manifestFile))
    scriptPath = manifest.scriptPaths && manifest.scriptPaths[scriptName]
    if (!scriptPath) throw usage(`build: sdd-kit.json names no ${scriptName} scriptPath; re-run install.mjs`)
    stamped = fs.existsSync(path.join(kitDir, 'profile.json')) ? JSON.parse(readText(path.join(kitDir, 'profile.json'))) : {}
  }
  const override = o.profile ? loadProfile(o.profile) : null
  const view = kit.user ? mergeProfile(stamped, override) : Object.assign({}, stamped, override || {})
  // what goes in args.profile: the per-run override over a stamped kit, the whole merged profile for a user one
  const runProfile = kit.user ? view : override || undefined
  const budget = o.budget || (o.tier && view.tiers && view.tiers[o.tier] && view.tiers[o.tier].budget) || view.budget || 'standard'
  if (!PRESETS[budget]) throw usage(`build: --budget must be one of ${Object.keys(PRESETS).join(', ')}`)
  if (o.tier && o.tier !== 'ordinary' && !(view.tiers && view.tiers[o.tier])) throw usage(`build: tier "${o.tier}" is not in the profile's tiers (${Object.keys(view.tiers || {}).join(', ') || 'none'})`)
  const timeoutMin = o.timeoutMin === undefined ? undefined : Number(o.timeoutMin)
  if (timeoutMin !== undefined && !(Number.isInteger(timeoutMin) && timeoutMin > 0 && timeoutMin <= 1440)) throw usage(`build: --timeout-min must be a whole number of minutes from 1 to 1440, got ${o.timeoutMin}`)
  if (o.commit !== undefined && !COMMIT_MODES.includes(o.commit)) throw usage(`build: --commit must be one of ${COMMIT_MODES.join(', ')}`)
  const globalConstraints = textArg(o.globalConstraints)
  if (!globalConstraints && !view.globalConstraints) throw usage('build: no global constraints: pass --global-constraints <text|@file> or set profile.globalConstraints')

  const plan = path.resolve(o.plan)
  if (!fs.existsSync(plan)) throw usage(`build: no such plan file: ${fwd(plan)}`)
  const planText = readText(plan)
  const repo = path.resolve(o.repo)
  const warnings = kit.warnings.slice()
  const branch = o.branch || git(repo, ['branch', '--show-current'])
  if (!branch) throw usage('build: detached HEAD in the repo and no --branch')
  const current = git(repo, ['branch', '--show-current'])
  if (o.branch && current !== o.branch) warnings.push(`branch ${o.branch} is not checked out (current: ${current || 'detached'}); the implementer's precondition will fail`)
  const base = o.base || git(repo, ['rev-parse', 'HEAD'])
  if (!/^[0-9a-f]{40}$/.test(base)) throw usage(`build: base must be a full 40-hex sha, got ${base}`)
  if (dirtyTree(repo, git)) warnings.push('the working tree is not clean; the implementer\'s precondition will fail')
  const slug = path.basename(plan).replace(/\.md$/i, '')
  const sddHome = o.sddHome ? path.resolve(o.sddHome) : defaultSddHome()
  // a linked worktree runs the engine, which wants every folder a run writes to inside the repo: default there
  const info = checkoutInfo(repo)
  const runKey = `${slug}-${runsKey(repo, plan)}`
  const workDir = path.resolve(o.workDir || (info && info.worktree ? path.join(repo, 'sandbox', 'sdd', runKey) : path.join(sddHome, 'runs', path.basename(repo), runKey)))
  const rel = path.relative(repo, workDir)
  const workInRepo = !rel.startsWith('..') && !path.isAbsolute(rel)
  // scratch in the repo goes under node_modules: a bare `node --test`, jest, vitest, pytest and most
  // linters skip it, and it stays in the workspace a Codex seat can write (centimanus#79: a scratch
  // copy of tests/ under sandbox/ was picked up by gate-0's bare `npm test`)
  const scratchRoot = workInRepo ? path.join(repo, 'node_modules', '.sdd-scratch', runKey) : path.join(workDir, 'scratch')
  if (workInRepo && !o.dryRun) {
    const ignore = path.join(repo, 'node_modules', '.sdd-scratch', '.gitignore')
    if (!fs.existsSync(ignore)) {
      fs.mkdirSync(path.dirname(ignore), { recursive: true })
      fs.writeFileSync(ignore, '# sdd-kit scratch\n*\n')
    }
  }
  if (workInRepo && !o.dryRun) {
    try {
      git(repo, ['check-ignore', '-q', '--', fwd(rel)])
    } catch {
      warnings.push(`the work folder ${fwd(workDir)} is inside the repo and not git-ignored; run install.mjs (it lists /sandbox/sdd/ in info/exclude) or ignore it`)
    }
  }
  // a worktree has only tracked files: a plan in the main checkout (private/) is outside the seats' sandbox
  const planRel = path.relative(repo, plan)
  if (info && info.worktree && (planRel.startsWith('..') || path.isAbsolute(planRel))) {
    warnings.push(`the plan is outside this worktree (${fwd(path.dirname(plan))}); a seat reads it by absolute path only if its sandbox allows it: pass the engine --add-dir ${fwd(path.dirname(plan))}`)
  }
  const label = o.label || slug
  const nums = String(o.task).split(',').map((s) => s.trim()).filter(Boolean)
  for (const n of nums) checkTaskId(n)
  if (new Set(nums.map((n) => n.toLowerCase())).size !== nums.length) throw usage(`build: --task repeats a task id (${nums.join(',')})`)
  if (wave) {
    for (const [flag, v] of [['--title', o.title], ['--ids', o.ids], ['--spec-refs', o.specRefs]]) {
      if (v !== undefined && nums.length > 1) throw usage(`build: ${flag} names one task; with --wave and several tasks, edit the wave args file instead`)
    }
  } else if (nums.length > 1) warnings.push(`base is HEAD now (${base.slice(0, 7)}); only task ${nums[0]} can launch with it. Re-run build for each later task after the one before it completes, or use --wave to chain them`)

  const tasks = []
  for (const n of nums) {
    const brief = extractBrief(planText, n)
    if (brief === null) throw Object.assign(new Error(`task ${n} not found in ${fwd(plan)} (no heading matching 'Task ${n}')`), { exitCode: 3 })
    // every work file of a task carries its run label, so another --label is another run's files
    const runLabel = `${label}-t${n}`
    const briefPath = path.join(workDir, `${runLabel}-brief.md`)
    const title = o.title && nums.length === 1 ? o.title : briefTitle(brief, n)
    const reportPath = fwd(path.join(workDir, `${runLabel}-report.md`))
    const perTask = { ticket: o.ticket, ids: o.ids, specRefs: o.specRefs, carries: textArg(o.carries), commit: o.commit || briefCommit(brief) }
    // an existing brief that differs is the cached run's input: same --force rule as the args file
    if (fs.existsSync(briefPath) && readText(briefPath) !== brief && !o.force) throw refusal(briefPath, 'a different brief', label)
    if (!o.dryRun) {
      fs.mkdirSync(workDir, { recursive: true })
      fs.writeFileSync(briefPath, brief)
    }
    if (wave) {
      const entry = { task: taskValue(n), title, briefPath: fwd(briefPath), reportPath, runLabel }
      for (const [k, v] of Object.entries(perTask)) if (v !== undefined && v !== '') entry[k] = v
      tasks.push({ task: entry.task, title, briefPath: entry.briefPath, args: entry })
      continue
    }
    const args = { task: taskValue(n), title, repoDir: fwd(repo), branch, base, briefPath: fwd(briefPath), reportPath, workDir: fwd(workDir), scratchRoot: fwd(scratchRoot), runLabel }
    const opt = { budget: o.budget, tier: o.tier, ui: o.ui ? true : undefined, ...perTask, timeoutMin, globalConstraints, trailer: o.trailer, profile: runProfile }
    for (const [k, v] of Object.entries(opt)) if (v !== undefined && v !== '') args[k] = v
    const argsFile = path.join(workDir, `${runLabel}-args.json`)
    const status = writeArgs(argsFile, `${JSON.stringify(args, null, 2)}\n`, o, label)
    tasks.push({ task: args.task, title, briefPath: args.briefPath, argsFile: fwd(argsFile), args, status })
  }
  const out = { scriptPath, name, budget, preset: PRESETS[budget], tasks, warnings }
  if (wave) {
    const args = { wave, repoDir: fwd(repo), branch, base, workDir: fwd(workDir), scratchRoot: fwd(scratchRoot) }
    const opt = { budget: o.budget, tier: o.tier, ui: o.ui ? true : undefined, timeoutMin, globalConstraints, trailer: o.trailer, profile: runProfile }
    for (const [k, v] of Object.entries(opt)) if (v !== undefined && v !== '') args[k] = v
    args.tasks = tasks.map((t) => t.args)
    const argsFile = path.join(workDir, `${label}-${wave}-wave-args.json`)
    out.wave = { argsFile: fwd(argsFile), args, status: writeArgs(argsFile, `${JSON.stringify(args, null, 2)}\n`, o, label) }
  }
  return out
}

function parse(argv) {
  const o = {}
  const names = { '--kit': 'kit', '--plan': 'plan', '--task': 'task', '--repo': 'repo', '--work-dir': 'workDir', '--label': 'label', '--branch': 'branch', '--base': 'base', '--budget': 'budget', '--tier': 'tier', '--ticket': 'ticket', '--ids': 'ids', '--spec-refs': 'specRefs', '--global-constraints': 'globalConstraints', '--carries': 'carries', '--trailer': 'trailer', '--profile': 'profile', '--title': 'title', '--wave': 'wave', '--sdd-home': 'sddHome', '--commit': 'commit', '--profile-name': 'profileName', '--timeout-min': 'timeoutMin' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--ui') o.ui = true
    else if (a === '--force') o.force = true
    else if (a === '--dry-run') o.dryRun = true
    else if (names[a]) {
      const v = argv[++i]
      if (v === undefined) throw usage(`${a} needs a value`)
      o[names[a]] = v
    } else throw usage(`unknown option ${a}`)
  }
  return o
}

// The head of a launch line: by name for a user-level install, by absolute path for a stamped one.
const launch = (r) => (r.name ? `Workflow({ name: "${r.name}"` : `Workflow({ scriptPath: "${r.scriptPath}"`)

function main(argv) {
  const [cmd, ...rest] = argv
  if (cmd === 'brief') {
    if (rest.length !== 3) throw usage('usage: node sdd-args.mjs brief <plan.md> <N> <out.md>')
    const [plan, n, out] = rest
    if (!fs.existsSync(plan)) throw usage(`no such plan file: ${plan}`)
    const brief = extractBrief(readText(plan), n)
    if (brief === null) throw Object.assign(new Error(`task ${n} not found in ${plan} (no heading matching 'Task ${n}')`), { exitCode: 3 })
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
    fs.writeFileSync(out, brief)
    console.log(`wrote ${out}: ${brief.split('\n').length - 1} lines`)
    return
  }
  if (cmd === 'profile') {
    // The repo profile as one JSON object, for args.profile where no build runs (branch-review on a user install).
    const o = parse(rest)
    if (!o.repo) throw usage('usage: node sdd-args.mjs profile --repo <dir> [--sdd-home <dir>]')
    const rp = repoProfile(o.repo, o.sddHome ? path.resolve(o.sddHome) : defaultSddHome(), o.profileName)
    const errs = checkProfile(rp.profile)
    if (errs.length) throw usage(`profile: ${rp.file} has ${errs.length} problem(s):\n- ${errs.join('\n- ')}`)
    console.log(JSON.stringify(rp.profile))
    return
  }
  if (cmd === 'build') {
    const r = build(parse(rest))
    for (const w of r.warnings) console.log(`warning: ${w}`)
    console.log(`budget ${r.budget}: maxRounds ${r.preset.maxRounds}, maxAgents ${r.preset.maxAgents} (${r.preset.note})`)
    if (r.wave) {
      for (const t of r.tasks) console.log(`task ${t.task} "${t.title}": brief ${t.briefPath}`)
      console.log(`wave ${r.wave.args.wave}: args ${r.wave.argsFile} (${r.wave.status})`)
      console.log(`  ${launch(r)}, args: <contents of ${r.wave.argsFile}> })`)
      return
    }
    for (const t of r.tasks) {
      console.log(`task ${t.task} "${t.title}": brief ${t.briefPath}; args ${t.argsFile} (${t.status})`)
      console.log(`  ${launch(r)}, args: <contents of ${t.argsFile}> })`)
    }
    return
  }
  throw usage('usage: node sdd-args.mjs brief <plan.md> <N> <out.md> | profile --repo <dir> | build [--kit <dir>] --plan <plan.md> --task <N[,M...]> --repo <dir> [--wave <name>] [options]')
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    main(process.argv.slice(2))
  } catch (e) {
    console.error(`sdd-args: ${e.message}`)
    process.exit(e.exitCode || 2)
  }
}
