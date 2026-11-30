// lean-gate's rules, kept pure: which group each extension belongs to, whether it is on, and the
// engine's listings with what is off taken out. index.tsx holds the state and the hooks.
//
// lean-gate gates none of tare's own parts: tare's own features follow its level, and tare itself (its mod, skills,
// agents and tools: `plugin:tare`) has no group, so it is always on and never listed. Its fleet skills are hidden by
// the level instead (fleet.ts).

import type { GroupKind, OnList } from './state'

/** The plugin lean-gate is part of (`tare@tare` when installed): always on, never a row. */
export const SELF = 'tare'

/** Who provides a tool, agent or command, as the engine stamps it (`Origin`). */
export type Provider = { plugin: string; tier: string }

/** One row of `$.command.list()`; skills are commands too. */
export type CommandRow = { name: string; source: string; plugin?: string }

/** One way a key can stand: on everywhere or here, off everywhere or here. */
export type Where = 'global' | 'repo' | 'off' | 'off-repo'

/** An installed classic plugin and the hook events its own hooks answer. */
export type HookOwner = { plugin: string; events: string[] }

/**
 * Nothing is on by default. usage-meter and tiering-guard are features of tare itself, which has no group and is
 * always on; a `mod:`/`plugin:` key naming them (an on-list carried over from the standalone plugins) names nothing,
 * and the one-time store migration (shared/migrate.ts) drops it.
 */
export const DEFAULT_ON: OnList = {
  global: [],
  repos: {},
  off: { global: [], repos: {} },
}

/**
 * The keys each defaults version turned on, for stores made before it. The earlier steps all named usage-meter and
 * tiering-guard (v2 turned on tiering-guard), now tare's own features: none is left. Kept so a later default has a place to go;
 * the store's `defaults` says which steps a store has had, so a key the person turns off is not turned on again.
 */
export const ADDED_DEFAULTS: Record<number, readonly string[]> = {}
/**
 * The store's `defaults`. v3 was the version that turned usage-meter and tiering-guard on; tare keeps the number so a
 * store copied in from the standalone lean-gate migrates nothing again.
 */
export const DEFAULTS_VERSION = 3

/** The on-list with the defaults added since `from` turned on everywhere, except a key the person turned off somewhere. */
export const migrateDefaults = (on: OnList, from: number): OnList => {
  const offSomewhere = new Set([...on.off.global, ...Object.values(on.off.repos).flat()])
  const added = Object.entries(ADDED_DEFAULTS)
    .filter(([version]) => Number(version) > from)
    .flatMap(([, keys]) => keys.filter(key => !on.global.includes(key) && !offSomewhere.has(key)))

  return added.length === 0 ? on : { ...on, global: [...on.global, ...new Set(added)] }
}

/** Built-in tools whose description is at least this long are offered for deferral (Artifact's is 21.6k). */
export const HEAVY_TOOL_CHARS = 5000

/** MCP servers the desktop app and the engine bring as part of themselves: never gated. */
const HOST_SERVERS =
  /^(ccd_[A-Za-z0-9_]+|Claude_Browser|claude-in-chrome|computer-use|terminal|visualize|scheduled-tasks|mcp-registry|plugin-authoring)$/

/** One name a line in a tool-names notice: a tool, or a server waiting for sign-in. */
const NAME_LINE = /^[A-Za-z0-9_.:@-]+$/

/** The desktop app names a connector by an id: `mcp__1a2b3c4d-0000-4000-8000-000000000000__read`. */
const ID_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Words an instructions text opens with that are not the server's name. */
const NOT_A_NAME = /^(deprecated|important|note|notice|warning|caution|beta)$/i

/** Only what a person installed or connected is gated: the managed, bundled and core tiers never are. */
export const isCore = (p: Provider): boolean => p.plugin === 'engine' || p.tier !== 'user'

/** The `<server>` of `mcp__<server>__<tool>`; null for a tool no MCP server serves. */
export const serverOf = (tool: string): string | null => /^mcp__(.+?)__/.exec(tool)?.[1] ?? null

/** A server's name as tool names spell it: what is not a letter, digit, `_` or `-` becomes `_`. */
export const normalize = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '_')

