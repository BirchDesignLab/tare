// lean-gate's rules, kept pure: which group each extension belongs to, whether it is on, and the
// engine's listings with what is off taken out. register.tsx holds the state and the hooks.

import type { GroupKind, OnList } from '../types'

/** Who provides a tool, agent or command, as the engine stamps it (`Origin`). */
export type Provider = { plugin: string; tier: string }

/** One row of `$.command.list()`; skills are commands too. */
export type CommandRow = { name: string; source: string; plugin?: string }

/** usage-meter stays on: it costs no model tokens. */
export const DEFAULT_ON: OnList = { global: ['mod:usage-meter', 'plugin:usage-meter'], repos: {} }

/** MCP servers the desktop app and the engine bring as part of themselves: never gated. */
const HOST_SERVERS =
  /^(ccd_[A-Za-z0-9_]+|Claude_Browser|claude-in-chrome|computer-use|terminal|visualize|scheduled-tasks|mcp-registry|plugin-authoring)$/

/** One name a line in a tool-names notice: a tool, or a server waiting for sign-in. */
const NAME_LINE = /^[A-Za-z0-9_.:@-]+$/

/** The desktop app names a connector by an id: `mcp__1a59c906-04da-521d-bda7-7f71b9f9e01c__read`. */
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

/** The group of an MCP server, however a notice names it; null for one that is part of the app. */
export const mcpGroup = (server: string, provider?: Provider): string | null => {
  const name = normalize(server)
  if (HOST_SERVERS.test(name)) return null
  if (provider !== undefined) {
    if (isCore(provider)) return null
    if (provider.plugin.includes('@')) return `plugin:${pluginOf(provider.plugin)}`
  }
  const plugin = /^plugin_(.+)_[^_]+$/.exec(name)?.[1]

  return plugin === undefined ? `mcp:${name}` : `plugin:${plugin}`
}

/** The group of a listed skill; null for a built-in one, and for a bare name the command list does not know. */
export const skillGroup = (name: string, command: CommandRow | undefined): string | null => {
  const prefix = prefixOf(name)
  if (prefix === 'anthropic-skills') return 'skills:claude.ai'
  if (command === undefined) return prefix === null ? null : `plugin:${prefix}`
  if (command.source === 'builtin') return null
  if (command.source === 'plugin') return `plugin:${command.plugin ?? prefix ?? name}`
  if (command.source === 'mcp') return mcpGroup(prefix ?? name)

  return 'skills:user'
}

/** The group of an agent type; null for a built-in or managed one. */
export const agentGroup = (e: { agent: string; source: string; provider: Provider }): string | null => {
  if (e.source === 'built-in' || e.source === 'policySettings') return null
  if (e.provider.plugin.includes('@')) return isCore(e.provider) ? null : `plugin:${pluginOf(e.provider.plugin)}`
  if (e.source === 'plugin') return `plugin:${prefixOf(e.agent) ?? e.agent}`
  if (e.source === 'projectSettings' || e.source === 'localSettings') return 'agents:project'
  if (e.source === 'userSettings' || e.source === 'flagSettings') return 'agents:user'

  return isCore(e.provider) ? null : 'agents:user'
}

/** The group of a hooks module about to load; null for a managed or bundled one. */
export const modGroup = (e: { name: string; tier: string }): string | null => (e.tier === 'user' ? `mod:${e.name}` : null)

export const kindOf = (key: string): GroupKind => {
  const kind = prefixOf(key)

  return kind === 'mcp' || kind === 'skills' || kind === 'agents' || kind === 'mod' ? kind : 'plugin'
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
    default:
      return `${rest} (plugin)`
  }
}

export const enabledKeys = (on: OnList, repo: string | null): Set<string> =>
  new Set([...on.global, ...(repo === null ? [] : (on.repos[repo] ?? []))])

/** Whether something may be used: it is the app's own (no group), or its group or the item itself is on. */
export const isAllowed = (enabled: ReadonlySet<string>, group: string | null, item?: string): boolean =>
  group === null || enabled.has(group) || (item !== undefined && enabled.has(item))

export const parseOnList = (stored: unknown): OnList | null => {
  if (typeof stored !== 'object' || stored === null) return null
  const { global, repos } = stored as { global?: unknown; repos?: unknown }
  if (!Array.isArray(global)) return null
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []
  const byRepo: Record<string, string[]> = {}
  if (typeof repos === 'object' && repos !== null) {
    for (const [root, keys] of Object.entries(repos)) byRepo[root] = strings(keys)
  }

  return { global: strings(global), repos: byRepo }
}

/** The on-list with `key` on everywhere, on in `repo`, or off in both. */
export const withKey = (on: OnList, key: string, where: 'global' | 'repo' | 'off', repo: string | null): OnList => {
  const global = on.global.filter(one => one !== key)
  const repos = { ...on.repos }
  if (repo !== null) repos[repo] = (repos[repo] ?? []).filter(one => one !== key)
  if (where === 'global') global.push(key)
  if (where === 'repo' && repo !== null) repos[repo] = [...(repos[repo] ?? []), key]
  if (repo !== null && repos[repo]?.length === 0) delete repos[repo]

  return { global, repos }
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
