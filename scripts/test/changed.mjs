#!/usr/bin/env node
// Run only the plugin tests a change touches. The full suite is CI's job; on a busy machine it times out (issue #45).
//
//   node scripts/test/changed.mjs              run the tests the change touches
//   node scripts/test/changed.mjs --list       print the selection and why, run nothing
//   node scripts/test/changed.mjs --all        the whole suite (on a quiet machine)
//   node scripts/test/changed.mjs --base <ref> compare with <ref> instead of origin/master
//
// "The change" is the branch's diff against the merge-base with origin/master, plus the working tree's edits and untracked files.
// Selection:
//   - a changed test file is always selected;
//   - tare/hooks/features/<f>/** selects tare/tests/<f>/**, and any test that imports a changed module directly or through
//     other modules. The chain stops at the modules that import every feature (register, catalog, check, checkpane, tare, doctor):
//     every test mounts the whole module through them, so passing through them would select everything for any change;
//   - anything engine-wide (hooks/shared, the types, a test helper, and check, checkpane, tare, doctor) selects every test that
//     imports it, through the whole graph (every test, if none does); register, catalog, levels, plugin.json, tsconfig.json and
//     hooks.json are loaded by the engine, not imported by tests, and select every test;
//   - tare/skills and tare/sdd select the tests of the fleet skills and sdd.
//   - a diff of tare/hooks/catalog.ts or plugin.json that only changes the version line is no change (a release bump).
// The tests run on a copy of tare/ with the other test files deleted, so the working tree is left as it is.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'

