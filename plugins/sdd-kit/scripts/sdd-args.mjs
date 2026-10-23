// sdd-args.mjs: build the Workflow args for sdd-task from the installed kit's profile, a plan and
// task numbers, and extract each task's brief from the plan. Node only, no dependencies.
//
// Usage (PowerShell or Git Bash; every path may be relative, every path written is absolute):
//   node <kit>/scripts/sdd-args.mjs brief <plan.md> <N> <out.md>
//     Writes the "Task N" section of the plan to out (port of queryModule's task-brief.sh).
//     Exit codes: 0 written, 2 usage or missing plan, 3 task not found.
//   node <kit>/scripts/sdd-args.mjs build --kit <installed workflows dir> --plan <plan.md> --task <N[,M...]>
//       --repo <repoDir> [--work-dir <dir>] [--label <prefix>] [--branch <b>] [--base <sha>]
//       [--budget lean|standard|strict] [--tier <name>] [--ui] [--ticket <ref>] [--ids <ids>]
//       [--spec-refs <text>] [--global-constraints <text|@file>] [--carries <text|@file>]
//       [--trailer <text>] [--profile <json|file>] [--force]
//     For each task: extracts the brief to <workDir>/task-<N>-brief.md and writes
//     <workDir>/<label>-t<N>-args.json, then prints the launch line with the absolute scriptPath.
//     base and branch come from git in repoDir (git rev-parse HEAD, git branch --show-current) unless
//     given. workDir defaults to ~/.claude/sdd/runs/<repo folder>/<plan file name>, outside the repo.
//     Optional fields are written only when given, so the profile supplies the rest at run time.
//     An existing args file with different content is refused without --force: a resume needs the
//     same args, and a changed file silently re-runs every agent from the first changed prompt.
//     Exit codes: 0 written, 2 usage, a bad kit or a missing field, 3 task not found.
// Brief rules: the section starts at the heading "Task N" (followed by ":" or any non-digit) and
// ends before the next heading of the same or a higher level. Headings inside fenced code blocks
// (``` or ~~~, any length, any info string) are ignored; a fence closes only on a bare run of the
// same character at least as long as the one that opened it (CommonMark).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PRESETS, fwd, loadProfile, readText } from './lib/profile.mjs'

const usage = (msg) => Object.assign(new Error(msg), { exitCode: 2 })

// Returns the section text (LF, trailing newline) or null when there is no "Task N" heading.
export function extractBrief(planText, n) {
  if (!/^[1-9]\d*$/.test(String(n))) throw usage(`task number must be a positive integer: ${n}`)
  const head = new RegExp(`^#+[ \\t]+Task[ \\t]+${n}([^0-9]|$)`)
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
      if (!inTask && head.test(line)) {
        inTask = true
        tlevel = hm[1].length
      }
    }
    if (inTask) out.push(line)
  }
  return inTask ? `${out.join('\n')}\n` : null
}

// The title from a brief's heading: "### Task 7: SiteConfig schema" -> "SiteConfig schema".
export function briefTitle(brief, n) {
  const first = brief.split('\n')[0]
  const m = new RegExp(`^#+[ \\t]+Task[ \\t]+${n}[ \\t]*[:.)\\u2014-]?[ \\t]*(.*)$`).exec(first)
  return m && m[1].trim() ? m[1].trim() : `Task ${n}`
}

const textArg = (v) => (v !== undefined && v.startsWith('@') ? readText(path.resolve(v.slice(1))).replace(/\r\n?/g, '\n').trim() : v)
const gitDefault = (repo, gitArgs) => execFileSync('git', ['-C', repo, ...gitArgs], { encoding: 'utf8' }).trim()

