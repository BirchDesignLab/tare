// install.mjs: stamp a repo profile into the sdd-kit workflows and copy them where a controller
// launches them with an absolute scriptPath. Node only, no dependencies.
//
// Usage (PowerShell or Git Bash):
//   node <kit>/scripts/install.mjs --profile <file.json | inline JSON> [--to <dir> | --repo <repoDir>] [--dry-run]
//
// Targets:
//   (default)       ~/.claude/sdd/<profile.name>/workflows/   user scope; nothing lands in a repo
//   --to <dir>      <dir>
//   --repo <dir>    <dir>/.claude/workflows/, plus "<.claude/workflows/** eol=lf>" in <dir>/.gitattributes
//                   and <dir>/.superpowers/sdd/.gitignore (ignore everything), both idempotent
// Each target gets the stamped workflows (LF endings, the profile and kit inlined as literals:
// workflow scripts cannot read files), profile.json (the profile as given) and sdd-kit.json (kit
// version, profile name, the absolute scriptPath of each workflow). Re-running overwrites them.
// Prints the absolute scriptPath to launch. Exit codes: 0 installed, 2 usage or a bad profile.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { KIT_DIR, WORKFLOW_FILES, checkProfile, fwd, kitVersion, loadProfile, readText, stamp } from './lib/profile.mjs'

const GITATTR_LINE = '.claude/workflows/** text eol=lf'

export function targetDir(opts, profile) {
  if (opts.repo) return path.join(path.resolve(opts.repo), '.claude', 'workflows')
  if (opts.to) return path.resolve(opts.to)
  return path.join(os.homedir(), '.claude', 'sdd', profile.name || 'default', 'workflows')
}

// Returns { dir, files: [abs paths written], scriptPaths: { name: abs } }; throws on a bad profile.
export function install(opts) {
  const profile = loadProfile(opts.profile)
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
  return { dir: fwd(dir), files: writes.map(([f]) => fwd(f)), scriptPaths }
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
    else if (a === '--dry-run') o.dryRun = true
    else throw Object.assign(new Error(`unknown option ${a}`), { exitCode: 2 })
  }
  if (!o.profile) throw Object.assign(new Error('--profile is required'), { exitCode: 2 })
  if (o.to && o.repo) throw Object.assign(new Error('--to and --repo are exclusive'), { exitCode: 2 })
  return o
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parse(process.argv.slice(2))
    const r = install(opts)
    console.log(`${opts.dryRun ? 'would write' : 'wrote'} ${r.files.length} file(s) under ${r.dir}`)
    for (const f of r.files) console.log(`  ${f}`)
    for (const [name, p] of Object.entries(r.scriptPaths)) console.log(`${name}: Workflow({ scriptPath: "${p}", args })`)
  } catch (e) {
    console.error(`install: ${e.message}`)
    process.exit(e.exitCode || 2)
  }
}
