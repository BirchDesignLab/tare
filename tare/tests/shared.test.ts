import { describe, expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { demoHelp, demoIds, demoWords, parseDemo, parseDemoWords } from '../hooks/shared/demo'
import { guard, log } from '../hooks/shared/guard'
import { configDir, dataDir, storeDir } from '../hooks/shared/paths'
import { ALIASES, FALLBACK_NAME, LIST_PRICES, modelFamily } from '../hooks/shared/prices'
import { slash } from '../hooks/shared/slash'
import { readTzOffset, TZ_KEEP_MS } from '../hooks/shared/tz'
import { welcomedOf, welcomeOnce, welcomeText } from '../hooks/shared/welcome'

const env = (vars: Record<string, string>): Pick<EngineInterface, 'env'> =>
  ({ env: { get: async (name: string) => vars[name] } }) as unknown as Pick<EngineInterface, 'env'>

describe('slash', () => {
  test('forward slashes, no trailing slash', () => {
    expect(slash('C:\\Users\\me\\.claude\\')).toBe('C:/Users/me/.claude')
    expect(slash('/home/me/.claude//')).toBe('/home/me/.claude')
    expect(slash('/')).toBe('/')
    expect(slash('')).toBe('')
  })
})

describe('paths', () => {
  test('CLAUDE_CONFIG_DIR wins when set and not empty', async () => {
    expect(await configDir(env({ CLAUDE_CONFIG_DIR: 'D:\\cc\\', USERPROFILE: 'C:\\Users\\me' }))).toBe('D:/cc')
    expect(await configDir(env({ CLAUDE_CONFIG_DIR: '', USERPROFILE: 'C:\\Users\\me' }))).toBe('C:/Users/me/.claude')
  })

  test('USERPROFILE, then HOME, then the working folder', async () => {
    expect(await configDir(env({ HOME: '/home/me' }))).toBe('/home/me/.claude')
    expect(await configDir(env({}))).toBe('./.claude')
  })

  test('data and store folders sit under the config folder', async () => {
    const $ = env({ USERPROFILE: 'C:\\Users\\me' })
    expect(await dataDir($, 'usage-meter')).toBe('C:/Users/me/.claude/usage-meter')
    expect(await storeDir($)).toBe('C:/Users/me/.claude/plugins/store')
  })
})

describe('demo', () => {
  const IDS = ['notify', 'status'] as const

  test('demoWords finds demo as the first word only', () => {
    expect(demoWords('demo status')).toBe('status')
    expect(demoWords('  DEMO  ')).toBe('')
    expect(demoWords('demolish')).toBeNull()
    expect(demoWords('3 demo')).toBeNull()
  })

  test('parseDemo reads list, off, an id and an unknown word', () => {
    expect(parseDemo('demo', IDS)).toEqual({ kind: 'list' })
    expect(parseDemo('demo off', IDS)).toEqual({ kind: 'off' })
    expect(parseDemo('demo Status', IDS)).toEqual({ kind: 'id', id: 'status' })
    expect(parseDemo('demo nope', IDS)).toEqual({ kind: 'unknown', text: 'nope' })
    expect(parseDemo('list', IDS)).toBeNull()
    expect(parseDemoWords('', IDS)).toEqual({ kind: 'list' })
  })

  test('the help names the command and every id with off', () => {
    expect(demoIds('radar', IDS)).toBe('/radar demo notify | status | off')
    expect(demoHelp('radar', IDS, { kind: 'list' })).toBe('demo ids: /radar demo notify | status | off')
    expect(demoHelp('radar', IDS, { kind: 'unknown', text: 'x' })).toBe('"x" is not a demo id. /radar demo notify | status | off')
    expect(demoHelp('radar', IDS, { kind: 'off' })).toBeUndefined()
  })
})

describe('guard and log', () => {
  const ui = (): { $: Pick<EngineInterface, 'ui'>; lines: string[] } => {
    const lines: string[] = []
    const $ = { ui: { log: (text: string) => void lines.push(text) } } as unknown as Pick<EngineInterface, 'ui'>
    return { $, lines }
  }

  test('log prefixes the feature', () => {
    const { $, lines } = ui()
    log($, { feature: 'radar' }, 'tick')
    log($, 'tare', 'start')
    expect(lines).toEqual(['tare/radar: tick', 'tare/tare: start'])
  })

  test('guard swallows and logs a rejection, and never rejects', async () => {
    const { $, lines } = ui()
    let ran = false
    await guard($, { feature: 'radar' }, 'tick', async () => {
      ran = true
    })
    await guard($, { feature: 'radar' }, 'tick', async () => {
      throw new Error('boom')
    })
    expect(ran).toBe(true)
    expect(lines).toEqual(['tare/radar: tick: Error: boom'])
  })
})

describe('tz', () => {
  type Run = { exitCode: number; stdout: string }
  const fake = (store: Record<string, unknown>, runs: (argv: string[]) => Run) =>
    ({
      store: { get: async (k: string) => store[k], set: async (k: string, v: unknown) => void (store[k] = v) },
      process: { run: async (argv: string[]) => runs(argv) },
    }) as unknown as Pick<EngineInterface, 'store' | 'process'>

  test('the module zone wins when it has one', async () => {
    expect(await readTzOffset(fake({}, () => ({ exitCode: 1, stdout: '' })), 0, 300)).toBe(300)
  })

  test('a zone-less module asks node once and keeps it as tz', async () => {
    const store: Record<string, unknown> = {}
    const asked: string[] = []
    const $ = fake(store, argv => {
      asked.push(argv[0] ?? '')
      return { exitCode: 0, stdout: '-60' }
    })
    expect(await readTzOffset($, 1000, 0)).toBe(-60)
    expect(store.tz).toEqual({ offset: -60, at: 1000 })
    expect(await readTzOffset($, 1000 + TZ_KEEP_MS - 1, 0)).toBe(-60)
    expect(asked).toEqual(['node'])
  })

  test('PowerShell answers when node is missing; its sign is flipped', async () => {
    const $ = fake({}, argv => (argv[0] === 'node' ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: '60' }))
    expect(await readTzOffset($, 0, 0)).toBe(-60)
  })

  test('nothing answers: 0', async () => {
    expect(await readTzOffset(fake({}, () => ({ exitCode: 1, stdout: '' })), 0, 0)).toBe(0)
  })
})

