import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { GateView, GroupRow, OnList } from '../types'
import {
  DEFAULT_ON,
  agentGroup,
  enabledKeys,
  filterInstructions,
  filterSkillListing,
  filterToolNames,
  groupLabel,
  idLabel,
  instructionsName,
  isAllowed,
  isHostServer,
  isIdName,
  kindOf,
  mcpGroup,
  modGroup,
  normalize,
  parseOnList,
  serverOf,
  skillGroup,
  tokens,
  withKey,
} from './policy'
import type { CommandRow, Provider } from './policy'

const SELF = 'lean-gate'
const PANE = 'lean-gate'
const SNAPSHOT = 'snapshot'
const ITEM_KEY = /^(plugin|mcp|skills|agents|mod|skill|agent):\S+$/

const viewAtom = atom({ plugin: 'lean-gate', key: 'view' } as const, null)
const bandHiddenAtom = atom({ plugin: 'lean-gate', key: 'isBandHidden' } as const, false)
const turnsAtom = atom({ plugin: 'lean-gate', key: 'turnsSeen' } as const, 0)

type Engine = EngineInterface
type Where = GroupRow['state']
type Kind = 'skills' | 'tools' | 'agents' | 'mods'
type Group = { key: string; label?: string; items: Record<Kind, Set<string>>; chars: Map<string, number> }
type Mode = { late: boolean; told: boolean; at: number }

// Module state starts over on a reload; the on-list lives in $.store.
let loading: Promise<void> | null = null
let onList: OnList = DEFAULT_ON
let repoRoot: string | null = null
let enabled: Set<string> = enabledKeys(DEFAULT_ON, null)
let commands = new Map<string, CommandRow>()
let providers = new Map<string, Provider>()
let groups = new Map<string, Group>()
// What the model was not shown, by group, so a group turned on mid-session can be announced to it.
let held = new Map<string, Map<string, string>>()
let pending: { key: string; isOn: boolean }[] = []
let isViewQueued = false
// Set once this session's skill listing went by: from then on its own figures stand, not last session's.
let hasListed = false
// MCP servers by the name their tools carry, so a `## ` heading inside one server's instructions is not taken for another.
let servers = new Set<string>()
// The session lean-gate joined after its first prompt, if this is one: there it refuses what is off but
// rewrites no listing the conversation already holds, since that would cost a full prompt-cache rebuild.
let sessionId: string | null = null
let lateSession: string | null = null
let isLateUntold = false

const slash = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '')
const snapshotKey = (): string => `last:${repoRoot ?? '-'}`

const log = ($: Engine, text: string): void => $.ui.log(`lean-gate: ${text}`, { to: 'debug' })

const guard = ($: Engine, what: string, work: () => Promise<unknown>): void => {
  work().catch(err => log($, `${what}: ${String(err)}`))
}

const load = async ($: Engine): Promise<void> => {
  const stored = parseOnList(await $.store.get('on'))
  onList = stored ?? DEFAULT_ON
  if (stored === null) await $.store.set('on', onList)
  const repo = await $.session.repo()
  repoRoot = repo === null ? null : slash(repo.root)
  enabled = enabledKeys(onList, repoRoot)
}

/** Reads the on-list once; until it is read, the defaults stand. */
const ensureLoaded = async ($: Engine): Promise<void> => {
  loading ??= load($).catch(err => {
    loading = null
    log($, `load: ${String(err)}`)
  })
  await loading
}

const readCommands = async ($: Engine): Promise<{ name: string; description: string; source: string; plugin?: string }[]> => {
  const rows = await $.command.list()
  commands = new Map(
    rows.map(c => [c.name, { name: c.name, source: c.source, ...(c.plugin === undefined ? {} : { plugin: c.plugin }) }]),
  )

  return rows
}

const groupOf = (key: string): Group => {
  const found = groups.get(key)
  if (found !== undefined) return found
  const made: Group = {
    key,
    items: { skills: new Set(), tools: new Set(), agents: new Set(), mods: new Set() },
    chars: new Map(),
  }
  groups.set(key, made)

  return made
}

