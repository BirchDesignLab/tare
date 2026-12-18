// Tests for digest.mjs: node --test scripts/feedback/digest.test.mjs (no dependencies, no network).
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { aliasProjects, cmpVersion, compare, configDir, draftFor, fileDraft, group, parseLine, parseSince, propose, readFolder, readMemory, render, run, verify } from './digest.mjs'

const NOW = Date.parse('2026-12-18T12:00:00Z')
const rec = (over = {}) => ({ v: 1, id: 'a:1', at: '2026-12-10T00:00:00Z', source: 'tare/papercut', version: '1.7.24', session: 's1', signature: 'papercut:x', project: 'acme/site', ...over })
const tmp = () => mkdtempSync(join(tmpdir(), 'digest-'))
const put = (dir, month, name, recs) => {
  mkdirSync(join(dir, month), { recursive: true })
  writeFileSync(join(dir, month, name), recs.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n')
}

test('configDir honours CLAUDE_CONFIG_DIR when non-empty', () => {
  assert.equal(configDir({ CLAUDE_CONFIG_DIR: '/x' }, '/h'), '/x')
  assert.match(configDir({ CLAUDE_CONFIG_DIR: '' }, '/h').replace(/\\/g, '/'), /\/h\/\.claude$/)
})

test('parseLine accepts good records and rejects bad ones', () => {
  assert.ok(parseLine(JSON.stringify(rec())))
  assert.equal(parseLine('{nope'), null)
  assert.equal(parseLine(JSON.stringify(rec({ v: 2 }))), null)
  assert.equal(parseLine(JSON.stringify(rec({ signature: undefined }))), null)
  assert.equal(parseLine(JSON.stringify(rec({ session: undefined }))), null)
  assert.ok(parseLine(JSON.stringify(rec({ session: undefined, run: 'r1' }))))
  assert.equal(parseLine(JSON.stringify(rec({ signature: 'Bad Sig' }))), null)
})

test('readFolder skips quietly, counts skips, dedupes by id', () => {
  const d = tmp()
  put(d, '2026-12', 'a.jsonl', [rec(), rec(), 'garbage', rec({ id: 'a:2' })])
  const r = readFolder(d)
  assert.equal(r.records.length, 2)
  assert.equal(r.skipped, 1)
  assert.deepEqual(readFolder(join(d, 'missing')), { records: [], skipped: 0 })
})

test('readMemory turns type: feedback memories into correction records', () => {
  const c = tmp()
  const m = join(c, 'projects', 'p1', 'memory')
  mkdirSync(m, { recursive: true })
  writeFileSync(join(m, 'a.md'), '---\nname: a\ndescription: Do not do X\ntype: feedback\n---\nbody')
  writeFileSync(join(m, 'b.md'), '---\ndescription: other\ntype: user\n---\n')
  const r = readMemory(c)
  assert.equal(r.length, 1)
  assert.equal(r[0].signature, 'correction')
  assert.equal(r[0].text, 'Do not do X')
  assert.equal(r[0].tool, null)
  assert.equal(r[0].project, null)
})

test('parseSince', () => {
  assert.equal(parseSince('30d'), 30 * 864e5)
  assert.equal(parseSince('2w'), 14 * 864e5)
  assert.equal(parseSince('bad'), null)
})

test('group sums count, counts sessions and projects, derives tool from source', () => {
  const g = group([
    rec({ id: '1', count: 3 }),
    rec({ id: '2', session: 's2', project: 'b/c', at: '2026-12-12T00:00:00Z', version: '1.7.25' }),
    rec({ id: '3', source: 'centimanus/engine', session: undefined, run: 'r1', signature: 'gate:red' }),
    rec({ id: '4', source: 'tare/sdd', tool: 'kit', signature: 'papercut:x' }),
  ])
  const t = g.find(x => x.tool === 'tare')
  assert.equal(t.events, 4)
  assert.equal(t.sessions, 2)
  assert.equal(t.projects.length, 2)
  assert.equal(t.rate, 2)
  assert.equal(t.first, '2026-12-10T00:00:00Z')
  assert.equal(t.last, '2026-12-12T00:00:00Z')
  assert.deepEqual(t.versions, ['1.7.24', '1.7.25'])
  assert.ok(g.find(x => x.tool === 'centimanus' && x.signature === 'gate:red'))
  assert.ok(g.find(x => x.tool === 'kit'))
})

test('compare finds new, rising, falling, gone', () => {
  const groups = group([rec({ id: '1', count: 6, signature: 'a:up' }), rec({ id: '2', signature: 'a:down' }), rec({ id: '3', signature: 'a:new' }), rec({ id: '4', signature: 'a:same' })])
  const prev = { groups: { 'tare|a:up': { rate: 2 }, 'tare|a:down': { rate: 4 }, 'tare|a:same': { rate: 1 }, 'tare|a:old': { rate: 1 } } }
  const c = compare(groups, prev)
  assert.deepEqual(c.new.map(g => g.signature), ['a:new'])
  assert.deepEqual(c.rising.map(g => g.signature), ['a:up'])
  assert.deepEqual(c.falling.map(g => g.signature), ['a:down'])
  assert.deepEqual(c.gone, ['tare|a:old'])
  assert.equal(compare(groups, null).new.length, 4)
})

test('aliasProjects keeps public, assigns private-n once, preserves other keys', () => {
  const cfg = { public: ['BirchDesignLab/tare'], aliases: { 'acme/site': 'private-1' }, dirs: ['x'] }
  const r = aliasProjects(['BirchDesignLab/tare', 'acme/site', 'new/one', null], cfg)
  assert.deepEqual(r.names, ['BirchDesignLab/tare', 'private-1', 'private-2'])
  assert.equal(r.config.aliases['new/one'], 'private-2')
  assert.deepEqual(r.config.dirs, ['x'])
})

test('propose: thresholds, always-propose, open issue skip, gh failure', () => {
  const groups = group([
    rec({ id: '1', count: 3, session: 's1', signature: 'a:hot' }),
    rec({ id: '2', session: 's2', signature: 'a:hot' }),
    rec({ id: '3', signature: 'a:cold' }),
    rec({ id: '4', signature: 'gripe', source: 'tare/gripe' }),
    rec({ id: '5', count: 5, signature: 'a:open' }),
    rec({ id: '6', session: 's2', signature: 'a:open' }),
  ])
  const gh = args => {
    const q = args[args.indexOf('--search') + 1]
    if (q.includes('a:open')) return { ok: true, stdout: JSON.stringify([{ number: 9, body: 'x\nfeedback-signature: a:open\n' }]) }
    return { ok: true, stdout: '[]' }
  }
  const p = propose(groups, { events: 3, sessions: 2 }, gh)
  assert.deepEqual(p.proposals.map(g => g.signature).sort(), ['a:hot', 'gripe'])
  assert.deepEqual(p.hasOpen.map(g => g.signature), ['a:open'])
  const bad = propose(groups, { events: 3, sessions: 2 }, () => ({ ok: false, stdout: '' }))
  assert.equal(bad.unknown, true)
  assert.equal(bad.proposals.length, 3)
  const near = propose(groups, { events: 3, sessions: 2 }, () => ({ ok: true, stdout: JSON.stringify([{ number: 1, body: 'feedback-signature: a:hot-other' }]) }))
  assert.ok(near.proposals.some(g => g.signature === 'a:hot'))
})

test('draft never carries text, detail or ref', () => {
  const g = group([rec({ id: '1', text: 'SECRET sentence', detail: { k: 'DETAILVAL' }, ref: '/path/REF' })])[0]
  const d = draftFor(g, ['private-1'])
  assert.match(d, /^# /)
  assert.match(d, /^feedback-signature: papercut:x$/m)
  assert.match(d, /private-1/)
  assert.doesNotMatch(d, /SECRET|DETAILVAL|REF|acme/)
})

test('cmpVersion ignores +build', () => {
  assert.equal(cmpVersion('0.1.0+abc', '0.1.0+def'), 0)
  assert.equal(cmpVersion('1.7.24', '1.7.25') < 0, true)
  assert.equal(cmpVersion('1.10.0', '1.9.9') > 0, true)
})

test('verify: fixed-in splits by version, later records mean not fixed', () => {
  const g = group([rec({ id: '1', version: '1.7.24', count: 4 }), rec({ id: '2', version: '1.7.26', session: 's2' })])[0]
  const gh = () => ({ ok: true, stdout: JSON.stringify([{ number: 5, body: 'feedback-signature: papercut:x', comments: [{ body: 'fixed-in: 1.7.25' }] }]) })
  const v = verify(g, 'o/r', gh)
  assert.equal(v.length, 1)
  assert.equal(v[0].before.events, 4)
  assert.equal(v[0].after.events, 1)
  assert.equal(v[0].notFixed, true)
})

test('verify: fixed-at splits by time; none after is fixed', () => {
  const g = group([rec({ id: '1', at: '2026-12-01T00:00:00Z' })])[0]
  const gh = () => ({ ok: true, stdout: JSON.stringify([{ number: 5, body: 'feedback-signature: papercut:x\nfixed-at: 2026-12-05T00:00:00Z', comments: [] }]) })
  const v = verify(g, 'o/r', gh)
  assert.equal(v[0].notFixed, false)
  assert.equal(v[0].after.events, 0)
})

test('render has the sections and shows text locally', () => {
  const g = group([rec({ id: '1', text: 'local words' })])
  const md = render({ date: '2026-12-18', groups: g, cmp: compare(g, null), proposals: [{ group: g[0], draft: '/d/x.md' }], unknown: false, verified: [], skipped: 2 })
  for (const s of ['## New and rising', '## Proposals', '## Not fixed', '## Falling and gone', 'Skipped lines: 2', '/d/x.md', 'local words']) assert.ok(md.includes(s), s)
})

const setup = recs => {
  const c = tmp()
  put(join(c, 'tare', 'feedback'), '2026-12', 'tare-s.jsonl', recs)
  return c
}
const quiet = () => ({ ok: true, stdout: '[]' })

test('run writes report, state, draft; keeps an edited draft; --dirs replaces defaults', () => {
  const c = setup([rec({ id: '1', count: 3, session: 's1' }), rec({ id: '2', session: 's2' })])
  const out = run({ config: c, now: NOW, gh: quiet })
  assert.equal(out.proposals.length, 1)
  const draft = join(c, 'tare', 'feedback', 'digests', 'drafts', 'tare-papercut-x.md')
  assert.ok(existsSync(draft))
  assert.ok(existsSync(join(c, 'tare', 'feedback', 'digests', '2026-12-18.md')))
  assert.ok(existsSync(join(c, 'tare', 'feedback', 'digests', 'state.json')))
  const cfg = JSON.parse(readFileSync(join(c, 'tare', 'feedback.json'), 'utf8'))
  assert.equal(cfg.aliases['acme/site'], 'private-1')
  writeFileSync(draft, 'edited')
  run({ config: c, now: NOW, gh: quiet })
  assert.equal(readFileSync(draft, 'utf8'), 'edited')
  const other = run({ config: c, now: NOW, gh: quiet, dirs: [join(c, 'nowhere')] })
  assert.equal(other.groups.length, 0)
})

test('run reads feedback.json dirs and applies --since', () => {
  const c = tmp()
  const extra = join(c, 'extra')
  const cm = { source: 'centimanus/engine', session: undefined, run: 'r1', signature: 'gate:red' }
  put(extra, '2026-12', 'centimanus-engine-r1.jsonl', [rec({ id: 'c:1', ...cm }), rec({ id: 'c:2', ...cm, at: '2026-10-01T00:00:00Z' })])
  mkdirSync(join(c, 'tare'), { recursive: true })
  writeFileSync(join(c, 'tare', 'feedback.json'), JSON.stringify({ dirs: [extra], keep: 1 }))
  const out = run({ config: c, now: NOW, gh: quiet, since: '30d' })
  assert.equal(out.groups[0].events, 1)
  assert.equal(JSON.parse(readFileSync(join(c, 'tare', 'feedback.json'), 'utf8')).keep, 1)
})

test('fileDraft creates the issue and sets board fields by name', () => {
  const c = tmp()
  const dd = join(c, 'tare', 'feedback', 'digests', 'drafts')
  mkdirSync(dd, { recursive: true })
  writeFileSync(join(dd, 'tare-gripe.md'), '# Feedback: gripe (tare)\n\n- tool: tare\n- signature: gripe\n\nfeedback-signature: gripe\n')
  const calls = []
  const fields = [
    { id: 'F1', name: 'Status', options: [{ id: 'O1', name: 'Todo' }] },
    { id: 'F2', name: 'Kind', options: [{ id: 'O2', name: 'Bug' }] },
    { id: 'F3', name: 'Evidence', options: [{ id: 'O3', name: 'Seen by owner' }] },
  ]
  const gh = args => {
    calls.push(args.join(' '))
    if (args[0] === 'issue') return { ok: true, stdout: 'https://github.com/BirchDesignLab/tare/issues/12\n' }
    if (args[1] === 'field-list') return { ok: true, stdout: JSON.stringify({ fields }) }
    if (args[1] === 'view') return { ok: true, stdout: JSON.stringify({ id: 'PID' }) }
    if (args[1] === 'item-add') return { ok: true, stdout: JSON.stringify({ id: 'ITEM' }) }
    return { ok: true, stdout: '' }
  }
  const r = fileDraft('gripe', { config: c, gh })
  assert.equal(r.url, 'https://github.com/BirchDesignLab/tare/issues/12')
  assert.ok(calls.some(x => x.startsWith('issue create --repo BirchDesignLab/tare')))
  assert.ok(calls.some(x => x.includes('project item-add 11 --owner BirchDesignLab')))
  assert.equal(calls.filter(x => x.includes('item-edit')).length, 3)
  assert.ok(r.notes.some(n => /Size/.test(n)))
  assert.throws(() => fileDraft('nope', { config: c, gh }))
  writeFileSync(join(dd, 'centimanus-gripe.md'), '# x\n\n- tool: centimanus\n\nfeedback-signature: gripe\n')
  assert.throws(() => fileDraft('gripe', { config: c, gh }), /--tool/)
  assert.equal(fileDraft('gripe', { config: c, gh, tool: 'tare' }).url, r.url)
})
