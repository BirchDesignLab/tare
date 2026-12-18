// Tests for manifest.mjs: node --test scripts/build/manifest.test.mjs (no dependencies).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { MARKS, composeBands, composeCalls, composeCatalog, composeImports, composeOptions, composeTypes, idOf, lint, parseState, prefixed, pricesAsOf, readFeatures, readShared, splice } from './manifest.mjs'

const feature = (over = {}) => ({ name: 'radar', id: 'radar', title: 'Radar', level: 'flow', order: 1, blurb: '', skills: [], options: {}, entry: 'index.ts', ...over })

test('ids and prefixes match levels.ts', () => {
  assert.equal(idOf('usage-meter'), 'usageMeter')
  assert.equal(idOf('_probe'), 'probe')
  assert.equal(prefixed('radar', 'gitSeconds'), 'radarGitSeconds')
})

test('parseState splits the copied text from the State members', () => {
  const s = parseState(
    ['// header', 'export type Told = { noted: boolean }', '', '/** doc */', 'export interface State {', '  told: Told', "  'demo': { band: string[] | null }", '  /** x */', '  count?: number', '}', ''].join('\n'),
    'radar/state.d.ts',
  )
  assert.deepEqual(s.errors, [])
  assert.deepEqual(s.keys, ['told', 'demo', 'count'])
  assert.deepEqual(s.types, ['Told'])
  assert.equal(s.rest, '// header\nexport type Told = { noted: boolean }')
})