export const tokens = (chars: number): string => {
  const n = Math.round(chars / 4)

  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

const pluginOf = (provenance: string): string => provenance.split('@')[0] ?? provenance

const prefixOf = (name: string): string | null => {
  const at = name.indexOf(':')

  return at > 0 ? name.slice(0, at) : null
}

/** Whether an MCP server is the app's own (the desktop's or the engine's): never gated. */
export const isHostServer = (server: string): boolean => HOST_SERVERS.test(normalize(server))

export const isIdName = (server: string): boolean => ID_NAME.test(server)

/** A label for a server known only by an id: the id's head and its first tools. */
export const idLabel = (server: string, tools: readonly string[]): string => {
  const prefix = `mcp__${server}__`
  const names = tools.flatMap(tool => (tool.startsWith(prefix) ? [tool.slice(prefix.length)] : []))
  const shown = `${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}`

  return names.length === 0 ? `MCP ${server.slice(0, 8)}` : `MCP ${server.slice(0, 8)} (${shown})`
}

/**
 * A server's name as its instructions give it (`Claude Docs: living docs ...`, `This Workers Bindings MCP
 * server ...`), for a server known only by an id; null when they give none. `section` opens with its heading.
 */
export const instructionsName = (section: string): string | null => {
  const words = '([A-Z][\\w.&-]*(?: [A-Z][\\w.&-]*){0,3})'
  const first = section.split('\n').slice(1).find(line => line.trim() !== '')?.trim() ?? ''
  const lead = new RegExp(`^${words}:\\s`).exec(first)?.[1]
  if (lead !== undefined && !NOT_A_NAME.test(lead)) return lead

  return new RegExp(`\\bThis ${words} MCP server\\b`).exec(section)?.[1] ?? null
}

/** tare's own groups (its plugin, its tools' server, its module) are no group: always on, never a row. */
const SELF_GROUPS: ReadonlySet<string> = new Set([`plugin:${SELF}`, `mcp:${SELF}`, `mod:${SELF}`])

const notSelf = (group: string | null): string | null => (group !== null && SELF_GROUPS.has(group) ? null : group)

/** The group of an MCP server, however a notice names it; null for one that is part of the app, or tare's own. */
export const mcpGroup = (server: string, provider?: Provider): string | null => {
  const name = normalize(server)
  if (HOST_SERVERS.test(name)) return null
  if (provider !== undefined) {
    if (isCore(provider)) return null
    if (provider.plugin.includes('@')) return notSelf(`plugin:${pluginOf(provider.plugin)}`)
  }
  const plugin = /^plugin_(.+)_[^_]+$/.exec(name)?.[1]

  return notSelf(plugin === undefined ? `mcp:${name}` : `plugin:${plugin}`)
}

/** The group of a listed skill; null for a built-in one, tare's own, and a bare name the command list does not know. */
export const skillGroup = (name: string, command: CommandRow | undefined): string | null => {
  const prefix = prefixOf(name)
  if (prefix === 'anthropic-skills') return 'skills:claude.ai'
  if (command === undefined) return prefix === null ? null : notSelf(`plugin:${prefix}`)
  if (command.source === 'builtin') return null
  if (command.source === 'plugin') return notSelf(`plugin:${command.plugin ?? prefix ?? name}`)
  if (command.source === 'mcp') return mcpGroup(prefix ?? name)

  return 'skills:user'
}

/** The group of an agent type; null for a built-in or managed one, and tare's own (`tare:<name>`). */
export const agentGroup = (e: { agent: string; source: string; provider: Provider }): string | null => {
  if (e.source === 'built-in' || e.source === 'policySettings') return null
  if (e.provider.plugin.includes('@')) return isCore(e.provider) ? null : notSelf(`plugin:${pluginOf(e.provider.plugin)}`)
  if (e.source === 'plugin') return notSelf(`plugin:${prefixOf(e.agent) ?? e.agent}`)
  if (e.source === 'projectSettings' || e.source === 'localSettings') return 'agents:project'
  if (e.source === 'userSettings' || e.source === 'flagSettings') return 'agents:user'

  return isCore(e.provider) ? null : 'agents:user'
}

/** The group of a hooks module about to load; null for a managed or bundled one, and tare's own. */
export const modGroup = (e: { name: string; tier: string }): string | null => (e.tier === 'user' ? notSelf(`mod:${e.name}`) : null)

export const kindOf = (key: string): GroupKind => {
  const kind = prefixOf(key)

  return kind === 'mcp' || kind === 'skills' || kind === 'agents' || kind === 'mod' || kind === 'tool' || kind === 'trim'
    ? kind
    : 'plugin'
}

/**
 * A built-in tool (`tool:<name>`) stays in front unless deferred; everything else is off until turned on: an MCP
 * tool's `tool:mcp__...` key on puts that tool in front, a `trim:` key on trims descriptions.
 */
export const isDefaultOn = (key: string): boolean => key.startsWith('tool:') && !key.startsWith('tool:mcp__')

/** The row that trims every built-in description lean-gate has a trim for; `trim:<tool>` trims one. */
export const TRIM_GROUP = 'trim:builtins'

/** A late ToolSearch load at this context or more is worth a tip: it rewrites the cache from the tool list on. */
export const LATE_TIP_TOKENS = 30_000

/** Whether `tool`'s description is trimmed in `repo`: the trim row or the tool's own key is on. */
export const isTrimOn = (on: OnList, repo: string | null, tool: string): boolean =>
  isOnState(effective(on, repo, TRIM_GROUP)) || isOnState(effective(on, repo, `trim:${tool}`))

/** A tool loaded late through ToolSearch, the context it was loaded at, and when. */
export type LateLoad = { tool: string; tokens: number; at: number }

const LATE_DAYS = 14

/** Late loads kept per repo: the newest per tool, the last 14 days, at most 20. */
export const mergeLate = (stored: unknown, loads: readonly LateLoad[], now: number): LateLoad[] => {
  const byTool = new Map<string, LateLoad>()
  for (const one of [...(Array.isArray(stored) ? stored : []), ...loads] as Partial<LateLoad>[]) {
    if (typeof one?.tool !== 'string' || typeof one.tokens !== 'number' || typeof one.at !== 'number') continue
    if (now - one.at > LATE_DAYS * 86_400_000) continue
    const before = byTool.get(one.tool)
    if (before === undefined || one.at >= before.at) byTool.set(one.tool, { tool: one.tool, tokens: one.tokens, at: one.at })
  }

  return [...byTool.values()].sort((a, b) => b.at - a.at).slice(0, 20)
}

export const isOnState = (where: Where): boolean => where === 'global' || where === 'repo'

/** How a key stands in `repo`: a repo's own word beats the global one, which beats the default. */
export const effective = (on: OnList, repo: string | null, key: string): Where => {
  if (repo !== null) {
    if ((on.repos[repo] ?? []).includes(key)) return 'repo'
    if ((on.off.repos[repo] ?? []).includes(key)) return 'off-repo'
  }
  if (on.global.includes(key)) return 'global'
  if (on.off.global.includes(key)) return 'off'

  return isDefaultOn(key) ? 'global' : 'off'
}

export const groupLabel = (key: string): string => {
  const rest = key.slice(key.indexOf(':') + 1)
  switch (kindOf(key)) {
    case 'mcp':
      return `${rest.replace(/^claude_ai_/, 'claude.ai ').replace(/_/g, ' ')} (MCP)`
    case 'skills':
      return rest === 'user' ? 'Your skills' : `${rest} skills`
    case 'agents':
      return rest === 'user' ? 'Your agents' : 'Project agents'
    case 'mod':
      return `${rest} (mod)`
    case 'tool':
      return rest.startsWith('mcp__') ? `${rest} (MCP tool)` : `${rest} (built-in tool)`
    case 'trim':
      return rest === 'builtins' ? 'Built-in tool descriptions, trimmed' : `${rest} description, trimmed`
    default:
      return `${rest} (plugin)`
  }
}

/**
 * Whether `key` has a word of its own putting it on in `repo` (not the default): a tool fronted on purpose, which
 * for a tool the engine defers itself means in front from a session's start.
 */
export const hasOnWord = (on: OnList, repo: string | null, key: string): boolean => {
  if (repo !== null && (on.repos[repo] ?? []).includes(key)) return true
  if (repo !== null && (on.off.repos[repo] ?? []).includes(key)) return false

  return on.global.includes(key)
}

/** The extension keys on in `repo`: on everywhere by a word and not off here, or on here. */
export const enabledKeys = (on: OnList, repo: string | null): Set<string> => {
  const offHere = new Set(repo === null ? [] : (on.off.repos[repo] ?? []))

  return new Set([...on.global.filter(key => !offHere.has(key)), ...(repo === null ? [] : (on.repos[repo] ?? []))])
}

/** Whether something may be used: it is the app's own (no group), or its group or the item itself is on. */
export const isAllowed = (enabled: ReadonlySet<string>, group: string | null, item?: string): boolean =>
  group === null || enabled.has(group) || (item !== undefined && enabled.has(item))

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []

const byRepo = (value: unknown): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  if (typeof value === 'object' && value !== null) {
    for (const [root, keys] of Object.entries(value)) out[root] = strings(keys)
  }

  return out
}

