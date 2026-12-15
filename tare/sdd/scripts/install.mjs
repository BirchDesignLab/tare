// install.mjs: stamp a repo profile into the sdd-kit workflows and copy them where a controller
// launches them with an absolute scriptPath. Node only, no dependencies.
//
// Usage (PowerShell or Git Bash):
//   node <kit>/scripts/install.mjs [--profile <file.json | inline JSON>] [--for <repoDir>]
//       [--to <dir> | --repo <repoDir>] [--dry-run] [--sdd-home <dir>]
//
// Profile: --profile, else the repo's own profile ~/.claude/sdd/profiles/<name>.json (--profile-name,
// else the main checkout's folder name, else the repo's own), where the repo is --for, else --repo, else the current folder (a profile with no name takes the
// folder name, so each repo gets its own kit folder).
//
// Targets:
//   (default)       <repo>/.claude/sdd-kit/ (the repo: --for, else the current folder), listed in
//                   the repo's .git/info/exclude so git never sees it. Workflow({ scriptPath }) loads
//                   only files the session can read (its folders, nested calls too), and ~/.claude
//                   cannot be added as one (run 10-23-26), so the kit lives in the repo, uncommitted.
//   --to <dir>      <dir> (a folder the controller session can read)
//   --user          once for every repo: <config dir>/workflows/ (CLAUDE_CONFIG_DIR, else ~/.claude),
//                   no profile stamped, KIT.scope "user". Launched by name (Workflow({ name: "sdd-task" })),
//                   so a session started before the install does not see it. sdd-args puts the repo's
//                   profile in args.profile at each run; the manifest is <sdd home>/kit.json. Takes no
//                   --profile, --for, --to or --repo. --workflows-dir moves the target (tests).
//   --repo <dir>    <dir>/.claude/workflows/, plus "<.claude/workflows/** eol=lf>" in <dir>/.gitattributes
//                   and <dir>/.superpowers/sdd/.gitignore (ignore everything), both idempotent
// Each target gets the stamped workflows (LF endings, the profile and kit inlined as literals:
// workflow scripts cannot read files), profile.json (the profile as given) and sdd-kit.json (kit
// version, profile name, the absolute scriptPath of each workflow). Re-running overwrites them.
// The default and --to targets also get dispatch.mjs, stamped the same way: dispatch(name, args) says which
// roles each workflow calls, under which labels, on which model and effort (onetool's engine reads it
// to show every seat before a paid run). --repo and --user write into a folder the runtime scans for
// workflows, so they get none.
// Every workflow is stamped (sdd-task, sdd-wave, branch-review); sdd-wave nests sdd-task by the
// absolute path KIT.dir/sdd-task.js. --sdd-home moves ~/.claude/sdd (profiles and run folders).
// Prints the absolute scriptPath to launch. Exit codes: 0 installed, 2 usage or a bad profile.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { KIT_DIR, WORKFLOW_FILES, checkProfile, defaultSddHome, fwd, kitVersion, loadProfile, localKitDir, readText, repoProfile, stamp, userKitFile, userWorkflowsDir } from './lib/profile.mjs'

const GITATTR_LINE = '.claude/workflows/** text eol=lf'
export const DISPATCH_FILE = 'dispatch.mjs'
const EXCLUDE_LINES = [['# sdd-kit: the stamped workflows (install.mjs)', '/.claude/sdd-kit/'], ['# sdd-kit: the default work folder of a worktree run (install.mjs)', '/sandbox/sdd/']]

export function targetDir(opts) {
  if (opts.repo) return path.join(path.resolve(opts.repo), '.claude', 'workflows')
  if (opts.to) return path.resolve(opts.to)
  return localKitDir(opts.forRepo || process.cwd())
}