test('parseState refuses imports and a missing State', () => {
  assert.match(parseState("import type { X } from './x'\nexport interface State { a: X }", 'f').errors[0], /self-contained/)
  assert.match(parseState('export type A = 1', 'f').errors[0], /no `export interface State/)
})

test('composeTypes inlines fragments and refuses a shared key or type name', () => {
  const a = feature({ name: 'a', state: parseState('export type T = 1\nexport interface State { demo: T }', 'a') })
  const b = feature({ name: 'b', state: parseState('export type T = 2\nexport interface State { demo: number }', 'b') })
  const errors = []
  const text = composeTypes([a], errors)
  assert.deepEqual(errors, [])
  assert.match(text, /export type T = 1/)
  assert.match(text, /tare: \{\n {6}\/\/ a\n {6}demo: T\n {4}\}/)
  assert.doesNotMatch(text, /export \{\}/)
  composeTypes([a, b], errors)
  assert.equal(errors.length, 2)
})

test('composeOptions: level, an override per feature, own fields prefixed and titled', () => {
  const errors = []
  const config = composeOptions([feature({ options: { gitSeconds: { type: 'number', title: 'git every', description: 'd', default: 30 } } })], errors)
  assert.deepEqual(errors, [])
  assert.deepEqual(Object.keys(config), ['level', 'radar', 'radarGitSeconds'])
  assert.deepEqual(config.radar.options, ['auto', 'on', 'off'])
  assert.equal(config.radar.default, 'auto')
  assert.equal(config.radarGitSeconds.title, 'Radar: git every')
  assert.equal(config.level.default, 'core')
})

test('composeOptions refuses a clash', () => {
  const errors = []
  composeOptions([feature({ options: { x: { type: 'number', title: 't', description: 'd', default: 1 } } }), feature({ name: 'radar-x', id: 'radarX' })], errors)
  assert.equal(errors.length, 1)
})

test('imports and calls name only features that have a hooks module and pass on itself', () => {
  const fs = [feature(), feature({ name: 'sdd', id: 'sdd', entry: undefined })]
  assert.deepEqual(composeImports(fs), ["import { register as radarFeature } from './features/radar/index'"])
  assert.equal(composeCalls(fs)[1], "  if (wants('radar')) radarFeature(on, own('radar'), ctx('radar'))")
})

test('splice keeps the indentation of the begin marker', () => {
  const text = 'a\n  // <b>\n  old\n  // </b>\nz\n'
  assert.equal(splice(text, ['// <b>', '// </b>'], ['x', 'y']).text, 'a\n  // <b>\n  x\n  y\n  // </b>\nz\n')
  assert.equal(splice(text, ['// <b>', '// </b>'], []).text, 'a\n  // <b>\n  // </b>\nz\n')
  assert.ok(splice('none', ['// <b>', '// </b>'], []).error)
})

test('lint finds a matcherless hook and a foreign state ref', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tare-lint-'))
  writeFileSync(
    join(dir, 'a.ts'),
    [
      "on('session.start', async ($, e, next) => next(e))",
      "on('turn.start', {}, async ($, e, next) => next(e))",
      "on('command.run', { command: 'x' }, async () => ({ text: '' }))",
      "on('tool.call', hook)",
      "const a = atom({ plugin: 'radar', key: 'told' } as const, 0)",
      "const b = atom({ plugin: 'tare', key: 'told' } as const, 0)",
    ].join('\n'),
  )
  const errors = lint(dir)
  assert.equal(errors.length, 3)
  assert.match(errors[0], /a\.ts:1: on\('session\.start', hook\) has no matcher/)
  assert.match(errors[1], /a\.ts:4: on\('tool\.call'/)
  assert.match(errors[2], /a\.ts:5: a \$\.state ref names plugin 'radar'/)
})

test('readFeatures validates feature.json and sorts by level then order', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tare-features-'))
  const put = (name, json) => {
    mkdirSync(join(dir, name))
    writeFileSync(join(dir, name, 'feature.json'), JSON.stringify(json))
  }
  put('radar', { name: 'radar', title: 'Radar', level: 'flow', order: 40 })
  put('usage-meter', { name: 'usage-meter', title: 'Usage meter', level: 'core', order: 10 })
  put('bad', { name: 'worse', title: '', level: 'turbo', order: 'x' })
  const errors = []
  const fs = readFeatures(dir, errors)
  assert.deepEqual(
    fs.map(f => f.name),
    ['usage-meter', 'radar', 'worse'],
  )
  assert.equal(errors.length, 4)
})

test('composeOptions puts shared fields after the level, unprefixed', () => {
  const errors = []
  const shared = [{ field: 'cacheTtl', spec: { type: 'string', title: 'TTL', description: 'd', default: 'auto' }, usedBy: ['radar'] }]
  const config = composeOptions([feature()], errors, shared)
  assert.deepEqual(errors, [])
  assert.deepEqual(Object.keys(config), ['level', 'cacheTtl', 'radar'])
  assert.equal(config.cacheTtl.title, 'TTL')
})

test('readShared reads usedBy out of the spec and refuses an unknown feature or a field a feature also declares', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tare-shared-'))
  const file = join(dir, 'options.json')
  writeFileSync(file, JSON.stringify({ cacheTtl: { type: 'string', title: 't', description: 'd', default: 'auto', usedBy: ['radar', 'ghost'] } }))
  const errors = []
  const shared = readShared(file, [feature({ options: { cacheTtl: { type: 'string', title: 't', description: 'd', default: 'x' } } })], errors)
  assert.deepEqual(shared[0].spec, { type: 'string', title: 't', description: 'd', default: 'auto' })
  assert.deepEqual(shared[0].usedBy, ['radar', 'ghost'])
  assert.equal(errors.length, 2)
  assert.deepEqual(readShared(join(dir, 'none.json'), [], []), [])
})

test("composeCatalog lists each feature's shared options, SHARED_OPTIONS and the version", () => {
  const text = composeCatalog([feature()], [{ field: 'cacheTtl', spec: {}, usedBy: ['radar'] }], '1.2.3')
  assert.match(text, /export const VERSION = '1\.2\.3'/)
  assert.match(text, /options: \[\], shared: \['cacheTtl'\], skills: \[\]/)
  assert.match(text, /\{ name: 'cacheTtl', usedBy: \['radar'\] \},/)
})

test('a feature with a band is imported with it; the bands go highest priority first, each guarded alone', () => {
  const fs = [feature({ name: 'lean-gate', id: 'leanGate', band: 10 }), feature({ name: 'usage-meter', id: 'usageMeter', band: 30 }), feature()]
  assert.equal(composeImports(fs)[0], "import { band as leanGateBand, register as leanGateFeature } from './features/lean-gate/index'")
  assert.equal(composeImports(fs)[2], "import { register as radarFeature } from './features/radar/index'")
  const lines = composeBands(fs)
  assert.equal(lines[0], "if (isOn('usage-meter')) {")
  assert.equal(lines[2], '    const row = await usageMeterBand($, e)')
  assert.equal(lines[8], "if (isOn('lean-gate')) {")
  assert.equal(lines.length, 16)
  // the band drawn is noted, so the footer knows what the gauge's place holds
  assert.equal(lines[3], "    if (row !== undefined) return drawn('usage-meter', row)")
})

test('a feature may offer a second, resting band at its own priority: below inbox-batcher, above nothing', () => {
  const fs = [feature({ name: 'usage-meter', id: 'usageMeter', band: 30, bandRest: 0 }), feature({ name: 'inbox-batcher', id: 'inboxBatcher', band: 20 }), feature({ name: 'look', id: 'look', band: 1 })]
  assert.equal(composeImports(fs)[0], "import { band as usageMeterBand, bandRest as usageMeterBandRest, register as usageMeterFeature } from './features/usage-meter/index'")
  const calls = composeBands(fs).filter(line => line.includes('await'))
  assert.deepEqual(calls, ['    const row = await usageMeterBand($, e)', '    const row = await inboxBatcherBand($, e)', '    const row = await lookBand($, e)', '    const row = await usageMeterBandRest($, e)'])
  const noted = composeBands(fs).filter(line => line.includes('drawn('))
  assert.deepEqual(noted, ["    if (row !== undefined) return drawn('usage-meter', row)", "    if (row !== undefined) return drawn('inbox-batcher', row)", "    if (row !== undefined) return drawn('look', row)", "    if (row !== undefined) return drawn('usage-meter/rest', row)"])
})

test('one naming rule: a field that already starts with the feature id is refused (it would double)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tare-prefix-'))
  mkdirSync(join(dir, 'handoff'))
  writeFileSync(join(dir, 'handoff', 'feature.json'), JSON.stringify({ name: 'handoff', title: 'Handoff', level: 'flow', order: 70 }))
  writeFileSync(join(dir, 'handoff', 'options.json'), JSON.stringify({ handoffDir: { type: 'string', title: 't', description: 'd', default: '' }, dir: { type: 'string', title: 't', description: 'd', default: '' } }))
  const errors = []
  readFeatures(dir, errors)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /handoffDir starts with the feature id/)
})

test('the price date comes from asOf, else the note', () => {
  assert.equal(pricesAsOf({ asOf: '2026-11-01' }), '2026-11-01')
  assert.equal(pricesAsOf({ note: 'took platform pricing on 10-22-26. Edit here' }), '10-22-26')
  assert.equal(pricesAsOf({}), 'unknown')
})

// #84: the generated band block is spliced at its begin marker's indent, so the hook around it must be indented to match.
test("register.tsx's AbovePrompt hook reads right around its generated band block", () => {
  const lines = readFileSync(new URL('../../tare/hooks/register.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n').split('\n')
  const indent = l => /^ */.exec(l)[0].length
  const hook = lines.findIndex(l => l.includes("on('ui.render', { component: 'AbovePrompt' }"))
  assert.ok(hook >= 0)
  const tryAt = lines.findIndex((l, i) => i > hook && l.trim() === 'try {')
  const begin = lines.findIndex(l => l.includes(MARKS.bands[0]))
  const end = lines.findIndex(l => l.includes(MARKS.bands[1]))
  const fin = lines.findIndex((l, i) => i > end && l.trim() === '} finally {')
  assert.equal(indent(lines[tryAt]), indent(lines[hook]) + 2, 'try is one level inside the hook')
  assert.equal(indent(lines[begin]), indent(lines[tryAt]) + 2, 'the generated block is one level inside the try')
  assert.equal(indent(lines[fin]), indent(lines[tryAt]), 'finally lines up with try')
  for (const l of lines.slice(hook, fin + 3)) assert.equal(indent(l) % 2, 0, `an odd indent: ${l}`)
})

// #84: the footer's memory is cleared when usage-meter loads again (the plugin loads its own copy of the module, so the source is checked).
test('usage-meter resets the footer when it registers', () => {
  const text = readFileSync(new URL('../../tare/hooks/features/usage-meter/index.tsx', import.meta.url), 'utf8')
  assert.match(text, /S\.ctx = ctx\r?\n\s*resetFooter\(\)/)
})