export const parseOnList = (stored: unknown): OnList | null => {
  if (typeof stored !== 'object' || stored === null) return null
  const { global, repos, off } = stored as { global?: unknown; repos?: unknown; off?: { global?: unknown; repos?: unknown } }
  if (!Array.isArray(global)) return null

  // v0.1 kept no off-list.
  return { global: strings(global), repos: byRepo(repos), off: { global: strings(off?.global), repos: byRepo(off?.repos) } }
}

const without = (list: readonly string[], key: string): string[] => list.filter(one => one !== key)

/** `map` with `repo`'s list rewritten; an emptied list goes. */
const editRepo = (map: Record<string, string[]>, repo: string, edit: (list: string[]) => string[]): Record<string, string[]> => {
  const next = { ...map }
  const list = edit(next[repo] ?? [])
  if (list.length > 0) next[repo] = list
  else delete next[repo]

  return next
}

/**
 * The on-list with `key` on or off everywhere (which also clears this repo's own word on it), or on or off
 * in `repo` alone. Only what is on by default, a built-in tool, needs a word to be off everywhere.
 */
export const withKey = (on: OnList, key: string, where: Where, repo: string | null): OnList => {
  const isRepoWord = (where === 'repo' || where === 'off-repo') && repo !== null
  let { global, repos } = on
  let { global: offGlobal, repos: offRepos } = on.off
  if (!isRepoWord) {
    global = without(global, key)
    offGlobal = without(offGlobal, key)
    // A default-on key keeps the word too: `/lean front Monitor all` fronts a tool the engine defers itself.
    if (where !== 'off' && where !== 'off-repo') global = [...global, key]
    if ((where === 'off' || where === 'off-repo') && isDefaultOn(key)) offGlobal = [...offGlobal, key]
  }
  if (repo !== null) {
    repos = editRepo(repos, repo, list => [...without(list, key), ...(isRepoWord && where === 'repo' ? [key] : [])])
    offRepos = editRepo(offRepos, repo, list => [...without(list, key), ...(isRepoWord && where === 'off-repo' ? [key] : [])])
  }

  return { global, repos, off: { global: offGlobal, repos: offRepos } }
}

