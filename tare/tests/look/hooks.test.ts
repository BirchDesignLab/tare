// What a test cannot raise through the engine: a `theme.set` from another plugin (its `next.origin`), and a build that
// refuses a sound or a style. Both run the feature's own code against a hand-made `$`.

import { describe, expect, test } from 'claude-code/testing'
import type { EngineInterface, On, ThemeSetArgs } from 'claude-code'

import { setWithFallback } from '../../hooks/features/look/actions'
import { register } from '../../hooks/features/look/index'

type Hook = ($: EngineInterface, e: unknown, next: unknown) => Promise<unknown>

/** A `$` with an in-memory `$.state` (what `read` and `update` call) and the little else the hooks touch. */
const fake = () => {
  const mem = new Map<string, { value: unknown; version: number }>()
  const key = (a: { plugin: string; key: string }) => `${a.plugin}/${a.key}`
  const logs: string[] = []
  const $ = {
    state: {
      get: async (ref: { plugin: string; key: string }) => mem.get(key(ref)) ?? { value: undefined, version: 0 },
      set: async (ref: { plugin: string; key: string }, value: unknown, options?: { ifVersion?: number }) => {
        const held = mem.get(key(ref))?.version ?? 0
        if (options?.ifVersion !== undefined && options.ifVersion !== held) return { isSet: false, version: held }
        mem.set(key(ref), { value, version: held + 1 })

        return { isSet: true, version: held + 1 }
      },
    },
    ui: { log: (text: string) => void logs.push(text) },
    clock: { now: async () => 1 },
  } as unknown as EngineInterface

  return { $, logs, owner: () => mem.get('tare/lookOwner')?.value }
}

const hooks = () => {
  const found = new Map<string, Hook>()
  const on = ((name: string, ...rest: unknown[]) => void found.set(name, rest[rest.length - 1] as Hook)) as unknown as On
  register(on, { theme: 'balance' }, { plugin: 'tare', feature: 'look', level: 'core', isOn: () => false })

  return found
}

const next = (plugin: string, result: unknown = { isDrawn: true, requestId: 'r' }) =>
  Object.assign(async () => result, { origin: { plugin, tier: 'user' } })

describe('who owns the standing theme', () => {
  test("the theme.set hook records next.origin: another plugin's set, then ours", async () => {
    const { $, owner } = fake()
    const set = hooks().get('theme.set')
    expect(set).toBeDefined()
    await set?.($, {}, next('neon'))
    expect(owner()).toBe('neon')
    await set?.($, {}, next('tare'))
    expect(owner()).toBe('tare')
  })

  test('a set the engine refuses (it throws) changes nobody', async () => {
    const { $, owner } = fake()
    const set = hooks().get('theme.set')
    await set?.($, {}, next('neon'))
    const refused = Object.assign(async () => Promise.reject(new Error('out of range')), { origin: { plugin: 'tare', tier: 'user' } })
    await expect(set?.($, {}, refused)).rejects.toThrow('out of range')
    expect(owner()).toBe('neon')
  })

  test('a clear, whoever made it, leaves no owner', async () => {
    const { $, owner } = fake()
    const found = hooks()
    await found.get('theme.set')?.($, {}, next('neon'))
    await found.get('theme.clear')?.($, {}, next('neon', { isDrawn: false, reason: 'cleared' }))
    expect(owner()).toBeNull()
  })
})

describe('a build that refuses part of a look', () => {
  const args: ThemeSetArgs = { backdrop: { color: 'surface-0' }, sound: { ambience: { layers: [{ wave: 'pink', drone: true, gain: 0.1 }] } }, style: { Text: { fontSize: 16 } } }

  const themeOf = (refuse: (a: ThemeSetArgs) => boolean) => {
    const tried: ThemeSetArgs[] = []
    const { $, logs } = fake()
    const engine = {
      ...$,
      theme: {
        set: async (a: ThemeSetArgs) => {
          tried.push(a)
          if (refuse(a)) throw new Error('refused')

          return { isDrawn: true as const, requestId: 'r' }
        },
      },
    } as unknown as EngineInterface

    return { engine, tried, logs }
  }

  test('a style it will not take: set again without the style, the sound kept', async () => {
    const { engine, tried, logs } = themeOf(a => a.style !== undefined)
    expect((await setWithFallback(engine, args))?.isDrawn).toBe(true)
    expect(tried.map(a => [a.sound !== undefined, a.style !== undefined])).toEqual([
      [true, true],
      [true, false],
    ])
    expect(logs.join('\n')).toContain('theme.set refused (whole)')
  })

  test('a sound it will not take: without the style first (still refused), then without the sound, the style kept', async () => {
    const { engine, tried } = themeOf(a => a.sound !== undefined)
    expect((await setWithFallback(engine, args))?.isDrawn).toBe(true)
    expect(tried.map(a => [a.sound !== undefined, a.style !== undefined])).toEqual([
      [true, true],
      [true, false],
      [false, true],
    ])
  })

  test('both refused: then neither, and each refusal is logged by the part left out', async () => {
    const { engine, tried, logs } = themeOf(a => a.sound !== undefined || a.style !== undefined)
    expect((await setWithFallback(engine, args))?.isDrawn).toBe(true)
    expect(tried.map(a => [a.sound !== undefined, a.style !== undefined])).toEqual([
      [true, true],
      [true, false],
      [false, true],
      [false, false],
    ])
    const text = logs.join('\n')
    for (const name of ['whole', 'without the style', 'without the sound']) expect(text).toContain(`theme.set refused (${name})`)
  })

  test('a plain look is tried once; when even that is refused, nothing is set and nothing throws', async () => {
    const { engine, tried, logs } = themeOf(() => true)
    expect(await setWithFallback(engine, { backdrop: { color: 'surface-0' } })).toBeNull()
    expect(tried).toHaveLength(1)
    expect(logs.join('\n')).toContain('theme.set refused')
  })
})