/** Counts an item into its group; its characters replace last session's figure for the group. */
const note = (key: string, kind: Kind, item: string, chars: number, label?: string): void => {
  const g = groupOf(key)
  g.items[kind].add(item)
  g.chars.delete(SNAPSHOT)
  g.chars.set(`${kind}:${item}`, chars)
  if (label !== undefined) g.label = label
}

const hold = (key: string, id: string, text: string): void => {
  const texts = held.get(key) ?? new Map<string, string>()
  texts.set(id, text)
  held.set(key, texts)
}

const learnServer = (server: string): void => {
  servers.add(normalize(server))
}

const isServerName = (name: string): boolean => servers.size === 0 || servers.has(normalize(name)) || isHostServer(name)

const providerLabel = (p: Provider): string | undefined => {
  const name = p.plugin.startsWith('mcp:') ? p.plugin.slice(4) : ''

  return name === '' || isIdName(name) ? undefined : `${name} (MCP)`
}

/** A group's label: the one learned, else, for a connector the desktop names by an id, its first tools. */
const labelOf = (g: Group): string => {
  const server = g.key.slice(4)
  if (g.label !== undefined) return g.label

  return kindOf(g.key) === 'mcp' && isIdName(server) ? idLabel(server, [...g.items.tools]) : groupLabel(g.key)
}

const labelFor = (key: string): string => {
  const g = groups.get(key)

  return g === undefined ? groupLabel(key) : labelOf(g)
}

const isLate = (): boolean => lateSession !== null

const parseModes = (stored: unknown): Record<string, Mode> => {
  const modes: Record<string, Mode> = {}
  if (typeof stored !== 'object' || stored === null) return modes
  for (const [id, value] of Object.entries(stored)) {
    const { late, told, at } = (value ?? {}) as { late?: unknown; told?: unknown; at?: unknown }
    if (typeof late === 'boolean' && typeof at === 'number') modes[id] = { late, told: told === true, at }
  }

  return modes
}

/** Keeps a session's mode in the store, the newest 200 sessions, so a reload or a resume renders as it began. */
const saveMode = async ($: Engine, id: string, mode: Mode): Promise<void> => {
  const modes = { ...parseModes(await $.store.get('modes')), [id]: mode }
  const newest = Object.entries(modes)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 200)
  await $.store.set('modes', Object.fromEntries(newest))
}

/** Whether lean-gate joined this session after its first prompt: decided once per session, then kept. */
const decideMode = async ($: Engine): Promise<void> => {
  const id = await $.session.id()
  let mode = parseModes(await $.store.get('modes'))[id]
  if (mode === undefined) {
    // A view in the session's state means lean-gate ran here before this load (a reload): it trimmed then, so it goes on.
    const wasHere = (await read($, viewAtom)) !== null
    mode = { late: !wasHere && (await $.session.turns()) > 0, told: false, at: await $.clock.now() }
    await saveMode($, id, mode)
  }
  sessionId = id
  lateSession = mode.late ? id : null
  isLateUntold = mode.late && !mode.told
}

const stateOf = (key: string): Where =>
  onList.global.includes(key)
    ? 'global'
    : repoRoot !== null && (onList.repos[repoRoot] ?? []).includes(key)
      ? 'repo'
      : 'off'

const buildView = (): GateView => {
  const rows: GroupRow[] = [...groups.values()]
    .map(g => ({
      key: g.key,
      label: labelOf(g),
      kind: kindOf(g.key),
      // Before the listing, the command list's count; after it, the listing's own (it names synced skills right).
      skills: hasListed ? [...g.chars.keys()].filter(id => id.startsWith('skills:')).length : g.items.skills.size,
      tools: [...g.items.tools].filter(item => item.startsWith('mcp__')).length,
      agents: g.items.agents.size,
      mods: g.items.mods.size,
      chars: [...g.chars].reduce((sum, [id, n]) => (hasListed && id === SNAPSHOT ? sum : sum + n), 0),
      state: stateOf(g.key),
    }))
    .sort((a, b) => b.chars - a.chars || a.key.localeCompare(b.key))
  const off = rows.filter(row => row.state === 'off')

  return {
    repoRoot,
    groups: rows,
    offCount: off.length,
    offChars: off.reduce((sum, row) => sum + row.chars, 0),
    isEstimate: !hasListed && [...groups.values()].some(g => g.chars.has(SNAPSHOT)),
    isLate: isLate(),
  }
}

