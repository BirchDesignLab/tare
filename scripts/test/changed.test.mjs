// Selection logic of scripts/test/changed.mjs, on a small fixture tree. Run: node --test scripts/test/changed.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { changedFiles, selectTests } from './changed.mjs'

const script = join(dirname(fileURLToPath(import.meta.url)), 'changed.mjs')

const FIXTURE = {
  'tare/hooks/register.tsx': `import { A } from './features/a/index'\nimport { B } from './features/b/index'\nimport { util } from './shared/util'\nexport const R = [A, B, util]\n`,
  'tare/hooks/catalog.ts': `export const CATALOG = []\n`,
  'tare/hooks/features/a/index.ts': `import { state } from './state'\nimport { util } from '../../shared/util'\nexport const A = [state, util]\n`,
  'tare/hooks/features/a/state.ts': `export const state = 1\n`,
  'tare/hooks/features/a/options.json': `{}\n`,
  'tare/hooks/features/b/index.ts': `import { state } from '../a/state'\nimport type { T } from '../../../types'\nexport const B: T = state\n`,
  'tare/hooks/features/zzz/x.ts': `export const x = 1\n`,
  'tare/hooks/shared/util.ts': `export const util = 2\n`,
  'tare/types/index.d.ts': `export type T = number\n`,
  // As in the real tree: tests mount the module through the engine, so nothing imports register.
  'tare/tests/solo.ts': `import { CATALOG } from '../hooks/catalog'\nexport const solo = CATALOG\n`,
  'tare/hooks/doctor.ts': `import { dep } from './dep'\nexport const doctor = dep\n`,
  'tare/hooks/dep.ts': `export const dep = 3\n`,
  'tare/tests/doctor.test.ts': `import { doctor } from '../hooks/doctor'\nvoid doctor\n`,
  'tare/tests/a/a.test.ts': `import { solo } from '../solo'\nimport { A } from '../../hooks/features/a/index'\nvoid [solo, A]\n`,
  'tare/tests/a/other.test.ts': `export {}\n`,
  'tare/tests/b/b.test.ts': `import { solo } from '../solo'\nimport { B } from '../../hooks/features/b/index'\nvoid [solo, B]\n`,
  'tare/tests/c/c.test.ts': `import { solo } from '../solo'\nvoid solo\n`,
  'tare/tests/shared.test.ts': `import { util } from '../hooks/shared/util'\nvoid util\n`,
  'tare/tests/types.test.ts': `import type { T } from '../types'\nlet t: T\nvoid t\n`,
  'README.md': 'hi\n',
}

const ALL = Object.keys(FIXTURE).filter(f => f.endsWith('.test.ts')).sort()
let root

function write(base, rel, text) {
  const p = join(base, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, text)
}
const sel = (changed, opts) => [...selectTests(root, changed, opts).selected.keys()].sort()

before(() => {
  root = mkdtempSync(join(tmpdir(), 'changed-fixture-'))
  for (const [f, t] of Object.entries(FIXTURE)) write(root, f, t)
})
after(() => rmSync(root, { recursive: true, force: true }))

describe('selectTests', () => {
  test('a feature file selects its test folder and tests that import it without passing through register', () => {
    assert.deepEqual(sel(['tare/hooks/features/a/state.ts']), ['tare/tests/a/a.test.ts', 'tare/tests/a/other.test.ts', 'tare/tests/b/b.test.ts'])
  })

  test('a feature file that only register imports selects only its folder', () => {
    assert.deepEqual(sel(['tare/hooks/features/b/index.ts']), ['tare/tests/b/b.test.ts'])
  })

  test('a non-module file in a feature folder maps by folder', () => {
    assert.deepEqual(sel(['tare/hooks/features/a/options.json']), ['tare/tests/a/a.test.ts', 'tare/tests/a/other.test.ts'])
  })

  test('a feature with no tests selects nothing and says so', () => {
    const r = selectTests(root, ['tare/hooks/features/zzz/x.ts'])
    assert.equal(r.selected.size, 0)
    assert.ok(r.notes.some(n => /zzz/.test(n)))
  })

  test('shared code selects every test that imports it, through the graph', () => {
    assert.deepEqual(sel(['tare/hooks/shared/util.ts']), ['tare/tests/a/a.test.ts', 'tare/tests/shared.test.ts'])
  })

  test('register, catalog and levels select every test: nothing imports them, the engine loads them', () => {
    for (const f of ['tare/hooks/register.tsx', 'tare/hooks/catalog.ts', 'tare/hooks/levels.ts']) assert.deepEqual(sel([f]), ALL, f)
  })

  test('doctor selects the tests that import it', () => {
    assert.deepEqual(sel(['tare/hooks/doctor.ts']), ['tare/tests/doctor.test.ts'])
  })

  test('a file only doctor imports selects doctor tests', () => {
    assert.deepEqual(sel(['tare/hooks/dep.ts']), ['tare/tests/doctor.test.ts'])
  })

  test('a hub nothing imports (check, checkpane, tare) selects every test', () => {
    assert.deepEqual(sel(['tare/hooks/check.ts']), ALL)
  })

  test('types select their importers, through the graph', () => {
    assert.deepEqual(sel(['tare/types/index.d.ts']), ['tare/tests/b/b.test.ts', 'tare/tests/types.test.ts'])
  })

  test('the shared test helper selects its importers', () => {
    assert.deepEqual(sel(['tare/tests/solo.ts']), ['tare/tests/a/a.test.ts', 'tare/tests/b/b.test.ts', 'tare/tests/c/c.test.ts'])
  })

  test('a changed test file selects itself', () => {
    assert.deepEqual(sel(['tare/tests/c/c.test.ts']), ['tare/tests/c/c.test.ts'])
  })

  test('a deleted feature file still selects its folder', () => {
    assert.deepEqual(sel(['tare/hooks/features/a/gone.ts']), ['tare/tests/a/a.test.ts', 'tare/tests/a/other.test.ts'])
  })

  test('a changed test file that no longer exists is skipped', () => {
    assert.deepEqual(sel(['tare/tests/c/removed.test.ts']), [])
  })

  test('plugin.json and tsconfig select everything', () => {
    assert.deepEqual(sel(['tare/.claude-plugin/plugin.json']), ALL)
    assert.deepEqual(sel(['tare/tsconfig.json']), ALL)
  })

  test('files with no test (docs, repo scripts) select nothing and are noted', () => {
    const r = selectTests(root, ['README.md', 'scripts/build/manifest.mjs', 'tare/README.md'])
    assert.equal(r.selected.size, 0)
    assert.equal(r.notes.length, 3)
  })

  test('all selects every test file', () => {
    assert.deepEqual(sel([], { all: true }), ALL)
  })

  test('every selected test carries a reason', () => {
    for (const why of selectTests(root, ['tare/hooks/features/a/state.ts']).selected.values()) assert.ok(why.length > 0)
  })
})

