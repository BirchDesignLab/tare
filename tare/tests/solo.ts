// Shared by tare's tests: mount the plugin with one feature on and every other off, and the world beneath it.

import { mock } from 'claude-code/testing'
import type { TestOptions } from 'claude-code/testing'
import type { On, PluginOptions } from 'claude-code'

import { CATALOG } from '../hooks/catalog'
import { prefixed } from '../hooks/levels'

type Value = PluginOptions[string]

/**
 * Test options that load tare with `feature` (its folder name) on and every other feature off, whatever the level.
 * `opts` are the feature's own options by the names its code reads (`gitSeconds`, not `radarGitSeconds`).
 *
 *   test('radar reads git', solo('radar', { gitSeconds: 10 }), async ($, on) => { ... })
 */
export const solo = (feature: string, opts: Readonly<Record<string, Value>> = {}, extra: Omit<TestOptions, 'options'> = {}): TestOptions => {
  const entry = CATALOG.find(f => f.name === feature)
  if (entry === undefined) throw new Error(`solo: no feature ${feature} in the catalog`)
  const options: Record<string, Value> = { level: 'core' }
  for (const f of CATALOG) options[f.id] = f.name === feature ? 'on' : 'off'
  for (const [field, value] of Object.entries(opts)) {
    if (!entry.options.includes(field)) throw new Error(`solo: ${feature} has no option ${field}`)
    options[prefixed(entry.id, field)] = value
  }
  return { ...extra, options }
}

/** `opts` (from solo) with more features on beside the solo one: also(solo('usage-meter'), 'handoff'). */
export const also = (opts: TestOptions, ...features: string[]): TestOptions => {
  const options: Record<string, Value> = { ...(opts.options as Record<string, Value>) }
  for (const name of features) {
    const entry = CATALOG.find(f => f.name === name)
    if (entry === undefined) throw new Error(`also: no feature ${name}`)
    options[entry.id] = 'on'
  }
  return { ...opts, options }
}

/** Plugin options as stored, for a level and overrides by folder name: options({ level: 'flow' }, { radar: 'off' }). */
export const levelOptions = (level: string, overrides: Readonly<Record<string, 'auto' | 'on' | 'off'>> = {}): TestOptions => {
  const options: Record<string, Value> = { level }
  for (const [name, value] of Object.entries(overrides)) {
    const entry = CATALOG.find(f => f.name === name)
    if (entry === undefined) throw new Error(`levelOptions: no feature ${name}`)
    options[entry.id] = value
  }
  return { options }
}

export const START = { cwd: 'C:/repo', surface: 'terminal', isInteractive: true } as const
export const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const

export type World = { commands: string[]; status: (string | undefined)[]; toasts: string[]; logs: string[] }

/** What tare touches beneath it at session start: commands, the status entry, toasts, the debug log, the store. */
export const world = (on: On, store: Readonly<Record<string, unknown>> = {}): World => {
  const w: World = { commands: [], status: [], toasts: [], logs: [] }
  mock.store(on, store)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => {
    w.commands.push(e.name)
    return { value: { command: e.name } }
  })
  on('ui.status', (_, e) => {
    w.status.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    w.logs.push(e.text)
    return { value: undefined }
  })
  return w
}