// The engine puts the plugin's name in front of a status entry.
const statusOf = (view: GateView): string | undefined =>
  view.offCount === 0
    ? undefined
    : view.isLate
      ? `${view.offCount} off · prompt trimmed from next session`
      : view.offChars === 0
        ? `${view.offCount} off`
        : `${view.offCount} off · ~${tokens(view.offChars)} tok kept out`

const refreshView = async ($: Engine): Promise<void> => {
  isViewQueued = false
  const view = buildView()
  await update($, viewAtom, () => view)
  $.ui.status(statusOf(view))
  if (hasListed && view.groups.some(row => row.chars > 0)) {
    await $.store.set(snapshotKey(), view.groups.map(row => ({ key: row.key, label: row.label, chars: row.chars })))
  }
}

const queueView = ($: Engine): void => {
  if (isViewQueued) return
  isViewQueued = true
  $.clock.after(250, () => guard($, 'view', () => refreshView($)))
}

/** The MCP tools connected now, by group, and their servers' names. */
const learnTools = async ($: Engine): Promise<void> => {
  for (const t of await $.tool.list()) {
    const server = t.mcp ? serverOf(t.name) : null
    if (server === null) continue
    learnServer(server)
    const group = mcpGroup(server, providers.get(server))
    if (group !== null) groupOf(group).items.tools.add(t.name)
  }
}

/** What the gate knows before the first request: the commands and MCP tools, and last session's figures. */
const survey = async ($: Engine): Promise<void> => {
  for (const c of await readCommands($)) {
    const group = c.source === 'builtin' || c.plugin === SELF ? null : skillGroup(c.name, commands.get(c.name))
    if (group !== null) groupOf(group).items.skills.add(c.name)
  }
  await learnTools($)
  const last = await $.store.get(snapshotKey())
  if (Array.isArray(last)) {
    for (const row of last as { key?: unknown; label?: unknown; chars?: unknown }[]) {
      if (typeof row.key !== 'string' || typeof row.chars !== 'number') continue
      // Only groups this session has: an extension removed since is not brought back.
      const g = groups.get(row.key)
      if (g === undefined) continue
      if (typeof row.label === 'string' && row.label !== groupLabel(row.key)) g.label ??= row.label
      if (g.chars.size === 0) g.chars.set(SNAPSHOT, row.chars)
    }
  }
}

const start = async ($: Engine): Promise<void> => {
  await $.command.register({
    name: 'lean',
    description: 'Lean gate: what this session may use (MCP servers, skills, agents, mods)',
    argumentHint: '[on <group> [all] | off <group> | list]',
  })
  await survey($)
  await refreshView($)
}

const offNote = (group: string): string =>
  `lean-gate switched ${labelFor(group)} off for this session. If the task needs it, ask the user to turn it on with /lean on ${group}.`

const lateAnnouncement = (): string =>
  [
    'lean-gate joined this session after it began. These extensions are off: their skills, tools and agents are refused, even where a listing earlier in this conversation still names them. If the task needs one, ask the user to turn it on with /lean on <group>.',
    ...buildView()
      .groups.filter(row => row.state === 'off')
      .map(row => `- ${row.label} (${row.key})`),
  ].join('\n')

const announcement = (): string => {
  const lines = ['lean-gate changed what this session may use:']
  for (const { key, isOn } of pending) {
    const label = labelFor(key)
    if (!isOn) {
      lines.push(`- Now off: ${label} (${key}). Do not use its skills, tools or agents.`)
      continue
    }
    lines.push(`- Now on: ${label} (${key}).`)
    const tools = [...(groups.get(key)?.items.tools ?? [])].filter(item => item.startsWith('mcp__'))
    if (tools.length > 0) lines.push(`  Its tools load through ToolSearch ("select:<name>"): ${tools.join(', ')}`)
    for (const text of held.get(key)?.values() ?? []) lines.push(`  ${text}`)
  }

  return lines.join('\n').slice(0, 60_000)
}