/** A short fingerprint of a text, so an answer can be found again by what was asked. */
export const fingerprint = (text: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0

  return `${text.length}:${hash.toString(36)}`
}

/** The hook events a plugin's hooks config answers: a hooks.json (`{ hooks: { Event: [...] } }`) or plugin.json's inline `hooks`. */
export const hookEvents = (config: unknown): string[] => {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return []
  const inner = (config as { hooks?: unknown }).hooks
  const table = typeof inner === 'object' && inner !== null && !Array.isArray(inner) ? inner : config

  return Object.entries(table).flatMap(([event, entries]) =>
    /^[A-Z][A-Za-z]+$/.test(event) && Array.isArray(entries) ? [event] : [],
  )
}

const mentions = (text: string, name: string): boolean => {
  const at = new RegExp(`(^|[^a-z0-9_-])${name.replace(/[^A-Za-z0-9_-]/g, '\$&')}($|[^a-z0-9_-])`, 'i')

  return at.test(text)
}

/**
 * The plugin whose hook wrote a hook context, by the event and the text: the one plugin hooked on that event
 * that the text names, else the only plugin hooked on it where no settings hook is. Null when it is not
 * clear, and such a text is left alone: it may be the person's own settings hook.
 */
export const hookOwner = (
  text: string,
  event: string,
  owners: readonly HookOwner[],
  hasSettingsHook: boolean,
): string | null => {
  const candidates = owners.filter(o => o.events.includes(event))
  const named = candidates.filter(o => mentions(text, o.plugin))
  if (named.length === 1) return named[0]?.plugin ?? null
  if (named.length === 0 && candidates.length === 1 && !hasSettingsHook) return candidates[0]?.plugin ?? null

  return null
}

/**
 * The skill listing without the skills `keep` refuses, and their lines by name. Text null when no
 * skill is left; a listing whose format holds no `- name: ...` line is handed back as it came.
 */
