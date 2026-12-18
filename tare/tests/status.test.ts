import { describe, expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { compose, MAX_CHARS, resetStatus, SEPARATOR, status, STATUS_RANK, statusLine, statusOrder, statusSegments } from '../hooks/shared/status'
import { CATALOG } from '../hooks/catalog'

const ORDER = ['usage-meter', 'lean-gate', 'tiering-guard', 'radar', 'inbox-batcher']
const segs = (entries: [string, string][]): Map<string, string> => new Map(entries)

/** A `$` with only ui.status, recording what was set. */
const fakeUi = (): { $: Pick<EngineInterface, 'ui'>; set: (string | undefined)[] } => {
  const set: (string | undefined)[] = []
  const $ = { ui: { status: (text: string | undefined) => void set.push(text) } } as unknown as Pick<EngineInterface, 'ui'>
  return { $, set }
}

describe('compose', () => {
  test('joins in catalog order, whatever order the segments were set in', () => {
    const line = compose(segs([['radar', 'feat/x · 3 dirty'], ['usage-meter', '$1.20 · 41k']]), ORDER)
    expect(line).toBe(`$1.20 · 41k${SEPARATOR}feat/x · 3 dirty`)
  })

  test('skips blank segments and is undefined when none has text', () => {
    expect(compose(segs([['radar', '  '], ['usage-meter', '']]), ORDER)).toBeUndefined()
    expect(compose(segs([]), ORDER)).toBeUndefined()
    expect(compose(segs([['radar', ' x ']]), ORDER)).toBe('x')
  })

  test('a segment of a feature outside the order goes last', () => {
    expect(compose(segs([['zz', 'stray'], ['radar', 'r']]), ORDER)).toBe(`r${SEPARATOR}stray`)
  })

  test('within the limit the line is whole', () => {
    const a = 'a'.repeat(98)
    const b = 'b'.repeat(99)
    expect(compose(segs([['usage-meter', a], ['radar', b]]), ORDER)).toBe(`${a}${SEPARATOR}${b}`)
  })

  test('the limit is the VS Code panel\'s 200, so the composer makes the cut and its +n is kept', () => {
    expect(MAX_CHARS).toBe(200)
    const line = compose(segs([['usage-meter', 'a'.repeat(120)], ['lean-gate', 'c'.repeat(70)], ['radar', 'b'.repeat(60)]]), ORDER)
    expect(line).toBe(`${'a'.repeat(120)}${SEPARATOR}${'c'.repeat(70)} +1`)
  })

  test('past the limit the segment that does not fit is cut and the rest counted', () => {
    const line = compose(segs([['usage-meter', 'a'.repeat(20)], ['lean-gate', 'b'.repeat(30)], ['radar', 'c'.repeat(30)]]), ORDER, 50)
    expect(line).toBe(`${'a'.repeat(20)}${SEPARATOR}${'b'.repeat(23)}… +1`)
    expect(line?.length).toBe(50)
  })

  test('a segment that would show too little is dropped and counted', () => {
    const line = compose(segs([['usage-meter', 'a'.repeat(40)], ['lean-gate', 'b'.repeat(30)], ['radar', 'c'.repeat(30)]]), ORDER, 50)
    expect(line).toBe(`${'a'.repeat(40)} +2`)
  })

  test('the last segment cut needs no count', () => {
    const line = compose(segs([['usage-meter', 'a'.repeat(20)], ['radar', 'c'.repeat(40)]]), ORDER, 40)
    expect(line).toBe(`${'a'.repeat(20)}${SEPARATOR}${'c'.repeat(16)}…`)
    expect(line?.length).toBe(40)
  })

  test('one segment longer than the limit is cut', () => {
    const line = compose(segs([['radar', 'x'.repeat(100)]]), ORDER, 30)
    expect(line).toBe(`${'x'.repeat(29)}…`)
  })
})

describe('status', () => {
  test('each feature sets its own segment; the plugin entry is the composed line', () => {
    resetStatus(ORDER)
    const { $, set } = fakeUi()
    status($, { feature: 'radar' }, 'feat/x')
    status($, { feature: 'usage-meter' }, '$0.40')
    expect(set).toEqual(['feat/x', `$0.40${SEPARATOR}feat/x`])
    expect(statusLine()).toBe(`$0.40${SEPARATOR}feat/x`)
  })

  test('segments update independently, and undefined clears one', () => {
    resetStatus(ORDER)
    const { $, set } = fakeUi()
    status($, { feature: 'usage-meter' }, '$0.40')
    status($, { feature: 'radar' }, 'feat/x')
    status($, { feature: 'usage-meter' }, '$0.55')
    status($, { feature: 'radar' }, undefined)
    expect(set.at(-2)).toBe(`$0.55${SEPARATOR}feat/x`)
    expect(set.at(-1)).toBe('$0.55')
    expect([...statusSegments().keys()]).toEqual(['usage-meter'])
  })

  test('an unchanged line is not set again; clearing the last segment clears the entry', () => {
    resetStatus(ORDER)
    const { $, set } = fakeUi()
    status($, { feature: 'radar' }, 'feat/x')
    status($, { feature: 'radar' }, 'feat/x')
    status($, { feature: 'radar' }, undefined)
    expect(set).toEqual(['feat/x', undefined])
  })

  test('a reload starts the composer empty', () => {
    resetStatus(ORDER)
    const { $ } = fakeUi()
    status($, { feature: 'radar' }, 'feat/x')
    resetStatus(ORDER)
    expect(statusLine()).toBeUndefined()
    expect(statusSegments().size).toBe(0)
  })
})

describe('the fixed order', () => {
  test('limits, then the repo state, the branch, the meter, the inbox, tiering, lean-gate; the rest after in catalog order', () => {
    const order = statusOrder(CATALOG.map(f => f.name))
    expect(order.slice(0, 7)).toEqual(['usage-meter/limits', 'radar/state', 'radar', 'usage-meter', 'inbox-batcher', 'tiering-guard', 'lean-gate'])
    expect([...order.filter(name => !name.includes('/'))].sort()).toEqual(CATALOG.map(f => f.name).sort())
    expect(order.slice(7)).toEqual(CATALOG.map(f => f.name).filter(name => !STATUS_RANK.includes(name)))
  })

  test('a slot of a feature that is not on is left out', () => {
    expect(statusOrder(['lean-gate', 'radar'])).toEqual(['radar/state', 'radar', 'lean-gate'])
  })

  test('a feature sets a slot of its own: the limits lead, the repo state and the branch follow, the cost after', () => {
    resetStatus(statusOrder(['usage-meter', 'radar', 'lean-gate']))
    const { $ } = fakeUi()
    status($, { feature: 'lean-gate' }, '13 off · 4.4k kept')
    status($, { feature: 'radar' }, 'master')
    status($, { feature: 'usage-meter' }, '$0.08/call · session $62.2')
    status($, { feature: 'radar' }, '1 dirty · CI passed', 'state')
    status($, { feature: 'usage-meter' }, '5h 41% · 7d 19%', 'limits')
    expect(statusLine()).toBe('5h 41% · 7d 19% · 1 dirty · CI passed · master · $0.08/call · session $62.2 · 13 off · 4.4k kept')
    status($, { feature: 'radar' }, undefined, 'state')
    expect(statusLine()).not.toContain('CI passed')
  })

  test('a long entry keeps the limits, the repo state and the meter whole and loses lean-gate first', () => {
    const order = statusOrder(CATALOG.map(f => f.name))
    const meter = '$4.10 · month $310 · cache 41m'
    const line = compose(
      segs([
        ['lean-gate', '5 off · 8.2k kept'],
        ['tiering-guard', 'haiku×3 · sonnet×2 · opus×1'],
        ['radar/state', '3 dirty · PR #12 checks running 4/9'],
        ['radar', 'feat/tare'],
        ['usage-meter/limits', '5h 62% · 7d 20%'],
        ['usage-meter', meter],
        ['inbox-batcher', 'inbox 2 held · digest 7m'],
      ]),
      order,
      140,
    )
    expect(line).toStartWith(`5h 62% · 7d 20%${SEPARATOR}3 dirty · PR #12 checks running 4/9${SEPARATOR}feat/tare${SEPARATOR}${meter}`)
    expect(line).not.toContain('kept')
    expect(line?.length).toBeLessThanOrEqual(140)
    expect(line).toMatch(/ \+\d$/)
  })
})