const setState = async ($: Engine, key: string, where: Where): Promise<string> => {
  await ensureLoaded($)
  if (where === 'repo' && repoRoot === null) return 'No repository here; use /lean on <group> all.'
  const wasOn = enabled.has(key)
  onList = withKey(onList, key, where, repoRoot)
  await $.store.set('on', onList)
  enabled = enabledKeys(onList, repoRoot)
  const isOn = enabled.has(key)
  if (isOn !== wasOn && kindOf(key) !== 'mod') pending = [...pending.filter(p => p.key !== key), { key, isOn }]
  await refreshView($)
  const label = labelFor(key)
  const said = where === 'off' ? 'off' : where === 'global' ? 'on everywhere' : 'on in this repo'
  const when =
    kindOf(key) === 'mod' ? ' It changes after /reload-plugins.' : isOn !== wasOn ? ' The model hears on your next prompt.' : ''

  // The engine names the plugin in front of a command's output: no prefix of our own.
  return `${label} ${said}.${when}`
}

const resolveKey = (raw: string): string | null => {
  if (raw === '') return null
  if (groups.has(raw) || ITEM_KEY.test(raw)) return raw
  const needle = raw.toLowerCase()
  const hits = [...groups.values()].filter(
    g => g.key.toLowerCase().includes(needle) || labelOf(g).toLowerCase().includes(needle),
  )

  return hits.length === 1 ? (hits[0]?.key ?? null) : null
}

const counts = (row: GroupRow): string =>
  [
    row.skills > 0 ? `${row.skills} skills` : '',
    row.tools > 0 ? `${row.tools} tools` : '',
    row.agents > 0 ? `${row.agents} agents` : '',
    row.mods > 0 ? 'mod' : '',
  ]
    .filter(Boolean)
    .join(', ') || 'seen'

const stateWord = (state: Where): string => (state === 'global' ? 'on' : state === 'repo' ? 'on here' : 'off')

const summary = (view: GateView): string =>
  view.groups.length === 0
    ? 'extensions stay off until you turn them on'
    : view.isLate
      ? `${view.offCount} extensions off: refused now, out of the prompt from the next session`
      : view.offChars === 0
        ? `${view.offCount} extensions off`
        : `${view.offCount} extensions off, about ${tokens(view.offChars)} tokens a call kept out${view.isEstimate ? ' (last session)' : ''}`

const listText = (): string => {
  const view = buildView()

  return [
    `${summary(view)}.`,
    ...view.groups.map(row => `${stateWord(row.state).padEnd(8)} ${row.key}  ${counts(row)}  ~${tokens(row.chars)}`),
    'Turn on: /lean on <group> (this repo) or /lean on <group> all (everywhere). Off: /lean off <group>.',
  ].join('\n')
}

const openPane = async ($: Engine): Promise<string> => {
  const opened = await $.ui.open({ id: PANE, title: 'Lean gate' })

  return opened.isPlaced ? 'Lean gate opened.' : listText()
}