export const filterSkillListing = (
  text: string,
  keep: (name: string, line: string) => boolean,
): { text: string | null; dropped: Map<string, string> } => {
  const out: string[] = []
  const dropped = new Map<string, string>()
  let dropping: string | null = null
  let entries = 0
  let kept = 0
  for (const line of text.split('\n')) {
    if (line.startsWith('- ')) {
      entries += 1
      const rest = line.slice(2)
      const sep = rest.indexOf(': ')
      const name = (sep < 0 ? rest : rest.slice(0, sep)).trim()
      if (keep(name, line)) {
        kept += 1
        out.push(line)
        dropping = null
      } else {
        dropped.set(name, line)
        dropping = name
      }
    } else if (dropping !== null && line.trim() !== '') {
      // A dropped entry's description ran onto this line.
      dropped.set(dropping, `${dropped.get(dropping) ?? ''}\n${line}`)
    } else {
      dropping = null
      out.push(line)
    }
  }
  if (entries === 0) return { text, dropped }

  return { text: kept === 0 ? null : out.join('\n'), dropped }
}

/**
 * A tool-names notice (the deferred-tools delta and its sign-in list) without the names `keep` refuses.
 * Each such paragraph is an intro line and one name a line: one left with no name goes, and so does
 * the advice after a sign-in list that went. Text null when nothing is left.
 */
export const filterToolNames = (
  text: string,
  keep: (name: string, isServer: boolean) => boolean,
): { text: string | null; dropped: string[] } => {
  const out: string[] = []
  const dropped: string[] = []
  let isAdviceOrphaned = false
  for (const paragraph of text.split('\n\n')) {
    if (isAdviceOrphaned) {
      isAdviceOrphaned = false
      if (/these servers/.test(paragraph)) continue
    }
    const [intro = '', ...names] = paragraph.split('\n')
    if (names.length === 0 || !names.every(name => NAME_LINE.test(name.trim()))) {
      out.push(paragraph)
      continue
    }
    const isServer = /MCP servers/.test(intro)
    const kept = names.filter(name => keep(name.trim(), isServer))
    for (const name of names) if (!kept.includes(name)) dropped.push(name.trim())
    if (kept.length > 0) out.push([intro, ...kept].join('\n'))
    else isAdviceOrphaned = isServer
  }

  return { text: out.length === 0 ? null : out.join('\n\n'), dropped }
}

const DEFERRED_INTRO = 'The following deferred tools are now available via ToolSearch'

/**
 * A tool-names notice that also names `names` among the deferred tools (the engine lists only what it deferred
 * itself), in its deferred-tools paragraph, or a paragraph of their own when it has none.
 */
export const withDeferredNames = (text: string | null, names: readonly string[]): string | null => {
  const listed = new Set((text ?? '').split('\n').map(line => line.trim()))
  const missing = names.filter(name => !listed.has(name))
  if (missing.length === 0) return text
  const paragraphs = text === null ? [] : text.split('\n\n')
  const at = paragraphs.findIndex(paragraph => paragraph.startsWith(DEFERRED_INTRO))
  if (at < 0) return [...paragraphs, [`${DEFERRED_INTRO}. Use ToolSearch to load them:`, ...missing].join('\n')].join('\n\n')
  paragraphs[at] = [paragraphs[at], ...missing].join('\n')

  return paragraphs.join('\n\n')
}

/**
 * The MCP instructions notice without the servers `keep` refuses: the text (null when no server is left),
 * the sections dropped and every section, by server, each opening with its heading. A `## ` heading starts
 * a server's section only where `isServer` knows the name: a server's own instructions may hold `## `
 * headings (Cloudflare's `## Your Cloudflare accounts`), which stay with that server.
 */
export const filterInstructions = (
  text: string,
  keep: (server: string) => boolean,
  isServer: (name: string) => boolean = () => true,
): { text: string | null; dropped: Map<string, string>; sections: Map<string, string> } => {
  const [head = '', ...parts] = text.split('\n## ')
  const dropped = new Map<string, string>()
  const sections = new Map<string, string>()
  if (parts.length === 0) return { text, dropped, sections }
  const joined: { server: string; body: string }[] = []
  for (const part of parts) {
    const end = part.indexOf('\n')
    const name = (end < 0 ? part : part.slice(0, end)).trim()
    const last = joined.at(-1)
    if (last !== undefined && !isServer(name)) last.body += `\n## ${part}`
    else joined.push({ server: name, body: part })
  }
  const kept: string[] = []
  for (const { server, body } of joined) {
    sections.set(server, `## ${body.trim()}`)
    if (keep(server)) kept.push(body)
    else dropped.set(server, `## ${body.trim()}`)
  }

  return { text: kept.length === 0 ? null : [head, ...kept].join('\n## '), dropped, sections }
}
