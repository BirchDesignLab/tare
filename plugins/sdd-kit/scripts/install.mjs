// install.mjs: stamp a repo profile into the sdd-kit workflows and copy them where a controller
// launches them with an absolute scriptPath. Node only, no dependencies.
//
// Usage (PowerShell or Git Bash):
//   node <kit>/scripts/install.mjs [--profile <file.json | inline JSON> | --for <repoDir>]
//       [--to <dir> | --repo <repoDir>] [--dry-run] [--sdd-home <dir>]
//
// Profile: --profile, else the repo's own profile ~/.claude/sdd/profiles/<repo folder name>.json,
// where the repo is --for, else --repo, else the current folder (a profile with no name takes the
// folder name, so each repo gets its own kit folder).
//
// Targets:
//   (default)       ~/.claude/sdd/<profile.name>/workflows/   user scope; nothing lands in a repo
//   --to <dir>      <dir>
//   --repo <dir>    <dir>/.claude/workflows/, plus "<.claude/workflows/** eol=lf>" in <dir>/.gitattributes
//                   and <dir>/.superpowers/sdd/.gitignore (ignore everything), both idempotent
// Each target gets the stamped workflows (LF endings, the profile and kit inlined as literals:
// workflow scripts cannot read files), profile.json (the profile as given) and sdd-kit.json (kit
// version, profile name, the absolute scriptPath of each workflow). Re-running overwrites them.
// Every workflow is stamped (sdd-task, sdd-wave, branch-review); sdd-wave nests sdd-task by the
// absolute path KIT.dir/sdd-task.js. --sdd-home moves ~/.claude/sdd (profiles and default targets).
// Prints the absolute scriptPath to launch. Exit codes: 0 installed, 2 usage or a bad profile.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { KIT_DIR, WORKFLOW_FILES, checkProfile, defaultSddHome, fwd, kitDirFor, kitVersion, loadProfile, readText, repoProfile, stamp } from './lib/profile.mjs'

const GITATTR_LINE = '.claude/workflows/** text eol=lf'

export function targetDir(opts, profile) {
  if (opts.repo) return path.join(path.resolve(opts.repo), '.claude', 'workflows')
  if (opts.to) return path.resolve(opts.to)
  return kitDirFor(profile.name || 'default', opts.sddHome || defaultSddHome())
}

// Returns { dir, files: [abs paths written], scriptPaths: { name: abs }, profileFile? }; throws on a
// bad or missing profile.
export function install(opts) {
  const found = opts.profile ? null : repoProfile(opts.forRepo || opts.repo || process.cwd(), opts.sddHome || defaultSddHome())
  const profile = found ? found.profile : loadProfile(opts.profile)
  const errs = checkProfile(profile)
  if (errs.length) throw Object.assign(new Error(`profile has ${errs.length} problem(s):\n- ${errs.join('\n- ')}`), { exitCode: 2 })
  const dir = targetDir(opts, profile)
  const version = kitVersion()
  const scriptPaths = {}
  const writes = []
  for (const f of WORKFLOW_FILES) {
    const dest = path.join(dir, f)
    scriptPaths[f.replace(/\.js$/, '')] = fwd(dest)
    const kit = { version, profile: profile.name || 'default', dir: fwd(dir) }
    writes.push([dest, stamp(readText(path.join(KIT_DIR, 'workflows', f)), profile, kit)])
  }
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
  if (!opts.dryRun) {
    for (const [file, text] of writes) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
  }
  return { dir: fwd(dir), files: writes.map(([f]) => fwd(f)), scriptPaths, profileFile: found ? found.file : undefined }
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
    else if (a === '--for') o.forRepo = val()
    else if (a === '--dry-run') o.dryRun = true
    else throw Object.assign(new Error(`unknown option ${a}`), { exitCode: 2 })
  }
  if (o.profile && o.forRepo) throw Object.assign(new Error('--profile and --for are exclusive'), { exitCode: 2 })
  if (o.to && o.repo) throw Object.assign(new Error('--to and --repo are exclusive'), { exitCode: 2 })
  return o
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parse(process.argv.slice(2))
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