// The repo's info/exclude file (worktrees included), or null when repoDir is not a git repo.
function excludeFile(repoDir) {
  try {
    const rel = execFileSync('git', ['-C', repoDir, 'rev-parse', '--git-path', 'info/exclude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return rel ? path.resolve(repoDir, rel) : null
  } catch {
    return null
  }
}

// Returns { dir, files: [abs paths written], scriptPaths: { name: abs }, profileFile?, excluded? };
// throws on a bad or missing profile, or a default target outside a git repo.
export function install(opts) {
  const found = opts.profile ? null : repoProfile(opts.forRepo || opts.repo || process.cwd(), opts.sddHome || defaultSddHome(), opts.profileName)
  const profile = found ? found.profile : loadProfile(opts.profile)
  const errs = checkProfile(profile)
  if (errs.length) throw Object.assign(new Error(`profile has ${errs.length} problem(s):\n- ${errs.join('\n- ')}`), { exitCode: 2 })
  const dir = targetDir(opts)
  const version = kitVersion()
  const scriptPaths = {}
  const writes = []
  for (const f of WORKFLOW_FILES) {
    const dest = path.join(dir, f)
    scriptPaths[f.replace(/\.js$/, '')] = fwd(dest)
    const kit = { version, profile: profile.name || 'default', dir: fwd(dir) }
    writes.push([dest, stamp(readText(path.join(KIT_DIR, 'workflows', f)), profile, kit)])
  }
  if (!opts.repo) writes.push([path.join(dir, DISPATCH_FILE), stamp(readText(path.join(KIT_DIR, 'scripts', DISPATCH_FILE)), profile, { version, profile: profile.name || 'default', dir: fwd(dir) })])
  writes.push([path.join(dir, 'profile.json'), `${JSON.stringify(profile, null, 2)}\n`])
  writes.push([path.join(dir, 'sdd-kit.json'), `${JSON.stringify({ version, profile: profile.name || 'default', scriptPaths }, null, 2)}\n`])
  if (opts.repo) {
    const repo = path.resolve(opts.repo)
    const ga = path.join(repo, '.gitattributes')
    const cur = fs.existsSync(ga) ? readText(ga) : ''
    if (!cur.split(/\r?\n/).includes(GITATTR_LINE)) {
      const eol = cur.includes('\r\n') ? '\r\n' : '\n'
      writes.push([ga, `${cur}${cur && !/\n$/.test(cur) ? eol : ''}# sdd-kit: Workflow({ scriptPath }) refuses CRLF${eol}${GITATTR_LINE}${eol}`])
    }
    const gi = path.join(repo, '.superpowers', 'sdd', '.gitignore')
    if (!fs.existsSync(gi)) writes.push([gi, '# sdd-kit work files (briefs, reports, reviews, scratch)\n*\n'])
  }
  let excluded
  if (!opts.repo && !opts.to) {
    const repo = path.resolve(opts.forRepo || process.cwd())
    const ex = excludeFile(repo)
    if (!ex) throw Object.assign(new Error(`${fwd(repo)} is not a git repo; pass --for <repo> or --to <dir>`), { exitCode: 2 })
    excluded = fwd(ex)
    const cur = fs.existsSync(ex) ? readText(ex) : ''
    const have = cur.split(/\r?\n/)
    const add = EXCLUDE_LINES.filter(([, line]) => !have.includes(line)).map(([note, line]) => `${note}\n${line}\n`).join('')
    if (add) writes.push([ex, `${cur}${cur && !/\n$/.test(cur) ? '\n' : ''}${add}`])
  }
  if (!opts.dryRun) {
    for (const [file, text] of writes) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
  }
  return { dir: fwd(dir), files: writes.map(([f]) => fwd(f)), scriptPaths, profileFile: found ? found.file : undefined, excluded }
}

// The user-level install: the three workflows with no profile, KIT.scope "user", under
// <config dir>/workflows/, and <sdd home>/kit.json. Returns { dir, files, names, kitFile }.
export function userInstall(opts = {}) {
  for (const k of ['profile', 'forRepo', 'to', 'repo']) {
    if (opts[k]) throw Object.assign(new Error('a user install takes no profile, --for, --to or --repo: each run reads the repo profile through sdd-args'), { exitCode: 2 })
  }
  const dir = path.resolve(opts.workflowsDir || userWorkflowsDir())
  const sddHome = path.resolve(opts.sddHome || defaultSddHome())
  const version = kitVersion()
  const kit = { version, profile: 'per-run', dir: fwd(dir), scope: 'user' }
  const names = {}
  const writes = []
  for (const f of WORKFLOW_FILES) {
    const name = f.replace(/\.js$/, '')
    names[name] = fwd(path.join(dir, f))
    writes.push([path.join(dir, f), stamp(readText(path.join(KIT_DIR, 'workflows', f)), null, kit)])
  }
  const kitFile = userKitFile(sddHome)
  writes.push([kitFile, `${JSON.stringify({ version, scope: 'user', dir: fwd(dir), names }, null, 2)}\n`])
  if (!opts.dryRun) {
    for (const [file, text] of writes) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
  }
  return { dir: fwd(dir), files: writes.map(([f]) => fwd(f)), names, kitFile: fwd(kitFile) }
}

function parse(argv) {
  const o = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw Object.assign(new Error(`${a} needs a value`), { exitCode: 2 })
      return v
    }
    if (a === '--profile') o.profile = val()
    else if (a === '--to') o.to = val()
    else if (a === '--repo') o.repo = val()
    else if (a === '--sdd-home') o.sddHome = val()
    else if (a === '--profile-name') o.profileName = val()
    else if (a === '--for') o.forRepo = val()
    else if (a === '--dry-run') o.dryRun = true
    else if (a === '--user') o.user = true
    else if (a === '--workflows-dir') o.workflowsDir = val()
    else throw Object.assign(new Error(`unknown option ${a}`), { exitCode: 2 })
  }
  if (o.to && o.repo) throw Object.assign(new Error('--to and --repo are exclusive'), { exitCode: 2 })
  return o
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parse(process.argv.slice(2))
    if (opts.user) {
      const u = userInstall(opts)
      console.log(`${opts.dryRun ? 'would write' : 'wrote'} ${u.files.length} file(s): the workflows under ${u.dir}, the manifest ${u.kitFile}`)
      for (const name of Object.keys(u.names)) console.log(`${name}: Workflow({ name: "${name}", args })`)
      console.log('A session started before this install does not list them: start a new session to launch by name.')
      process.exit(0)
    }
    const r = install(opts)
    if (r.profileFile) console.log(`profile: ${r.profileFile}`)
    console.log(`${opts.dryRun ? 'would write' : 'wrote'} ${r.files.length} file(s) under ${r.dir}`)
    for (const f of r.files) console.log(`  ${f}`)
    for (const [name, p] of Object.entries(r.scriptPaths)) console.log(`${name}: Workflow({ scriptPath: "${p}", args })`)
  } catch (e) {
    console.error(`install: ${e.message}`)
    process.exit(e.exitCode || 2)
  }
}