const pressSet = ($: Engine, key: string, where: Where): void => {
  setState($, key, where).then(
    text => $.ui.toast(`lean-gate: ${text}`, { timeoutMs: 6000 }),
    err => log($, `set ${key}: ${String(err)}`),
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      await ensureLoaded($)
      await decideMode($).catch(err => log($, `mode: ${String(err)}`))
      await start($)
    } catch (err) {
      log($, `start: ${String(err)}`)
    }

    return started
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    if ((await read($, turnsAtom)) < 2) await update($, turnsAtom, n => n + 1)
    try {
      // A /clear starts a new conversation: none of its listings has been sent yet, so they are trimmed.
      const id = await $.session.id()
      if (sessionId !== null && id !== sessionId) {
        sessionId = id
        lateSession = null
        isLateUntold = false
        await saveMode($, id, { late: false, told: false, at: await $.clock.now() })
        queueView($)
      }
    } catch (err) {
      log($, `turn: ${String(err)}`)
    }

    return next(e)
  })

  // Mods: a hooks module that is off never joins. Only modules loading after this one are judged.
  on('plugin.register', async ($, e, next) => {
    const group = modGroup(e)
    if (group === null || e.name === SELF) return next(e)
    await ensureLoaded($)
    note(group, 'mods', e.name, 0, `${e.name} (mod)`)
    if (isAllowed(enabled, group)) return next(e)

    return { refuse: `lean-gate: ${e.name} is off (/lean on ${group}, then /reload-plugins)` }
  }).catch(($, e, next) => next(e)) // a gate that fails lets the module load

  // MCP: an off server's tools wait behind ToolSearch, and a call to one is refused.
  on('tool.describe', { tool: /^mcp__/ }, async ($, e, next) => {
    const described = await next(e)
    const server = serverOf(e.tool)
    if (server === null) return described
    const provider = { plugin: e.provider.plugin, tier: e.provider.tier }
    providers.set(server, provider)
    learnServer(server)
    const group = mcpGroup(server, provider)
    if (group === null) return described
    await ensureLoaded($)
    const isDeferred = described.isDeferred ?? e.isDeferred === true
    note(group, 'tools', e.tool, isDeferred ? e.tool.length + 1 : described.description.length, providerLabel(provider))
    queueView($)

    return isAllowed(enabled, group) || isDeferred || isLate() ? described : { ...described, isDeferred: true }
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: /^mcp__/ }, async ($, e, next) => {
    const server = serverOf(e.tool)
    const group = server === null ? null : mcpGroup(server, providers.get(server))
    await ensureLoaded($)

    return isAllowed(enabled, group) ? next(e) : { deny: offNote(group ?? '') }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'lean-gate could not check this tool, so it refused it.' }))

  // Skills: the model's Skill call for an off skill is refused; a person's own /name still runs.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    await ensureLoaded($)
    const group = skillGroup(e.skill, commands.get(e.skill))

    return isAllowed(enabled, group, `skill:${e.skill}`) ? next(e) : { deny: offNote(group ?? '') }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'lean-gate could not check this skill, so it refused it.' }))

  // Agents: an off type is neither listed nor dispatched.
  on('agent.offer', async ($, e, next) => {
    const group = agentGroup(e)
    if (group === null) return next(e)
    await ensureLoaded($)
    const line = `${e.agent}: ${e.description}`
    note(group, 'agents', e.agent, line.length + 3)
    queueView($)
    if (isAllowed(enabled, group, `agent:${e.agent}`)) return next(e)
    hold(group, `agent:${e.agent}`, `Agent type ${line}`)

    return { isOffered: false }
  }).catch(($, e, next) => (next.called ? next(e) : { isOffered: false }))

  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    const shown = await next(e)
    if (shown.text === null) return shown
    await ensureLoaded($)
    if (commands.size === 0) await readCommands($)
    const filtered = filterSkillListing(shown.text, (name, line) => {
      const group = skillGroup(name, commands.get(name))
      if (group !== null) note(group, 'skills', name, line.length + 1)

      return isAllowed(enabled, group, `skill:${name}`)
    })
    for (const [name, line] of filtered.dropped) {
      const group = skillGroup(name, commands.get(name))
      if (group !== null) hold(group, `skill:${name}`, `Skill ${line.slice(2)}`)
    }
    hasListed = true
    queueView($)

    return isLate() ? shown : { text: filtered.text }
  }).catch(($, e, next) => next(e))

  on('prompt.attachment', { type: 'deferred_tools_delta' }, async ($, e, next) => {
    const shown = await next(e)
    if (shown.text === null) return shown
    await ensureLoaded($)
    const filtered = filterToolNames(shown.text, (name, isServer) => {
      const server = isServer ? name : serverOf(name)
      if (server === null) return true
      if (!isServer) learnServer(server)
      const group = mcpGroup(server, isServer ? undefined : providers.get(server))
      if (group !== null) note(group, 'tools', isServer ? `server:${name}` : name, name.length + 1)

      return isAllowed(enabled, group)
    })
    queueView($)

    return isLate() ? shown : { text: filtered.text }
  }).catch(($, e, next) => next(e))

  on('prompt.attachment', { type: 'mcp_instructions_delta' }, async ($, e, next) => {
    const shown = await next(e)
    if (shown.text === null) return shown
    await ensureLoaded($)
    await learnTools($)
    const groupFor = (server: string): string | null => mcpGroup(server, providers.get(normalize(server)))
    const filtered = filterInstructions(shown.text, server => isAllowed(enabled, groupFor(server)), isServerName)
    for (const [server, section] of filtered.sections) {
      const group = groupFor(server)
      if (group === null) continue
      const name = isIdName(server) ? instructionsName(section) : null
      note(group, 'tools', `instructions:${server}`, section.length, name === null ? undefined : `${name} (MCP)`)
      if (filtered.dropped.has(server)) hold(group, `instructions:${server}`, `Its MCP server instructions:\n${section}`)
    }
    queueView($)

    return isLate() ? shown : { text: filtered.text }
  }).catch(($, e, next) => next(e))

  // What changed mid-session is said beside the next prompt: the cached prompt stays as it is.
  on('prompt.submit', async ($, e, next) => {
    if ((pending.length === 0 && !isLateUntold) || e.command !== undefined) return next(e)
    const texts = [...(isLateUntold ? [lateAnnouncement()] : []), ...(pending.length > 0 ? [announcement()] : [])]
    pending = []
    if (isLateUntold && sessionId !== null) {
      isLateUntold = false
      await saveMode($, sessionId, { late: true, told: true, at: await $.clock.now() })
    }

    return next({ ...e, context: [...(e.context ?? []), ...texts] })
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'lean' }, async ($, e) => {
    await ensureLoaded($)
    const [sub = '', raw = '', scope = ''] = e.args.trim().split(/\s+/)
    if (sub === 'on' || sub === 'off') {
      const key = resolveKey(raw)
      if (key === null) return { text: `No group matches "${raw}". /lean list names them.` }
      const where: Where = sub === 'off' ? 'off' : /^(all|everywhere|global)$/.test(scope) || repoRoot === null ? 'global' : 'repo'

      return { text: await setState($, key, where) }
    }
    if (sub === 'list') return { text: listText() }

    return { text: await openPane($) }
  })

  // Shown from when the session's engine starts until the second prompt: in a terminal that is before the
  // first prompt, but the desktop app starts the engine only with the first. The status entry stays after.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const view = await read($, viewAtom)
    const isQuiet = e.props.hasSurvey || view === null || (await read($, bandHiddenAtom)) || (await read($, turnsAtom)) >= 2
    if (isQuiet) return next(e)
    const below = await next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text color="suggestion" wrap="wrap">
            lean-gate: {summary(view)}.
          </Text>
          <Button
            key="lean-manage"
            label="Manage"
            plain
            onPress={() => openPane($).then(text => (text === 'Lean gate opened.' ? undefined : $.ui.toast(`lean-gate: ${text}`)))}
          />
          <Button key="lean-hide" label="Hide" plain dimColor onPress={() => update($, bandHiddenAtom, () => true)} />
        </Box>
        {below}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const view = (await read($, viewAtom)) ?? buildView()

    return (
      <Box flexDirection="column" gap={1}>
        <Text weight="bold">Off until turned on: MCP servers, plugin and claude.ai skills, plugin and own agents, other mods</Text>
        <Text dimColor wrap="wrap">
          {summary(view)}. {view.repoRoot === null ? 'No repository here.' : `This repo: ${view.repoRoot}`}
        </Text>
        {view.groups.map(row => (
          <Box key={`row-${row.key}`} flexDirection="row" gap={1}>
            <Text color={row.state === 'off' ? 'inactive' : 'success'} wrap="truncate">
              {stateWord(row.state)} · {row.label} · {counts(row)} · ~{tokens(row.chars)}
            </Text>
            {row.state !== 'repo' && view.repoRoot !== null && (
              <Button key={`here-${row.key}`} label="On here" plain onPress={() => pressSet($, row.key, 'repo')} />
            )}
            {row.state !== 'global' && (
              <Button key={`all-${row.key}`} label="On everywhere" plain onPress={() => pressSet($, row.key, 'global')} />
            )}
            {row.state !== 'off' && (
              <Button key={`off-${row.key}`} label="Off" plain dimColor onPress={() => pressSet($, row.key, 'off')} />
            )}
          </Box>
        ))}
        <Text dimColor wrap="wrap">
          Turning something on mid-session keeps the prompt cache: the model is told beside your next prompt and loads
          tools through ToolSearch. A mod changes after /reload-plugins.
          {view.isLate
            ? ' lean-gate joined this session after it began, so the listings already sent stay as they are (a rewrite would rebuild the whole prompt cache); what is off is refused.'
            : ''}
        </Text>
        <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
      </Box>
    )
  })
}