const TEST_RE = /^tare\/tests\/.+\.test\.(?:tsx?|mts|jsx?|mjs)$/
const MODULE_EXT = ['.ts', '.tsx', '.d.ts', '.mts', '.mjs', '.js', '.jsx', '.json']
const CODE_RE = /\.(?:tsx?|mts|jsx?|mjs)$/
const SCAN_DIRS = ['tare/hooks', 'tare/tests', 'tare/types']
// Importers of every feature: a feature's change does not travel through these.
const HUBS = new Set(['register.tsx', 'catalog.ts', 'check.ts', 'checkpane.tsx', 'tare.ts', 'doctor.ts'].map(f => `tare/hooks/${f}`))
// Files the engine loads and no test imports: a change to one can touch any test.
const WHOLE_PLUGIN = [/^tare\/hooks\/(?:register\.tsx|catalog\.ts|levels\.ts)$/, /^tare\/\.claude-plugin\//, /^tare\/tsconfig\.json$/, /^tare\/hooks\/hooks\.json$/]
const FOLDER_OF = [[/^tare\/skills\//, ['fleet-skills']], [/^tare\/sdd\//, ['sdd']]]

function walk(root, rel, out) {
  let entries
  try {
    entries = readdirSync(join(root, rel), { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git') continue
    const r = `${rel}/${e.name}`
    if (e.isDirectory()) walk(root, r, out)
    else if (MODULE_EXT.some(x => e.name.endsWith(x))) out.push(r)
  }
}

// The relative specifiers a source file imports, requires or re-exports.
function specifiers(text) {
  const out = new Set()
  const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])(\.{1,2}\/[^'"\n]*|\.{1,2})\1/g
  for (const m of text.matchAll(re)) out.add(m[2])
  return out
}

function resolve(from, spec, known) {
  const base = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\/$/, '')
  const stems = [base]
  const js = base.match(/^(.*)\.(?:m?js|jsx)$/)
  if (js) stems.push(js[1])
  for (const s of stems) {
    if (known.has(s)) return s
    for (const x of MODULE_EXT) if (known.has(s + x)) return s + x
    for (const x of MODULE_EXT) if (known.has(`${s}/index${x}`)) return `${s}/index${x}`
  }
  return null
}

// importers: module -> the modules that import it. Modules in `phantom` (deleted files) count as present, so their importers still link.
export function importGraph(root, phantom = []) {
  const files = []
  for (const d of SCAN_DIRS) walk(root, d, files)
  const known = new Set([...files, ...phantom])
  const importers = new Map()
  for (const f of files) {
    if (!CODE_RE.test(f)) continue
    let text
    try {
      text = readFileSync(join(root, f), 'utf8')
    } catch {
      continue
    }
    for (const spec of specifiers(text)) {
      const to = resolve(f, spec, known)
      if (!to || to === f) continue
      if (!importers.has(to)) importers.set(to, new Set())
      importers.get(to).add(f)
    }
  }
  return { files, known, importers }
}

// changed: repo-relative posix paths. Returns { selected: Map<test, why>, notes: string[] }.
export function selectTests(root, changed, { all = false } = {}) {
  const gone = changed.filter(f => !existsSync(join(root, f)))
  const { files, known, importers } = importGraph(root, gone)
  const tests = files.filter(f => TEST_RE.test(f)).sort()
  const selected = new Map()
  const notes = []
  const add = (t, why) => {
    if (!selected.has(t)) selected.set(t, why)
  }
  const inFolder = name => tests.filter(t => t.startsWith(`tare/tests/${name}/`))

  if (all) {
    for (const t of tests) add(t, 'all')
    return { selected, notes }
  }

  const reach = (seed, cut) => {
    const parent = new Map([[seed, null]])
    const queue = [seed]
    let n = 0
    while (queue.length) {
      const cur = queue.shift()
      for (const up of importers.get(cur) ?? []) {
        if (parent.has(up) || (cut && HUBS.has(up))) continue
        parent.set(up, cur)
        queue.push(up)
        if (TEST_RE.test(up)) {
          add(up, parent.get(up) === seed ? `imports ${seed}` : `imports ${parent.get(up)}, which leads to ${seed}`)
          n++
        }
      }
    }
    return n
  }

  for (const f of [...changed].sort()) {
    if (TEST_RE.test(f)) {
      if (existsSync(join(root, f))) add(f, 'changed')
      else notes.push(`${f}: deleted test, nothing to run`)
      continue
    }
    if (WHOLE_PLUGIN.some(re => re.test(f))) {
      for (const t of tests) add(t, `${f} changed (the whole plugin)`)
      continue
    }
    const feature = f.match(/^tare\/hooks\/features\/([^/]+)\//)
    let hit = false
    if (feature) {
      for (const t of inFolder(feature[1])) {
        add(t, `feature ${feature[1]} changed (${f})`)
        hit = true
      }
      if (known.has(f) && reach(f, true)) hit = true
      if (!hit) notes.push(`${f}: no tests for feature ${feature[1]}, and no test imports it`)
      continue
    }
    const folder = FOLDER_OF.find(([re]) => re.test(f))
    if (folder) {
      for (const name of folder[1]) for (const t of inFolder(name)) add(t, `${f} changed`)
      continue
    }
    if (known.has(f) && SCAN_DIRS.some(d => f.startsWith(`${d}/`))) {
      if (!reach(f, false)) {
        if (HUBS.has(f)) for (const t of tests) add(t, `${f} changed, and no test imports it (the whole plugin)`)
        else notes.push(`${f}: no test imports it`)
      }
      continue
    }
    notes.push(`${f}: no test depends on it`)
  }
  return { selected: new Map([...selected].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), notes }
}

function git(root, ...args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || '').trim()}`)
  return r.stdout
}
const lines = s => s.split(/\r?\n/).map(l => l.trim()).filter(Boolean)

// The commit to compare with: the merge-base of HEAD and the ref (default origin/master), else the ref, else HEAD.
export function baseCommit(root, ref) {
  for (const candidate of ref ? [ref] : ['origin/master', 'master', 'origin/main']) {
    try {
      return lines(git(root, 'merge-base', 'HEAD', candidate))[0]
    } catch {}
  }
  if (ref) throw new Error(`--base ${ref}: no such ref`)
  return 'HEAD'
}

// Repo-relative posix paths: the diff against `base` (committed and in the working tree, renames as delete plus add) and untracked files.
// A release bump touches the version in these two files, and both are read by the engine (a change to them selects every test).
// A diff of only the version line is not a change.
const VERSION_LINES = { 'tare/hooks/catalog.ts': /^export const VERSION = /, 'tare/.claude-plugin/plugin.json': /^\s*"version":/ }

function isVersionOnly(root, base, file) {
  const edits = lines(git(root, 'diff', '-U0', '--no-renames', base, '--', file)).filter(l => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l))

  return edits.length > 0 && edits.every(l => VERSION_LINES[file].test(l.slice(1).trimStart()) || VERSION_LINES[file].test(l.slice(1)))
}

export function changedFiles(root, base) {
  const tracked = lines(git(root, 'diff', '--name-only', '--no-renames', base)).filter(f => !(f in VERSION_LINES && isVersionOnly(root, base, f)))
  const untracked = lines(git(root, 'ls-files', '--others', '--exclude-standard'))
  return [...new Set([...tracked, ...untracked])].sort()
}

function parseArgs(argv) {
  const o = { list: false, all: false, base: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--list') o.list = true
    else if (a === '--all') o.all = true
    else if (a === '--base') o.base = argv[++i]
    else if (a.startsWith('--base=')) o.base = a.slice(7)
    else throw new Error(`unknown argument ${a}. Usage: changed.mjs [--list] [--all] [--base <ref>]`)
  }
  if (o.base === undefined || o.base === '') throw new Error('--base needs a ref')
  return o
}

function runCopy(root, selected) {
  const tmp = mkdtempSync(join(tmpdir(), 'tare-changed-'))
  const cleanup = () => rmSync(tmp, { recursive: true, force: true })
  process.on('SIGINT', () => {
    cleanup()
    process.exit(130)
  })
  try {
    const copy = join(tmp, 'tare')
    cpSync(join(root, 'tare'), copy, { recursive: true, filter: src => basename(src) !== 'node_modules' })
    const keep = new Set(selected)
    const drop = []
    walk(tmp, 'tare/tests', drop)
    for (const f of drop) if (TEST_RE.test(f) && !keep.has(f)) rmSync(join(tmp, f), { force: true })
    const win = process.platform === 'win32'
    const r = win
      ? spawnSync(`claude plugin test "${copy}"`, { stdio: 'inherit', shell: true })
      : spawnSync('claude', ['plugin', 'test', copy], { stdio: 'inherit' })
    if (r.error) throw r.error
    return r.status ?? 1
  } finally {
    cleanup()
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const root = lines(git(process.cwd(), 'rev-parse', '--show-toplevel'))[0]
  let selected, notes
  if (opts.all) {
    ;({ selected, notes } = selectTests(root, [], { all: true }))
    console.log(`all ${selected.size} test files`)
  } else {
    const base = baseCommit(root, opts.base)
    const changed = changedFiles(root, base)
    ;({ selected, notes } = selectTests(root, changed))
    console.log(`${changed.length} changed file${changed.length === 1 ? '' : 's'} since ${base.slice(0, 9)}`)
  }
  if (opts.list || !selected.size) {
    for (const [t, why] of selected) console.log(`  ${t}  (${why})`)
    for (const n of notes) console.log(`  - ${n}`)
  }
  if (!selected.size) {
    console.log('Nothing to run: no test file is touched by this change.')
    return 0
  }
  if (opts.list) {
    console.log(`${selected.size} test file${selected.size === 1 ? '' : 's'} selected.`)
    return 0
  }
  for (const n of notes) console.log(`  - ${n}`)
  console.log(`Running ${selected.size} test file${selected.size === 1 ? '' : 's'} on a copy of tare/ (the full suite is CI's job).`)
  return runCopy(root, [...selected.keys()])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main()
  } catch (e) {
    console.error(e.message)
    process.exitCode = 2
  }
}
