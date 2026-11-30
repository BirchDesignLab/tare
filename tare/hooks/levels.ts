// Which features a level holds, and whether one is on once its override is applied. Pure: tested without the engine.
//
// The levels are cumulative: core, then flow (core and more), then fleet (flow and more). A feature names the level
// it joins at in its feature.json; `manual` joins at none (on only when its override says on: the test probe).
// Each feature has one override option, named by its id: `auto` follows the level, `on` and `off` win over it.

import type { PluginOptions } from 'claude-code'

export const LEVELS = ['core', 'flow', 'fleet'] as const
export type Level = (typeof LEVELS)[number]
/** What a feature.json may say: one of the levels, or `manual` for a feature no level turns on. */
export type FeatureLevel = Level | 'manual'
export type Override = 'auto' | 'on' | 'off'

/** One feature as scripts/build/manifest.mjs lists it in catalog.ts. */
export type CatalogEntry = {
  /** Its folder under hooks/features/ (`usage-meter`, `_probe`). */
  readonly name: string
  /** Its override option's name, and the prefix of its own options (`usageMeter`, `probe`). */
  readonly id: string
  readonly title: string
  readonly level: FeatureLevel
  /** One line on what it does, for /tare. */
  readonly blurb: string
  /** Its own options, by the names its code reads (unprefixed). */
  readonly options: readonly string[]
  /** Shared options it reads (hooks/shared/options.json), named the same in the plugin and in its code. */
  readonly shared: readonly string[]
  /** Skills it ships under tare/skills/, hidden while it is off. */
  readonly skills: readonly string[]
  /** Whether its hooks module (hooks/features/<name>/index.ts) exists yet. */
  readonly isPorted: boolean
}

export const DEFAULT_LEVEL: Level = 'core'

const RANK: Readonly<Record<FeatureLevel, number>> = { core: 0, flow: 1, fleet: 2, manual: 99 }

export const isLevel = (value: unknown): value is Level => typeof value === 'string' && (LEVELS as readonly string[]).includes(value)

/** The level the options pick; anything else (unset, a typo) is the default. */
export const levelOf = (options: PluginOptions): Level => (isLevel(options.level) ? options.level : DEFAULT_LEVEL)

/** A feature's override; anything but `on` or `off` is `auto`. */
export const overrideOf = (options: PluginOptions, id: string): Override => {
  const value = options[id]
  return value === 'on' || value === 'off' ? value : 'auto'
}

/** Whether a level holds a feature that joins at `joins`. `manual` is held by none. */
export const holds = (level: Level, joins: FeatureLevel): boolean => joins !== 'manual' && RANK[joins] <= RANK[level]

/** The features a level holds, in catalog order, overrides not applied. */
export const featuresAt = (level: Level, catalog: readonly Pick<CatalogEntry, 'name' | 'level'>[]): string[] =>
  catalog.filter(f => holds(level, f.level)).map(f => f.name)

export type Verdict = { isOn: boolean; why: 'level' | 'override' }

/** Whether a feature is on under these options, and whether the level or its override decided it. */
export const verdict = (feature: Pick<CatalogEntry, 'id' | 'level'>, options: PluginOptions): Verdict => {
  const override = overrideOf(options, feature.id)
  if (override !== 'auto') return { isOn: override === 'on', why: 'override' }
  return { isOn: holds(levelOf(options), feature.level), why: 'level' }
}

/** Whether a feature is on under these options: its override, else its level. */
export const enabled = (feature: Pick<CatalogEntry, 'id' | 'level'>, options: PluginOptions): boolean => verdict(feature, options).isOn

/** `usage-meter` to `usageMeter`; a leading `_` (an internal feature's folder) is dropped. */
export const idOf = (name: string): string =>
  name.replace(/^_+/, '').replace(/[-_]+([a-z0-9])/g, (_, c: string) => c.toUpperCase())

/**
 * A feature's own option `gitSeconds` as the plugin names it: `radarGitSeconds`. One rule, the generator's too: an
 * options.json field is bare and always gets the id in front (the generator refuses a field that already starts
 * with it, which would double it: handoff's `dir` is `handoffDir`, never `handoffHandoffDir`).
 */
export const prefixed = (id: string, field: string): string => `${id}${field.charAt(0).toUpperCase()}${field.slice(1)}`

/**
 * The feature's own options, by the names its code reads: the plugin's `radarGitSeconds` is `gitSeconds`. Shared
 * options it reads (`cacheTtl`) keep their name.
 */
export const ownOptions = (options: PluginOptions, feature: Pick<CatalogEntry, 'id' | 'options'> & { readonly shared?: readonly string[] }): PluginOptions => {
  const own: Record<string, PluginOptions[string]> = {}
  for (const field of feature.options) {
    const value = options[prefixed(feature.id, field)]
    if (value !== undefined) own[field] = value
  }
  for (const field of feature.shared ?? []) {
    const value = options[field]
    if (value !== undefined) own[field] = value
  }
  return own
}
