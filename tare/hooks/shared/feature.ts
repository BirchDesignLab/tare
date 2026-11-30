// The contract between the entry module and a feature: what a feature's `register` is handed.
//
// ctx is data and closures that never take `$`: the engine's static scan follows `$` only into functions declared at
// the top of a file of the module, so the helpers that take `$` are plain imports a feature calls with its ctx:
//   import { status } from '../../shared/status'   status($, ctx, text)      (in place of $.ui.status)
//   import { log, guard } from '../../shared/guard' log($, ctx, text), await guard($, ctx, 'what', work)

import type { On, PluginOptions } from 'claude-code'

import type { CatalogEntry, Level } from '../levels'

export type Ctx = {
  /** Always `tare`: the plugin every `$.state` ref, store key and command belongs to. */
  readonly plugin: 'tare'
  /** The feature's folder name (`usage-meter`): what status, log and guard key on. */
  readonly feature: string
  /** The level in force. */
  readonly level: Level
  /** Whether another feature (by folder name) is on in this load (the way to ask whether another feature is there). */
  readonly isOn: (feature: string) => boolean
}

/** What a feature's hooks module exports as `register`. `options` are its own, by the names in its options.json. */
export type Feature = (on: On, options: PluginOptions, ctx: Ctx) => unknown

/** The context one feature gets in one load. */
export const makeCtx = (entry: Pick<CatalogEntry, 'name'>, level: Level, isOn: (feature: string) => boolean): Ctx => ({
  plugin: 'tare',
  feature: entry.name,
  level,
  isOn,
})