describe('changedFiles and the command', () => {
  let repo
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: repo, encoding: 'utf8' })

  before(() => {
    repo = mkdtempSync(join(tmpdir(), 'changed-repo-'))
    for (const [f, t] of Object.entries(FIXTURE)) write(repo, f, t)
    git('init', '-q')
    git('add', '-A')
    git('commit', '-q', '-m', 'base')
  })
  after(() => rmSync(repo, { recursive: true, force: true }))

  test('a clean tree has no changes', () => {
    assert.deepEqual(changedFiles(repo, 'HEAD'), [])
  })

  test('tracked edits, untracked files and deletions all count', () => {
    writeFileSync(join(repo, 'tare/hooks/features/a/state.ts'), 'export const state = 5\n')
    writeFileSync(join(repo, 'tare/tests/c/fresh.test.ts'), 'export {}\n')
    rmSync(join(repo, 'tare/hooks/features/zzz/x.ts'))
    assert.deepEqual(changedFiles(repo, 'HEAD'), ['tare/hooks/features/a/state.ts', 'tare/hooks/features/zzz/x.ts', 'tare/tests/c/fresh.test.ts'])
  })

  test('a version bump alone in catalog.ts or plugin.json is not a change; anything else in them is', () => {
    write(repo, 'tare/hooks/catalog.ts', "export const VERSION = '1.0.0'\nexport const CATALOG = []\n")
    write(repo, 'tare/.claude-plugin/plugin.json', '{\n  "name": "t",\n  "version": "1.0.0"\n}\n')
    git('add', 'tare/hooks/catalog.ts', 'tare/.claude-plugin/plugin.json')
    git('commit', '-q', '-m', 'versions')
    write(repo, 'tare/hooks/catalog.ts', "export const VERSION = '1.0.1'\nexport const CATALOG = []\n")
    write(repo, 'tare/.claude-plugin/plugin.json', '{\n  "name": "t",\n  "version": "1.0.1"\n}\n')
    assert.ok(!changedFiles(repo, 'HEAD').some(f => f === 'tare/hooks/catalog.ts' || f === 'tare/.claude-plugin/plugin.json'))
    write(repo, 'tare/hooks/catalog.ts', "export const VERSION = '1.0.1'\nexport const CATALOG = [1]\n")
    write(repo, 'tare/.claude-plugin/plugin.json', '{\n  "name": "u",\n  "version": "1.0.1"\n}\n')
    assert.ok(['tare/.claude-plugin/plugin.json', 'tare/hooks/catalog.ts'].every(f => changedFiles(repo, 'HEAD').includes(f)))
    git('checkout', '--', 'tare/hooks/catalog.ts', 'tare/.claude-plugin/plugin.json')
  })

  test('--list prints the selection and why, and runs nothing', () => {
    const r = spawnSync(process.execPath, [script, '--list', '--base', 'HEAD'], { cwd: repo, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /tare\/tests\/a\/a\.test\.ts/)
    assert.match(r.stdout, /tare\/tests\/c\/fresh\.test\.ts/)
    assert.doesNotMatch(r.stdout, /tare\/tests\/shared\.test\.ts/)
  })

  test('nothing selected says so and exits 0', () => {
    git('add', '-A')
    git('commit', '-q', '-m', 'second')
    const r = spawnSync(process.execPath, [script, '--base', 'HEAD'], { cwd: repo, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /nothing to run/i)
  })
})