describe('welcome', () => {
  test('a stored list is kept; a mod-era true counts as nothing welcomed', () => {
    expect(welcomedOf(['radar', 3, 'handoff'])).toEqual(['radar', 'handoff'])
    expect(welcomedOf(true)).toEqual([])
    expect(welcomedOf(undefined)).toEqual([])
  })

  test('welcomeOnce toasts once per feature and records what it named', async () => {
    const store: Record<string, unknown> = { welcomed: true }
    const toasts: string[] = []
    const $ = {
      store: { get: async (k: string) => store[k], set: async (k: string, v: unknown) => void (store[k] = v) },
      ui: { toast: (text: string) => void toasts.push(text) },
    } as unknown as Pick<EngineInterface, 'store' | 'ui'>
    expect(await welcomeOnce($, 'core', ['usage-meter', 'lean-gate'])).toBe('on at core: usage-meter, lean-gate. /tare says what each does.')
    expect(await welcomeOnce($, 'core', ['usage-meter', 'lean-gate'])).toBeUndefined()
    expect(await welcomeOnce($, 'flow', ['usage-meter', 'lean-gate', 'radar'])).toBe('now on: radar. /tare says what each does.')
    expect(toasts).toHaveLength(2)
    expect(store.welcomed).toEqual(['usage-meter', 'lean-gate', 'radar'])
  })

  test('the first toast names the level; a later one only the new features', () => {
    expect(welcomeText('core', ['usage-meter', 'lean-gate'], true)).toBe('on at core: usage-meter, lean-gate. /tare says what each does.')
    expect(welcomeText('flow', ['radar'], false)).toBe('now on: radar. /tare says what each does.')
    expect(welcomeText('flow', [], false)).toBeUndefined()
  })
})

describe('prices', () => {
  test('the generated block is here and prices the families', () => {
    expect(LIST_PRICES.length).toBeGreaterThan(0)
    expect(modelFamily('claude-opus-5-5')).toBe('opus')
    expect(modelFamily('gpt')).toBeUndefined()
    expect(ALIASES.haiku).toBeDefined()
    expect(FALLBACK_NAME).not.toBe('')
  })
})
