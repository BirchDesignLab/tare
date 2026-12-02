// The /tare command: what is on at which level, changing the level, the surface check pane and the doctor.

import type { EngineInterface, PluginOptions } from 'claude-code'

import { OPTION_DEFAULTS, VERSION } from './catalog'
import { isLevel, LEVELS, levelOf, verdict } from './levels'
import type { CatalogEntry, Level } from './levels'

export { VERSION }
/** The /config row of the level option: `<plugin>.<field>`. */
export const LEVEL_KEY = 'tare.level'

const reasonOf = (f: CatalogEntry, options: PluginOptions): string => {
  const v = verdict(f, options)
  if (v.why === 'override') return `override ${v.isOn ? 'on' : 'off'}`
  return f.level === 'manual' ? 'only when set on' : `from ${f.level}`
}

/** One row per feature: on or off, why, and what it does. */
export const overviewText = (catalog: readonly CatalogEntry[], options: PluginOptions, failed: ReadonlyMap<string, string> = new Map()): string => {
  const level = levelOf(options)
  const rows = catalog
    .filter(f => f.level !== 'manual' || verdict(f, options).isOn)
    .map(f => {
      const isOn = verdict(f, options).isOn
      const state = failed.has(f.name) ? 'failed' : isOn ? 'on' : 'off'
      const blurb = f.blurb === '' ? '' : `: ${f.blurb}`
      return `  ${state.padEnd(3)} ${f.name} (${reasonOf(f, options)})${blurb}${failed.has(f.name) ? ` [${failed.get(f.name) ?? ''}]` : ''}`
    })
  return [
    `tare ${VERSION} at level ${level} (${LEVELS.join(' < ')}). /tare level <${LEVELS.join('|')}> changes it; each feature's own option (auto, on, off) overrides it.`,
    ...rows,
    optionsText(options),
  ].join('\n')
}

/**
 * The options this load of the plugin got that differ from their defaults, by name: whether a setting applies here is
 * read off this line (options in a repository's settings are ignored, and a session open before an edit keeps what it
 * loaded). The engine hands over every option, defaults filled in, so only the ones that differ are news. A string
 * shows bare, anything else as JSON, a long value cut at 60 characters.
 */
export const optionsText = (options: PluginOptions, defaults: Readonly<Record<string, unknown>> = OPTION_DEFAULTS): string => {
  const shown = Object.entries(options)
    .filter(([name, value]) => value !== undefined && JSON.stringify(value) !== JSON.stringify(defaults[name]))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      return `${name}=${text.length > 60 ? `${text.slice(0, 59)}…` : text}`
    })
  return `options this session loaded, where not the default: ${shown.length === 0 ? 'none' : shown.join(', ')}`
}

/** What to do by hand when the level cannot be set from here. */
export const levelByHand = (level: Level, why: string): string =>
  `level not changed (${why}). Run /config ${LEVEL_KEY}=${level}, or pick Level under tare in /config; tare reloads with the new level.`

export type CheckSub = 'open' | 'results' | 'clear'

export type LevelAsk =
  | { kind: 'show' }
  | { kind: 'set'; level: Level }
  | { kind: 'bad'; text: string }
  | { kind: 'help' }
  | { kind: 'check'; sub: CheckSub }
  | { kind: 'doctor' }
  | { kind: 'theme'; args: string }

/** `/tare`, `/tare level [<level>]`, `/tare check [results|clear]`, `/tare doctor`, `/tare theme [<look>]`, or something else. */
export const parseArgs = (args: string): LevelAsk => {
  const words = args.trim().toLowerCase().split(/\s+/).filter(w => w !== '')
  if (words.length === 0) return { kind: 'show' }
  if (words[0] === 'doctor' && words.length === 1) return { kind: 'doctor' }
  // The look feature owns what follows `theme` (features/look); the entry module only routes it.
  if (words[0] === 'theme') return { kind: 'theme', args: words.slice(1).join(' ') }
  if (words[0] === 'check') {
    if (words.length === 1) return { kind: 'check', sub: 'open' }
    if (words.length === 2 && (words[1] === 'results' || words[1] === 'clear')) return { kind: 'check', sub: words[1] }
    return { kind: 'help' }
  }
  if (words[0] !== 'level') return { kind: 'help' }
  if (words.length === 1) return { kind: 'show' }
  const level = words[1]
  return isLevel(level) && words.length === 2 ? { kind: 'set', level } : { kind: 'bad', text: words.slice(1).join(' ') }
}

/**
 * `/tare level <level>`: sets the plugin's own option through the config API, as the person would in /config; the
 * change reloads the plugin and `register` runs again at the new level. Where the engine refuses (no such row, a
 * hook's deny, a managed setting), it says what to run instead.
 */
export async function setLevel($: Pick<EngineInterface, 'config'>, options: PluginOptions, level: Level): Promise<string> {
  if (levelOf(options) === level) return `already at level ${level}.`
  try {
    const result = await $.config.set({ key: LEVEL_KEY, value: level })
    if (result.deny !== undefined) return levelByHand(level, result.deny)
    return `level set to ${level}; tare reloads with it.`
  } catch (err) {
    return levelByHand(level, String(err instanceof Error ? err.message : err))
  }
}

export const HELP = `/tare shows what is on; /tare level <${LEVELS.join('|')}> sets the level; /tare check opens the surface check (results, clear); /tare doctor checks the setup.`
