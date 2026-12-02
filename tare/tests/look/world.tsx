// The world beneath tare for look's tests: the engine's theme, store and config nouns, faked and recorded, and the
// two $.state values the feature reads that another feature or another plugin owns: usage-meter's `ledger`, and
// `lookOwner` (who set the standing theme). A test cannot make `$.theme.set` from another plugin, so it seeds the owner.

import type { On, ThemeSetArgs } from 'claude-code'

import type { Ledger } from '../../hooks/features/usage-meter/state'

export const MINUTE = 60_000
export const NOW = Date.UTC(2026, 11, 2, 12, 0)
export const START = { cwd: 'C:/repo', surface: 'desktop', isInteractive: true } as const
export const TERMINAL = { cwd: 'C:/repo', surface: 'terminal', isInteractive: true } as const
export const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
export const tare = (args: string) => ({ command: 'tare', args, ...CMD }) as const

const SCROLL = { offset: 0, bodyRows: 30 } as const
export const PANE = {
  plugin: 'tare',
  component: 'Pane',
  requestId: 'look',
  props: { title: 'Look', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: SCROLL, view: {} },
} as const
export const BAND = {
  plugin: 'tare',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const
export const backdrop = (scene = 'balance', plugin = 'tare') =>
  ({ plugin: 'tare', component: 'Backdrop', requestId: 'backdrop', props: { scene, plugin, glass: false } }) as const

export type World = {
  sets: ThemeSetArgs[]
  clears: number
  configs: { key: string; value: unknown }[]
  store: Map<string, unknown>
  toasts: string[]
  opened: string[]
  /** `$.config.set` answers `{ deny }` while this is set (a managed setting). */
  deny: string | undefined
  /** `$.theme.set` answers `isDrawn: false` while this is false (the terminal). */
  isDrawn: boolean
  /** Who owns the standing theme, as the `lookOwner` state holds it. */
  owner: string | null
  /** The meter's ledger, as the `ledger` state holds it. */
  ledger: Ledger | null
}

/** What the engine does beneath tare. */
export const world = (on: On, entries: Record<string, unknown> = {}): World => {
  const w: World = { sets: [], clears: 0, configs: [], store: new Map(Object.entries(entries)), toasts: [], opened: [], deny: undefined, isDrawn: true, owner: null, ledger: null }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', (_, e) => {
    w.opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: w.store.get(e.key) }))
  on('store.set', (_, e) => {
    w.store.set(e.key, e.value)
    return { value: undefined }
  })
  on('theme.set', (_, e) => {
    w.sets.push(e)
    return { value: w.isDrawn ? { isDrawn: true, requestId: 'r' } : { isDrawn: false, reason: 'the terminal draws no look' } }
  })
  on('theme.clear', () => {
    w.clears += 1
    return { value: { isDrawn: false, reason: 'cleared' } }
  })
  on('config.set', (_, e) => {
    w.configs.push({ key: e.key, value: e.value })
    return w.deny === undefined ? { value: e.value } : { deny: w.deny }
  })
  on('state.get', { plugin: 'tare', key: 'lookOwner' }, () => ({ value: { value: w.owner ?? undefined, version: 1 } }))
  on('state.set', { plugin: 'tare', key: 'lookOwner' }, (_, e) => {
    w.owner = (e.value as string | null) ?? null
    return { value: { isSet: true, version: 2 } }
  })
  on('state.get', { plugin: 'tare', key: 'ledger' }, () => ({ value: { value: w.ledger ?? undefined, version: 1 } }))
  return w
}

/** A usage-meter ledger as far as look reads it: context, the last call, the cache TTL. */
export const ledger = (o: { ctx: number; cacheAt?: number; ttl?: '5m' | '1h' }): Ledger =>
  ({
    engine: { ctxTokens: o.ctx, rateLimits: [], rateLimitKinds: [] },
    last: { mainCosts: [], ...(o.cacheAt === undefined ? {} : { mainAt: o.cacheAt }) },
    ...(o.ttl === undefined ? {} : { keeper: { cacheAt: o.cacheAt, ttl: o.ttl, pings: 0, pingCost: 0, saves: 0, saved: 0, gapPings: 0, dayPings: 0, work: { agents: 0, shells: 0 } } }),
  }) as unknown as Ledger
