// Pure rules: which model a subagent dispatch gets, what is refused, and the status text.
import { modelFamily } from '../../shared/prices'
import { OLD_PREFIX, PLUGIN_PREFIX, TIERED_TYPES } from './agents'
import type { Mix } from './state'
import { parseRoutes } from './route'
import type { Kind, Route } from './route'

export type NoModel = 'default' | 'refuse' | 'allow'
export type HighEffort = 'ask' | 'allow' | 'refuse'
export type Config = {
  noModel: NoModel
  table: Record<string, string>
  blockFable: boolean
  highEffort: HighEffort
  /** Under `ask`, xhigh and max ask only when this many agents or more launch together; 1 asks every time. */
  fanOutAsk: number
  /** Classify a dispatch with no model and route it by kind; off, the type table alone decides. */
  router: boolean
  routes: Record<Kind, Route>
  /** Hold siblings spawned together until the first has written the shared prefix. */
  stagger: boolean
}

/** Built-in types run on the main model unless given one; `*` is every type the table does not name. */
export const DEFAULT_TABLE: Record<string, string> = {
  Explore: 'haiku',
  'claude-code-guide': 'haiku',
  'statusline-setup': 'haiku',
  Plan: 'sonnet',
  'general-purpose': 'sonnet',
  '*': 'sonnet',
}

/** The standalone plugin's prefix: its tiered types (`tiering-guard:<tier>`) still count as ours. */
export const OWN_PREFIX = OLD_PREFIX
/** The type that means the session's own model, on purpose: its definition says `model: inherit`. */
export const SESSION = `${PLUGIN_PREFIX}session`
/** The same type under the standalone plugin's name. */
export const OLD_SESSION = `${OLD_PREFIX}session`

/** Our own tiered types set their model in their definition: `tare:<tier>`, or any `tiering-guard:<tier>`. */
export const isOwnType = (type: string): boolean => TIERED_TYPES.has(type) || type.startsWith(OWN_PREFIX)
export const KEEP = 'keep'

export const EMPTY_MIX: Mix = { models: {}, defaulted: 0, routed: 0, refused: 0 }

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** The user's table merged over the built-in one; a bad JSON value keeps the built-in table and says why. */
export const parseTable = (json: string): { table: Record<string, string>; error?: string } => {
  if (json.trim() === '') return { table: DEFAULT_TABLE }
  try {
    const parsed: unknown = JSON.parse(json)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    const own: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string' && v !== '') own[k] = v
    return { table: { ...DEFAULT_TABLE, ...own } }
  } catch (err) {
    return { table: DEFAULT_TABLE, error: `typeModels is not a JSON object of strings (${(err as Error).message}); using the built-in table` }
  }
}

export const configOf = (options: Record<string, unknown>): { cfg: Config; error?: string } => {
  const noModel = str(options.noModel)
  const highEffort = str(options.highEffort)
  const { table, error: tableError } = parseTable(str(options.typeModels))
  const { routes, error: routeError } = parseRoutes(str(options.routeModels))
  const error = [tableError, routeError].filter(x => x !== undefined).join('; ') || undefined
  return {
    cfg: {
      noModel: noModel === 'refuse' || noModel === 'allow' ? noModel : 'default',
      table,
      blockFable: options.blockFable === true,
      highEffort: highEffort === 'allow' || highEffort === 'refuse' ? highEffort : 'ask',
      fanOutAsk: typeof options.fanOutAsk === 'number' && options.fanOutAsk >= 0 ? Math.floor(options.fanOutAsk) : 10,
      router: options.router !== false,
      routes,
      stagger: options.stagger !== false,
    },
    ...(error === undefined ? {} : { error }),
  }
}

/** Fable or Mythos (one family, as usage-meter prices it): `claude-mythos-5-2` is blocked as `fable` is. */
export const isFable = (model: string | undefined): boolean => model !== undefined && modelFamily(model) === 'fable'

/** haiku, sonnet, opus or fable for a known family (Mythos counts as Fable), else the model as given. */
export const family = (model: string): string => modelFamily(model) ?? model

export type SpawnFacts = {
  subagentType: string
  model?: string
  parentModel: string
  fork: boolean
  isResume: boolean
}

export type Decision = { kind: 'pass' } | { kind: 'default'; model: string } | { kind: 'deny'; reason: string }

const FABLE = 'Fable is blocked for subagents here (blockFable)'
const HOW = 'Pass model (haiku, sonnet or opus) or use a tare:<tier> agent type.'

