// The one-time store migration: values the old per-mod plugins kept, carried into tare's one store.
//
// Each old plugin kept its `$.store` in `<config>/plugins/store/<plugin>_<marketplace>-<hash>.json`, a JSON object of
// key to value. At its first session tare reads lean-gate's and usage-meter's (from the generic-build-tools
// marketplace, or a tare-era one) and copies the keys below that tare's store does not hold yet. It never overwrites a
// value of tare's, never deletes or changes an old file, and runs once: the `migrated` key records it.

import type { EngineInterface } from 'claude-code'

import { storeDir } from './paths'

/** tare's store key that says the migration ran (the version of this step). */
export const MIGRATED_KEY = 'migrated'
export const MIGRATION_VERSION = 1

/** The old plugins whose stores are read, and the keys taken from each. */
export const SOURCES: readonly { plugin: string; keys: readonly string[]; what: Readonly<Record<string, string>> }[] = [
  { plugin: 'lean-gate', keys: ['on', 'defaults', 'modes'], what: { on: "lean-gate's on/off list", defaults: '', modes: "lean-gate's session modes" } },
  { plugin: 'usage-meter', keys: ['learnedTtl', 'hours'], what: { learnedTtl: "usage-meter's learned cache TTL", hours: "usage-meter's usual hours" } },
]

/** The old marketplaces whose store files count: the repo's own, and a tare-era install of the mods. */
const MARKETPLACES = ['generic-build-tools', 'tare']

/**
 * The siblings of the old marketplace: in tare they are features (or gone), so a lean-gate key naming one
 * (`mod:radar`, `plugin:lean-sessions`) means nothing any more and is dropped.
 */
export const SIBLINGS: readonly string[] = [
  'usage-meter',
  'lean-gate',
  'tiering-guard',
  'handoff',
  'radar',
  'papercut',
  'shadow-undo',
  'coach',
  'inbox-batcher',
  'suite',
  'lean-sessions',
  'sdd-kit',
]

/** Whether a store file name is one of `plugin`'s old ones: `<plugin>_<marketplace>-<hash>.json`. */
export const isOldStore = (name: string, plugin: string): boolean =>
  MARKETPLACES.some(m => name.startsWith(`${plugin}_${m}-`) && name.endsWith('.json'))

/** A lean-gate key that names a sibling of the old marketplace (`mod:radar`, `plugin:usage-meter`). */
export const isSiblingKey = (key: unknown): boolean => {
  if (typeof key !== 'string') return false
  const m = /^(mod|plugin):(.+)$/.exec(key)
  return m !== null && SIBLINGS.includes(m[2] ?? '')
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

const keepKeys = (list: unknown): unknown => (Array.isArray(list) ? list.filter(k => !isSiblingKey(k)) : list)

const keepRepos = (repos: unknown): unknown =>
  isObject(repos) ? Object.fromEntries(Object.entries(repos).map(([repo, keys]) => [repo, keepKeys(keys)])) : repos

/** lean-gate's on-list without the sibling keys, in every place a key stands (global, per repo, off). */
export const dropSiblings = (on: unknown): unknown => {
  if (!isObject(on)) return on
  const off = isObject(on.off) ? { ...on.off, global: keepKeys(on.off.global), repos: keepRepos(on.off.repos) } : on.off
  return { ...on, global: keepKeys(on.global), repos: keepRepos(on.repos), off }
}

/** One old store's value for a key as tare takes it. */
export const carried = (plugin: string, key: string, value: unknown): unknown =>
  plugin === 'lean-gate' && key === 'on' ? dropSiblings(value) : value

export type Plan = { set: [string, unknown][]; said: string[] }

/**
 * What to copy: for each source key the old stores hold and tare's does not, the value (from the newest old store
 * that has it, by the order given), and the words for the toast.
 */
export const planMigration = (
  old: readonly { plugin: string; values: Readonly<Record<string, unknown>> }[],
  has: (key: string) => boolean,
): Plan => {
  const set: [string, unknown][] = []
  const said: string[] = []
  for (const source of SOURCES) {
    for (const key of source.keys) {
      if (has(key) || set.some(([k]) => k === key)) continue
      const from = old.find(o => o.plugin === source.plugin && o.values[key] !== undefined)
      if (from === undefined) continue
      set.push([key, carried(source.plugin, key, from.values[key])])
      const words = source.what[key] ?? ''
      if (words !== '') said.push(words)
    }
  }
  return { set, said }
}

/** The toast: one line naming what came over; undefined when nothing did. */
export const migrationText = (said: readonly string[]): string | undefined =>
  said.length === 0 ? undefined : `carried over from the old plugins: ${said.join(', ')} (their files are left as they were).`

type Io = Pick<EngineInterface, 'env' | 'fs' | 'store'>

/**
 * Runs the migration once: resolves the toast line (undefined when it ran before or had nothing to carry). Reading
 * the old files is best effort: one that does not parse is skipped. The flag is set even when nothing was found.
 */
export async function migrateStores($: Io): Promise<string | undefined> {
  if ((await $.store.get(MIGRATED_KEY)) !== undefined) return undefined
  const dir = await storeDir($)
  const entries = await $.fs.list(dir).catch(() => [])
  const files = entries.filter(e => e.kind === 'file').map(e => e.name)
  const old: { plugin: string; values: Record<string, unknown> }[] = []
  for (const source of SOURCES) {
    // The newest name last in a sorted listing is arbitrary; take every match, the first that has a key wins.
    for (const name of files.filter(n => isOldStore(n, source.plugin)).sort()) {
      try {
        const values: unknown = JSON.parse(await $.fs.read(`${dir}/${name}`))
        if (isObject(values)) old.push({ plugin: source.plugin, values })
      } catch {
        // unreadable or not JSON: skipped
      }
    }
  }
  const present = new Set<string>()
  for (const source of SOURCES) for (const key of source.keys) if ((await $.store.get(key)) !== undefined) present.add(key)
  const plan = planMigration(old, key => present.has(key))
  for (const [key, value] of plan.set) await $.store.set(key, value)
  await $.store.set(MIGRATED_KEY, MIGRATION_VERSION)
  return migrationText(plan.said)
}