// o: parsed options. git: (repo, args) => stdout, injectable for the harness.
// Returns { scriptPath, tasks: [{ task, title, briefPath, argsFile, args, status }], warnings }.
export function build(o, git = gitDefault) {
  for (const k of ['kit', 'plan', 'task', 'repo']) if (!o[k]) throw usage(`build: --${k} is required`)
  const kitDir = path.resolve(o.kit)
  const manifestFile = path.join(kitDir, 'sdd-kit.json')
  if (!fs.existsSync(manifestFile)) throw usage(`build: ${fwd(kitDir)} has no sdd-kit.json; pass the folder install.mjs printed`)
  const manifest = JSON.parse(readText(manifestFile))
  const scriptPath = manifest.scriptPaths && manifest.scriptPaths['sdd-task']
  if (!scriptPath) throw usage('build: sdd-kit.json names no sdd-task scriptPath; re-run install.mjs')
  const stamped = fs.existsSync(path.join(kitDir, 'profile.json')) ? JSON.parse(readText(path.join(kitDir, 'profile.json'))) : {}
  const override = o.profile ? loadProfile(o.profile) : null
  const view = Object.assign({}, stamped, override || {})
  const budget = o.budget || (o.tier && view.tiers && view.tiers[o.tier] && view.tiers[o.tier].budget) || view.budget || 'standard'
  if (!PRESETS[budget]) throw usage(`build: --budget must be one of ${Object.keys(PRESETS).join(', ')}`)
  if (o.tier && o.tier !== 'ordinary' && !(view.tiers && view.tiers[o.tier])) throw usage(`build: tier "${o.tier}" is not in the profile's tiers (${Object.keys(view.tiers || {}).join(', ') || 'none'})`)
  const globalConstraints = textArg(o.globalConstraints)
  if (!globalConstraints && !view.globalConstraints) throw usage('build: no global constraints: pass --global-constraints <text|@file> or set profile.globalConstraints')
  if (!o.trailer && !view.trailer) throw usage('build: no commit trailer: pass --trailer or set profile.trailer')

  const plan = path.resolve(o.plan)
  if (!fs.existsSync(plan)) throw usage(`build: no such plan file: ${fwd(plan)}`)
  const planText = readText(plan)
  const repo = path.resolve(o.repo)
  const warnings = []
  const branch = o.branch || git(repo, ['branch', '--show-current'])
  if (!branch) throw usage('build: detached HEAD in the repo and no --branch')
  const current = git(repo, ['branch', '--show-current'])
  if (o.branch && current !== o.branch) warnings.push(`branch ${o.branch} is not checked out (current: ${current || 'detached'}); the implementer's precondition will fail`)
  const base = o.base || git(repo, ['rev-parse', 'HEAD'])
  if (!/^[0-9a-f]{40}$/.test(base)) throw usage(`build: base must be a full 40-hex sha, got ${base}`)
  if (git(repo, ['status', '--porcelain'])) warnings.push('the working tree is not clean; the implementer\'s precondition will fail')
  const slug = path.basename(plan).replace(/\.md$/i, '')
  const workDir = path.resolve(o.workDir || path.join(os.homedir(), '.claude', 'sdd', 'runs', path.basename(repo), slug))
  const label = o.label || slug
  const nums = String(o.task).split(',').map((s) => s.trim()).filter(Boolean)
  if (nums.length > 1) warnings.push(`base is HEAD now (${base.slice(0, 7)}); only task ${nums[0]} can launch with it. Re-run build for each later task after the one before it completes (sdd-wave chains them in part 2)`)

  const tasks = []
  for (const n of nums) {
    const brief = extractBrief(planText, n)
    if (brief === null) throw Object.assign(new Error(`task ${n} not found in ${fwd(plan)} (no heading matching 'Task ${n}')`), { exitCode: 3 })
    const briefPath = path.join(workDir, `task-${n}-brief.md`)
    const runLabel = `${label}-t${n}`
    const args = {
      task: Number(n),
      title: o.title && nums.length === 1 ? o.title : briefTitle(brief, n),
      repoDir: fwd(repo),
      branch,
      base,
      briefPath: fwd(briefPath),
      reportPath: fwd(path.join(workDir, `task-${n}-report.md`)),
      workDir: fwd(workDir),
      scratchRoot: fwd(path.join(workDir, 'scratch')),
      runLabel,
    }
    const opt = { budget: o.budget, tier: o.tier, ui: o.ui ? true : undefined, ticket: o.ticket, ids: o.ids, specRefs: o.specRefs, globalConstraints, carries: textArg(o.carries), trailer: o.trailer, profile: override || undefined }
    for (const [k, v] of Object.entries(opt)) if (v !== undefined && v !== '') args[k] = v
    const argsFile = path.join(workDir, `${runLabel}-args.json`)
    const text = `${JSON.stringify(args, null, 2)}\n`
    let status = 'written'
    if (fs.existsSync(argsFile)) {
      const old = readText(argsFile)
      if (old === text) status = 'unchanged'
      else if (!o.force) throw usage(`build: ${fwd(argsFile)} exists with different args; a resume needs the same args. Pass --force to replace it (a fresh run), or use another --label`)
      else status = 'replaced'
    }
    if (!o.dryRun) {
      fs.mkdirSync(workDir, { recursive: true })
      fs.writeFileSync(briefPath, brief)
      if (status !== 'unchanged') fs.writeFileSync(argsFile, text)
    }
    tasks.push({ task: Number(n), title: args.title, briefPath: fwd(briefPath), argsFile: fwd(argsFile), args, status })
  }
  return { scriptPath, budget, preset: PRESETS[budget], tasks, warnings }
}

function parse(argv) {
  const o = {}
  const names = { '--kit': 'kit', '--plan': 'plan', '--task': 'task', '--repo': 'repo', '--work-dir': 'workDir', '--label': 'label', '--branch': 'branch', '--base': 'base', '--budget': 'budget', '--tier': 'tier', '--ticket': 'ticket', '--ids': 'ids', '--spec-refs': 'specRefs', '--global-constraints': 'globalConstraints', '--carries': 'carries', '--trailer': 'trailer', '--profile': 'profile', '--title': 'title' }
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
  if (cmd === 'build') {
    const r = build(parse(rest))
    for (const w of r.warnings) console.log(`warning: ${w}`)
    console.log(`budget ${r.budget}: maxRounds ${r.preset.maxRounds}, maxAgents ${r.preset.maxAgents} (${r.preset.note})`)
    for (const t of r.tasks) {
      console.log(`task ${t.task} "${t.title}": brief ${t.briefPath}; args ${t.argsFile} (${t.status})`)
      console.log(`  Workflow({ scriptPath: "${r.scriptPath}", args: <contents of ${t.argsFile}> })`)
    }
    return
  }
  throw usage('usage: node sdd-args.mjs brief <plan.md> <N> <out.md> | build --kit <dir> --plan <plan.md> --task <N> --repo <dir> [options]')
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    main(process.argv.slice(2))
  } catch (e) {
    console.error(`sdd-args: ${e.message}`)
    process.exit(e.exitCode || 2)
  }
}