export const decideSpawn = (cfg: Config, f: SpawnFacts): Decision => {
  // A resumed agent keeps the model it ran on; a fork always inherits.
  if (f.isResume) return { kind: 'pass' }
  if (f.fork)
    return cfg.blockFable && isFable(f.parentModel) ? { kind: 'deny', reason: `${FABLE}: a fork inherits ${f.parentModel}.` } : { kind: 'pass' }
  // The session's own model, asked for by name: it stands, unless that model is Fable where Fable is blocked.
  if (f.subagentType === SESSION || f.subagentType === OLD_SESSION) {
    const runsOn = f.model !== undefined && f.model !== 'inherit' ? f.model : f.parentModel
    return cfg.blockFable && isFable(runsOn) ? { kind: 'deny', reason: `${FABLE}: the session type runs on ${runsOn}. ${HOW}` } : { kind: 'pass' }
  }
  if (f.model !== undefined && f.model !== 'inherit')
    return cfg.blockFable && isFable(f.model) ? { kind: 'deny', reason: `${FABLE}. ${HOW}` } : { kind: 'pass' }
  if (f.model === 'inherit')
    return cfg.blockFable && isFable(f.parentModel)
      ? { kind: 'deny', reason: `${FABLE}: inherit is ${f.parentModel}. ${HOW}` }
      : { kind: 'pass' }

  // No model given.
  if (isOwnType(f.subagentType)) return { kind: 'pass' }
  const entry = cfg.table[f.subagentType] ?? cfg.table['*']
  if (entry === KEEP) return { kind: 'pass' }
  if (cfg.noModel === 'refuse') return { kind: 'deny', reason: `no model given for ${f.subagentType}. ${HOW}` }
  if (cfg.noModel === 'allow' || entry === undefined)
    return cfg.blockFable && isFable(f.parentModel)
      ? { kind: 'deny', reason: `${FABLE}: with no model, ${f.subagentType} would run on ${f.parentModel}. ${HOW}` }
      : { kind: 'pass' }
  if (cfg.blockFable && isFable(entry))
    return { kind: 'deny', reason: `${FABLE}: typeModels gives ${f.subagentType} ${entry}. ${HOW}` }
  return { kind: 'default', model: entry }
}

const HIGH = /-(xhigh|max)$/

/** The level when an Agent call asks for xhigh or max, by its effort or by a tiered type's name. */
export const highEffortOf = (input: { effort?: string; subagent_type?: string }): string | null => {
  if (input.effort === 'xhigh' || input.effort === 'max') return input.effort
  return HIGH.exec(input.subagent_type ?? '')?.[1] ?? null
}

/**
 * Whether xhigh or max stops for an answer. One deep agent is a choice the caller made and it stands; what asks is
 * a fan-out, where the same choice is paid many times. `refuse` stops every one (the ask then answers no).
 */
export const asksFirst = (cfg: Config, fanOut: number): boolean =>
  cfg.highEffort === 'refuse' || (cfg.highEffort === 'ask' && fanOut >= cfg.fanOutAsk)

/** The same call at effort high: a tiered type of ours swapped for its -high twin, else the effort set to high. */
export const lowered = <T extends { effort?: string; subagent_type?: string }>(input: T): T => {
  const type = input.subagent_type ?? ''
  if (isOwnType(type) && HIGH.test(type)) return { ...input, subagent_type: type.replace(HIGH, '-high'), effort: undefined }
  return { ...input, effort: 'high' }
}

export const counted = (mix: Mix, model: string, how: 'given' | 'defaulted' | 'routed'): Mix => {
  const key = family(model)
  return {
    ...mix,
    models: { ...mix.models, [key]: (mix.models[key] ?? 0) + 1 },
    defaulted: mix.defaulted + (how === 'defaulted' ? 1 : 0),
    // A mix stored before the router had no count.
    routed: (mix.routed ?? 0) + (how === 'routed' ? 1 : 0),
  }
}

export const refusedOne = (mix: Mix): Mix => ({ ...mix, refused: mix.refused + 1 })

const ORDER = ['haiku', 'sonnet', 'opus', 'fable']
const rank = (m: string): number => (ORDER.indexOf(m) + 1 || 99)

/** `haiku×3 · sonnet×1 · 2 routed · 1 defaulted · 1 refused` (`agents 2 refused` when no model was named); undefined before the session's first dispatch. */
export const statusText = (mix: Mix): string | undefined => {
  const models = Object.entries(mix.models).sort(([a], [b]) => rank(a) - rank(b))
  if (models.length === 0 && mix.refused === 0) return undefined
  const parts = models.map(([m, n]) => `${m}×${n}`)
  if ((mix.routed ?? 0) > 0) parts.push(`${mix.routed} routed`)
  if (mix.defaulted > 0) parts.push(`${mix.defaulted} defaulted`)
  if (mix.refused > 0) parts.push(`${mix.refused} refused`)
  return `${models.length === 0 ? 'agents ' : ''}${parts.join(' · ')}`
}
