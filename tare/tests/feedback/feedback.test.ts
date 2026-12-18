// feedback's tests: the writer (shared/feedback.ts), /gripe, and the compaction and permission signals.

import { describe, expect, test } from 'claude-code/testing'

import { cleanDetail, cleanText, projectFrom } from '../../hooks/shared/feedback'
import { solo } from '../solo'
import { CMD, DIR, START, lines, world } from './world'

describe('the privacy rules', () => {
  test('text is cut at 200 characters', () => {
    expect(cleanText('x'.repeat(500))).toHaveLength(200)
    expect(cleanText('short')).toBe('short')
  })

  test('detail keeps numbers, booleans and short enums, and drops everything else key by key', () => {
    expect(
      cleanDetail({
        cents: 41,
        auto: true,
        gate: 'test',
        path: 'src/a.ts',
        win: 'C:\\x',
        words: 'two words',
        long: 'a'.repeat(41),
        ok40: 'a'.repeat(40),
        nested: { a: 1 },
        list: [1],
        nan: Number.NaN,
        empty: '',
        'bad key': 1,
      }),
    ).toEqual({ cents: 41, auto: true, gate: 'test', ok40: 'a'.repeat(40) })
  })

  test('a project is owner/name from an https, ssh or scp-like origin', () => {
    expect(projectFrom('https://github.com/BirchDesignLab/tare.git')).toBe('BirchDesignLab/tare')
    expect(projectFrom('git@github.com:BirchDesignLab/tare.git\n')).toBe('BirchDesignLab/tare')
    expect(projectFrom('ssh://git@host:22/acme/site')).toBe('acme/site')
    expect(projectFrom('')).toBeUndefined()
  })
})

describe('/gripe', () => {
  test('writes one record in the month folder, keeps the words, and toasts Noted.', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-g1')
    await $.session.start(START)
    const said = await $.command.run({ command: 'gripe', args: 'the band hid the prompt', ...CMD })
    expect(said).toEqual({ text: 'Noted.' })
    expect(w.toasts).toContain('Noted.')
    const [rec, ...rest] = lines(w, `${DIR}/2026-12/tare-gripe-sess-g1.jsonl`)
    expect(rest).toEqual([])
    expect(rec).toMatchObject({
      v: 1,
      source: 'tare/gripe',
      session: 'sess-g1',
      signature: 'gripe',
      project: 'BirchDesignLab/tare',
      tool: 'tare',
      vendor: 'claude',
      text: 'the band hid the prompt',
      at: '2026-12-18T12:51:58.000Z',
    })
    expect(String(rec?.id).startsWith('sess-g1:')).toBe(true)
    expect(typeof rec?.version).toBe('string')
  })

  test('long words are cut at 200 and no words writes nothing', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-g2')
    await $.session.start(START)
    await $.command.run({ command: 'gripe', args: '   ', ...CMD })
    expect(w.files.size).toBe(0)
    await $.command.run({ command: 'gripe', args: 'y'.repeat(300), ...CMD })
    expect(String(lines(w, `${DIR}/2026-12/tare-gripe-sess-g2.jsonl`)[0]?.text)).toHaveLength(200)
  })
})

describe('the writer', () => {
  test('records written at once all land, one line each, in order, with unique ids', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-w1')
    await $.session.start(START)
    await Promise.all(['one', 'two', 'three'].map(words => $.command.run({ command: 'gripe', args: words, ...CMD })))
    const got = lines(w, `${DIR}/2026-12/tare-gripe-sess-w1.jsonl`)
    expect(got.map(r => r.text).sort()).toEqual(['one', 'three', 'two'])
    expect(new Set(got.map(r => r.id)).size).toBe(3)
  })

  test('the project is asked once per folder; no remote falls back to the repo folder', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-w2', '', 'C:/git/local-only')
    await $.session.start(START)
    await $.command.run({ command: 'gripe', args: 'a', ...CMD })
    await $.command.run({ command: 'gripe', args: 'b', ...CMD })
    expect(lines(w, `${DIR}/2026-12/tare-gripe-sess-w2.jsonl`).map(r => r.project)).toEqual(['local-only', 'local-only'])
    expect(w.runs.filter(a => a.includes('get-url'))).toHaveLength(1)
  })

  test('a write that fails is logged, loses the record and never reaches the caller', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-w3', undefined, undefined, true)
    await $.session.start(START)
    const said = await $.command.run({ command: 'gripe', args: 'x', ...CMD })
    expect(said).toEqual({ text: 'Noted.' })
    expect(w.logs.some(l => l.includes('not written'))).toBe(true)
  })

  test('a file already there is appended to, not replaced', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-w4')
    w.files.set(`${DIR}/2026-12/tare-gripe-sess-w4.jsonl`, '{"v":1,"id":"old"}\n')
    await $.session.start(START)
    await $.command.run({ command: 'gripe', args: 'new', ...CMD })
    const got = lines(w, `${DIR}/2026-12/tare-gripe-sess-w4.jsonl`)
    expect(got).toHaveLength(2)
    expect(got[0]?.id).toBe('old')
  })
})

const MSGS = [{ role: 'user', text: 'x', toolUses: [] }]

describe('compaction and permission signals', () => {
  test('a compaction writes compaction with detail.auto; a precompute or a veto writes nothing', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-c1')
    on('session.compact', (_, e) => (e.trigger === 'manual' ? ({ skip: 'no' } as never) : ({ messages: [{ role: 'user', text: 's', toolUses: [] }] } as never)))
    await $.session.start(START)
    await $.session.compact({ trigger: 'auto', messages: MSGS } as never)
    await $.session.compact({ trigger: 'precompute', messages: MSGS } as never)
    await $.session.compact({ trigger: 'manual', messages: MSGS } as never)
    const got = lines(w, `${DIR}/2026-12/tare-feedback-sess-c1.jsonl`)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ source: 'tare/feedback', signature: 'compaction', detail: { auto: true } })
  })

  test('a denied tool call writes permission:denied with the tool name', solo('feedback'), async ($, on) => {
    const w = world(on, 'sess-c2')
    on('classic.PermissionDenied', () => ({}))
    await $.session.start(START)
    await $.classic.PermissionDenied({ tool_name: 'Bash', tool_input: { command: 'rm -rf x' }, tool_use_id: 't1', reason: 'denied' } as never)
    const got = lines(w, `${DIR}/2026-12/tare-feedback-sess-c2.jsonl`)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ signature: 'permission:denied', detail: { tool: 'Bash' } })
    expect(JSON.stringify(got[0])).not.toContain('rm -rf')
  })
})
