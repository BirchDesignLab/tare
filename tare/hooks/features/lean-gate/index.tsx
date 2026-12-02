// lean-gate: a hard off switch for extensions (MCP servers, plugin and claude.ai skills,
// plugin hook contexts, plugin agents, other mods), heavy built-in tools behind ToolSearch, trimmed built-in
// descriptions, and /lean with its pane. It gates none of tare's own parts: tare's features follow the level, and tare
// itself has no group (policy.ts). Its fleet skills are hidden by fleet.ts, which the entry module wires.

import { atom, read, update } from 'claude-code'
import type { RenderInput } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { guard, log as tareLog } from '../../shared/guard'
import { configDir } from '../../shared/paths'
import { slash } from '../../shared/slash'
import { status } from '../../shared/status'
import type { Answer, Answers, GateView, GroupRow, OnList } from './state'
import {
  DEFAULTS_VERSION,
  DEFAULT_ON,
  HEAVY_TOOL_CHARS,
  LATE_TIP_TOKENS,
  SELF,
  TRIM_GROUP,
  agentGroup,
  effective,
  enabledKeys,
  filterInstructions,
  filterSkillListing,
  filterToolNames,
  fingerprint,
  groupLabel,
  hookEvents,
  hookOwner,
  idLabel,
  instructionsName,
  isAllowed,
  isHostServer,
  isIdName,
  hasOnWord,
  isOnState,
  isTrimOn,
  kindOf,
  mergeLate,
  migrateDefaults,
  mcpGroup,
  modGroup,
  normalize,
  parseOnList,
  serverOf,
  skillGroup,
  tokens,
  withDeferredNames,
  withKey,
} from './policy'
import type { CommandRow, HookOwner, LateLoad, Provider, Where } from './policy'
import { demoAudit, registerAuditPane, runAudit } from './auditpane'
import { fleetOffNote, isFleetSkillHidden } from './fleet'
import { TRIMS, applyCuts } from './trims'

const PANE = 'lean-gate'
const SNAPSHOT = 'snapshot'
const ITEM_KEY = /^(plugin|mcp|skills|agents|mod|skill|agent|tool|trim):\S+$/

const viewAtom = atom({ plugin: 'tare', key: 'view' } as const, null)
const bandHiddenAtom = atom({ plugin: 'tare', key: 'isBandHidden' } as const, false)
const turnsAtom = atom({ plugin: 'tare', key: 'turnsSeen' } as const, 0)
const demoBandAtom = atom({ plugin: 'tare', key: 'isDemoBand' } as const, false)
const heldAtom = atom({ plugin: 'tare', key: 'leanGateHeld' } as const, {})
const pendingAtom = atom({ plugin: 'tare', key: 'pending' } as const, [])
const answersAtom = atom({ plugin: 'tare', key: 'answers' } as const, null)

type Engine = EngineInterface
type Kind = 'skills' | 'tools' | 'agents' | 'mods' | 'hooks'
type Group = { key: string; label?: string; items: Record<Kind, Set<string>>; chars: Map<string, number> }
type Mode = { late: boolean; told: boolean; at: number }

// Module state starts over on a reload; the on-list lives in $.store.
// The feature's ctx (its name keys the status segment and the log; isOn says whether the fleet skills show): set by register.
let ctx: Pick<Ctx, 'feature' | 'isOn' | 'level'> = { feature: 'lean-gate', isOn: () => false, level: 'core' }
let loading: Promise<void> | null = null
let onList: OnList = DEFAULT_ON
let repoRoot: string | null = null
let enabled: Set<string> = enabledKeys(DEFAULT_ON, null)
// Whether this load has said what it hid that was not said before (`toldHidden` in the store): once per load at most.
let isHiddenTold = false
let commands = new Map<string, CommandRow>()
let providers = new Map<string, Provider>()
let groups = new Map<string, Group>()
// What the model was not shown, by group, so a group turned on mid-session can be announced to it. Kept in
// $.state with the pending changes and the answers given, so a reload tells the same and changes no prompt.
let held = new Map<string, Map<string, string>>()
let pending: { key: string; isOn: boolean }[] = []
let answers: Answers | null = null
// How often each ask came since this module loaded: a reload's engine asks again in order, so the n-th ask
// of one text gets the n-th answer given to it.
let asked = new Map<string, number>()
let isPersistQueued = false
let persisted: Promise<void> = Promise.resolve()
// Installed classic plugins and the hook events they answer, read once, and the events settings hooks answer.
let owners: Promise<{ plugins: HookOwner[]; settingsEvents: Set<string> }> | null = null
let isViewQueued = false
// Set once this session's skill listing went by: from then on its own figures stand, not last session's.
let hasListed = false
/** Last session's groups this session has not seen yet: shown, as last session's, until the first listing. */
let lastRows: { key: string; label: string; chars: number }[] = []
// MCP servers by the name their tools carry, so a `## ` heading inside one server's instructions is not taken for another.
let servers = new Set<string>()
// The session lean-gate joined after its first prompt, if this is one: there it refuses what is off but
// rewrites no listing the conversation already holds, since that would cost a full prompt-cache rebuild.
let sessionId: string | null = null
let lateSession: string | null = null
let isLateUntold = false
// Tools sessions in this repo loaded late through ToolSearch (the band's tip), and those this session told about.
let lateLoads: LateLoad[] = []
let toldLate = new Set<string>()

const snapshotKey = (): string => `last:${repoRoot ?? '-'}`
const lateKey = (): string => `late:${repoRoot ?? '-'}`

/** A debug-log line, `tare/lean-gate: <text>`. */
function log($: Engine, text: string): void {
  return tareLog($, ctx, text)
}

async function load($: Engine): Promise<void> {
  const stored = parseOnList(await $.store.get('on'))
  const defaults = await $.store.get('defaults')
  const from = stored === null ? DEFAULTS_VERSION : typeof defaults === 'number' ? defaults : 1
  onList = stored === null ? DEFAULT_ON : migrateDefaults(stored, from)
  if (stored === null || onList !== stored) await $.store.set('on', onList)
  if (defaults !== DEFAULTS_VERSION) await $.store.set('defaults', DEFAULTS_VERSION)
  const repo = await $.session.repo()
  repoRoot = repo === null ? null : slash(repo.root)
  enabled = enabledKeys(onList, repoRoot)
  await restore($)
}

let isDirty = false

/** Writes what a reload must find again; a write asked for while one waits goes with it. */
function persist($: Engine): Promise<void> {
  if (!isDirty || isPersistQueued) return persisted
  isPersistQueued = true
  persisted = persisted
    .then(async () => {
      isPersistQueued = false
      isDirty = false
      const texts = Object.fromEntries([...held].map(([key, byId]) => [key, Object.fromEntries(byId)]))
      const kept = answers === null ? null : (JSON.parse(JSON.stringify(answers)) as Answers)
      await update($, heldAtom, () => texts)
      await update($, pendingAtom, () => [...pending])
      await update($, answersAtom, () => kept)
    })
    .catch(err => log($, `persist: ${String(err)}`))

  return persisted
}

/** A new conversation: nothing told or answered yet. `isFresh` where it has had no prompt, so all of it is lean-gate's to shape. */
async function startConversation($: Engine, id: string, isFresh: boolean): Promise<void> {
  answers = { session: id, byAsk: {}, isFresh }
  held = new Map()
  pending = []
  asked = new Map()
  isDirty = true
  await persist($)
}

/** What this conversation was told and answered before a reload; one new to lean-gate v0.2 starts empty. */
async function restore($: Engine): Promise<void> {
  const id = await $.session.id()
  const kept = await read($, answersAtom)
  if (kept === null || kept.session !== id) return startConversation($, id, (await $.session.turns()) === 0)
  answers = kept
  held = new Map(Object.entries(await read($, heldAtom)).map(([key, byId]) => [key, new Map(Object.entries(byId))]))
  pending = [...(await read($, pendingAtom))]
}

/** Whether lean-gate shaped this conversation from its start: only then may it leave out a hook context or move a built-in tool. */
const isFresh = (): boolean => answers?.isFresh === true && !isLate()

/**
 * The answer to one ask: the one this conversation gave it before, where a reload asks again, else `fresh`,
 * kept. `ask` names what was asked: an attachment's type and text, a tool's name.
 */
const settle = (ask: string, fresh: Answer): Answer => {
  const n = asked.get(ask) ?? 0
  asked.set(ask, n + 1)
  if (answers === null) return fresh
  const given = answers.byAsk[ask] ?? []
  const before = given[n]
  if (before !== undefined) return before
  if (given.length === n) {
    answers.byAsk[ask] = [...given, fresh]
    isDirty = true
  }

  return fresh
}

/** An attachment's answer: `text` the first time this text is asked in the conversation, what was answered before after a reload. */
async function reply(
  $: Engine,
  type: string,
  shown: { text: string | null },
  text: string | null,
): Promise<{ text: string | null }> {
  if (shown.text === null) return shown
  const answer = settle(`${type}:${fingerprint(shown.text)}`, text === shown.text ? 'as-given' : { text })
  await persist($)

  return answer !== 'as-given' && 'text' in answer ? { text: answer.text } : shown
}

async function readJson($: Engine, path: string): Promise<unknown> {
  try {
    return JSON.parse(await $.fs.read(path)) as unknown
  } catch {
    return undefined
  }
}

/** The installed classic plugins with hooks of their own, by the events they answer; and the events settings hooks answer. */
async function readOwners($: Engine): Promise<{ plugins: HookOwner[]; settingsEvents: Set<string> }> {
  const config = await configDir($)
  const installed = (await readJson($, `${config}/plugins/installed_plugins.json`)) as
    | { plugins?: Record<string, { installPath?: unknown }[]> }
    | undefined
  const plugins: HookOwner[] = []
  for (const [id, installs] of Object.entries(installed?.plugins ?? {})) {
    const plugin = id.split('@')[0] ?? id
    const events = new Set<string>()
    for (const install of Array.isArray(installs) ? installs : []) {
      if (typeof install?.installPath !== 'string') continue
      const root = slash(install.installPath)
      for (const event of hookEvents(await readJson($, `${root}/hooks/hooks.json`))) events.add(event)
      const inline = ((await readJson($, `${root}/.claude-plugin/plugin.json`)) as { hooks?: unknown } | undefined)?.hooks
      for (const ref of Array.isArray(inline) ? inline : [inline]) {
        const hooks = typeof ref === 'string' ? await readJson($, `${root}/${ref.replace(/^\.\//, '')}`) : ref
        for (const event of hookEvents(hooks)) events.add(event)
      }
    }
    if (plugin !== SELF && events.size > 0) plugins.push({ plugin, events: [...events] })
  }
  const settingsEvents = new Set(hookEvents(await $.settings.read({ key: 'hooks' }).catch(() => undefined)))

  return { plugins, settingsEvents }
}

function ensureOwners($: Engine): Promise<{ plugins: HookOwner[]; settingsEvents: Set<string> }> {
  owners ??= readOwners($).catch(err => {
    log($, `owners: ${String(err)}`)

    return { plugins: [], settingsEvents: new Set<string>() }
  })

  return owners
}

/** Reads the on-list once; until it is read, the defaults stand. */
async function ensureLoaded($: Engine): Promise<void> {
  loading ??= load($).catch(err => {
    loading = null
    log($, `load: ${String(err)}`)
  })
  await loading
}

async function readCommands($: Engine): Promise<{ name: string; description: string; source: string; plugin?: string }[]> {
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
    items: { skills: new Set(), tools: new Set(), agents: new Set(), mods: new Set(), hooks: new Set() },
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
  if (texts.get(id) === text) return
  texts.set(id, text)
  held.set(key, texts)
  isDirty = true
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
async function saveMode($: Engine, id: string, mode: Mode): Promise<void> {
  const modes = { ...parseModes(await $.store.get('modes')), [id]: mode }
  const newest = Object.entries(modes)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 200)
  await $.store.set('modes', Object.fromEntries(newest))
}

/** Whether lean-gate joined this session after its first prompt: decided once per session, then kept. */
async function decideMode($: Engine): Promise<void> {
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

const stateOf = (key: string): Where => effective(onList, repoRoot, key)

const buildView = (): GateView => {
  const rows: GroupRow[] = [...groups.values()]
    .map(g => ({
      key: g.key,
      label: labelOf(g),
      kind: kindOf(g.key),
      // Before the listing, the command list's count; after it, the listing's own (it names synced skills right).
      skills: hasListed ? [...g.chars.keys()].filter(id => id.startsWith('skills:')).length : g.items.skills.size,
      tools: kindOf(g.key) === 'trim' ? g.items.tools.size : [...g.items.tools].filter(item => item.startsWith('mcp__')).length,
      agents: g.items.agents.size,
      mods: g.items.mods.size,
      hooks: g.items.hooks.size,
      chars: [...g.chars].reduce((sum, [id, n]) => (hasListed && id === SNAPSHOT ? sum : sum + n), 0),
      state: stateOf(g.key),
    }))
  if (!hasListed) {
    for (const row of lastRows) {
      if (groups.has(row.key)) continue
      rows.push({ ...row, kind: kindOf(row.key), skills: 0, tools: 0, agents: 0, mods: 0, hooks: 0, state: stateOf(row.key) })
    }
  }
  rows.sort((a, b) => b.chars - a.chars || a.key.localeCompare(b.key))
  // A trim row is not something kept out: what it saves counts only while it is on.
  const off = rows.filter(row => row.kind !== 'trim' && !isOnState(row.state))
  const trims = [...(groups.get(TRIM_GROUP)?.chars ?? [])].filter(([id]) => id.startsWith('tools:') && isTrimOn(onList, repoRoot, id.slice('tools:'.length)))

  return {
    repoRoot,
    groups: rows,
    offCount: off.length,
    offChars: off.reduce((sum, row) => sum + row.chars, 0),
    trimmed: trims.length,
    trimmedChars: trims.reduce((sum, [, n]) => sum + n, 0),
    lateLoads: lateLoads.filter(load => !isFront(load.tool)),
    isEstimate: !hasListed && ([...groups.values()].some(g => g.chars.has(SNAPSHOT)) || lastRows.some(row => !groups.has(row.key))),
    isLate: isLate(),
  }
}

// The engine puts the plugin's name in front of a status entry.
const statusOf = (view: GateView): string | undefined =>
  view.offCount === 0
    ? undefined
    : view.isLate
      ? `${view.offCount} off · prompt trimmed from next session`
      : view.offChars + view.trimmedChars === 0
        ? `${view.offCount} off`
        : `${view.offCount} off · ~${tokens(view.offChars + view.trimmedChars)} tok kept out`

/** The one-time toast naming what lean-gate hid that it never named before, and how to turn it on. */
const hiddenTip = (rows: readonly GroupRow[]): string => {
  const names = rows.slice(0, 3).map(row => row.label).join(', ')
  const more = rows.length > 3 ? ` and ${rows.length - 3} more` : ''

  return `lean-gate hid ${names}${more}: off until you turn it on. /lean on ${rows[0]?.key ?? '<group>'} all turns one on everywhere; /lean shows them all.`
}

/** Says once what lean-gate hid that it never named before: a group off by default, or off everywhere. */
async function tellHidden($: Engine, view: GateView): Promise<void> {
  if (isHiddenTold) return
  const stored: unknown = await $.store.get('toldHidden')
  const told = new Set(Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : [])
  const fresh = view.groups.filter(row => row.kind !== 'tool' && row.kind !== 'trim' && row.state === 'off' && !told.has(row.key))
  if (fresh.length === 0) return
  isHiddenTold = true
  await $.store.set('toldHidden', [...told, ...fresh.map(row => row.key)].slice(-500))
  $.ui.toast(hiddenTip(fresh), { timeoutMs: 12_000 })
}

async function refreshView($: Engine): Promise<void> {
  isViewQueued = false
  const view = buildView()
  await update($, viewAtom, () => view)
  status($, ctx, statusOf(view))
  if (hasListed && view.groups.some(row => row.chars > 0)) {
    await $.store.set(snapshotKey(), view.groups.map(row => ({ key: row.key, label: row.label, chars: row.chars })))
  }
  await tellHidden($, view).catch(err => log($, `hidden: ${String(err)}`))
}

function queueView($: Engine): void {
  if (isViewQueued) return
  isViewQueued = true
  $.clock.after(250, () => void guard($, ctx, 'view', () => refreshView($)))
}

/** The built-in tools this session has, by name, and those of them lean-gate defers here. */
const builtins = new Set<string>()

const deferredBuiltins = (): string[] => [...builtins].filter(name => name !== 'ToolSearch' && !isOnState(stateOf(`tool:${name}`)))

/** A built-in tool with a heavy description, or one deferred somewhere, becomes a row of its own: `tool:<name>`. */
const noteBuiltin = (name: string, chars: number): void => {
  builtins.add(name)
  const key = `tool:${name}`
  if (name === 'ToolSearch' || (chars < HEAVY_TOOL_CHARS && stateOf(key) === 'global')) return
  note(key, 'tools', name, chars, `${name} (built-in tool)`)
}

/** Whether a tool is in front from a session's start by the on-list: a built-in not deferred, an MCP tool put in front. */
const isFront = (tool: string): boolean => hasOnWord(onList, repoRoot, `tool:${tool}`)

/** The trimmed description of a built-in lean-gate has a trim for, counted into the trim row; null where no cut applies. */
function trimOf($: Engine, tool: string, description: string): string | null {
  const cuts = TRIMS[tool]
  if (cuts === undefined) return null
  const trimmed = applyCuts(description, cuts, fingerprint)
  if (trimmed.missed.length > 0) log($, `trim ${tool}: ${trimmed.missed.length} of ${cuts.length} cuts left out (text changed)`)
  if (trimmed.applied === 0) return null
  note(TRIM_GROUP, 'tools', tool, description.length - trimmed.text.length)

  return trimmed.text
}

/** A describe answer applied to what the engine described. */
const described$ = (described: { description: string; isDeferred?: boolean }, answer: Answer): { description: string; isDeferred?: boolean } => {
  if (answer === 'as-given' || 'text' in answer) return described

  return {
    ...described,
    ...(answer.isDeferred === undefined ? {} : { isDeferred: answer.isDeferred }),
    ...(answer.description === undefined ? {} : { description: answer.description }),
  }
}

/** The tools connected now: the heavy built-ins, the MCP tools by group, and their servers' names. */
async function learnTools($: Engine): Promise<void> {
  for (const t of await $.tool.list()) {
    if (!t.mcp) noteBuiltin(t.name, t.description.length)
    const server = t.mcp ? serverOf(t.name) : null
    if (server === null) continue
    learnServer(server)
    const group = mcpGroup(server, providers.get(server))
    if (group !== null) groupOf(group).items.tools.add(t.name)
  }
}

/** What the gate knows before the first request: the commands and MCP tools, and last session's figures. */
async function survey($: Engine): Promise<void> {
  for (const c of await readCommands($)) {
    const group = c.source === 'builtin' || c.plugin === SELF ? null : skillGroup(c.name, commands.get(c.name))
    if (group !== null) groupOf(group).items.skills.add(c.name)
  }
  await learnTools($)
  lateLoads = mergeLate(await $.store.get(lateKey()), [], await $.clock.now())
  toldLate = new Set()
  const last = await $.store.get(snapshotKey())
  lastRows = []
  if (Array.isArray(last)) {
    for (const row of last as { key?: unknown; label?: unknown; chars?: unknown }[]) {
      if (typeof row.key !== 'string' || typeof row.chars !== 'number') continue
      // Only groups this session has: an extension removed since is not brought back. The rest the view shows
      // as last session's until the first listing, so the count does not jump when the listing names them.
      const g = groups.get(row.key)
      if (g === undefined) {
        lastRows.push({ key: row.key, label: typeof row.label === 'string' ? row.label : groupLabel(row.key), chars: row.chars })
        continue
      }
      if (typeof row.label === 'string' && row.label !== groupLabel(row.key)) g.label ??= row.label
      if (g.chars.size === 0) g.chars.set(SNAPSHOT, row.chars)
    }
  }
}

async function start($: Engine): Promise<void> {
  await $.command.register({
    name: 'lean',
    description: 'Lean gate: what this session may use (MCP servers, skills, agents, mods)',
    argumentHint: '[on | off | defer | front <group> [all] | trim | untrim [<tool>] [all] | list | audit]',
  })
  await survey($)
  await refreshView($)
}

export const DEMO_IDS = ['band', 'audit'] as const
// Sample figures for the demo band: drawn by the real band code through the real summary().
const DEMO_VIEW: GateView = {
  repoRoot: null,
  groups: [{ key: 'demo', label: 'demo', kind: 'mcp', skills: 0, tools: 0, agents: 0, mods: 0, hooks: 0, chars: 32_800, state: 'off' }],
  offCount: 5,
  offChars: 32_800,
  isEstimate: false,
  isLate: false,
  trimmed: 0,
  trimmedChars: 0,
  lateLoads: [],
}

/** `/lean demo <id>`: fires a surface through its real drawing code with sample figures; changes no real state. */
async function demo($: Engine, id: string): Promise<string> {
  if (id === 'off') {
    await update($, demoBandAtom, () => false)

    return 'demo cleared.'
  }
  if (id === 'band') {
    await update($, demoBandAtom, () => true)

    return 'demo: the session-open band is up (Hide or /lean demo off clears it).'
  }
  if (id === 'audit') return demoAudit($)

  return `demo ids: ${DEMO_IDS.join(', ')}. /lean demo off clears.`
}

const frontCommand = (tool: string): string => `/lean front ${tool}`

/** The toast after a late load: what it rewrote, and the command that keeps the tool in front from a session's start. */
const lateTip = (tools: readonly string[], tokens: number): string => {
  const names = tools.length <= 3 ? tools.join(', ') : `${tools.slice(0, 3).join(', ')} and ${tools.length - 3} more`

  return `${names} loaded late at ~${tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : tokens} tokens of context: the prompt cache is rewritten from the tool list on. If sessions here use ${tools.length === 1 ? 'it' : 'them'}, ${frontCommand(tools[0] ?? '')} here has it in front from the start.`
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

const SAID: Record<Where, string> = { global: 'everywhere', repo: 'in this repo', off: 'everywhere', 'off-repo': 'in this repo' }

async function setState($: Engine, key: string, where: Where): Promise<string> {
  await ensureLoaded($)
  if ((where === 'repo' || where === 'off-repo') && repoRoot === null) return 'No repository here; add all to say everywhere.'
  const wasOn = isOnState(stateOf(key))
  // Another session may have changed the stored list since this one loaded it. The change goes onto the stored
  // list as it stands now, so it does not undo theirs; this session keeps its own view plus this one change.
  const stored = parseOnList(await $.store.get('on')) ?? onList
  await $.store.set('on', withKey(stored, key, where, repoRoot))
  onList = withKey(onList, key, where, repoRoot)
  enabled = enabledKeys(onList, repoRoot)
  const isOn = isOnState(stateOf(key))
  const kind = kindOf(key)
  if (isOn !== wasOn && kind !== 'mod' && kind !== 'tool' && kind !== 'trim') {
    pending = [...pending.filter(p => p.key !== key), { key, isOn }]
    isDirty = true
    await persist($)
  }
  await refreshView($)
  const label = labelFor(key)
  const word = kind === 'tool' ? (isOnState(where) ? 'in front' : 'deferred') : isOnState(where) ? 'on' : 'off'
  const when =
    kind === 'mod'
      ? ' It changes after /reload-plugins.'
      : kind === 'tool' || kind === 'trim'
        ? ' From the next session: the tool list already sent stays, so the prompt cache holds.'
        : isOn !== wasOn
          ? ' The model hears on your next prompt.'
          : ''

  // The engine names the plugin in front of a command's output: no prefix of our own.
  return `${label} ${word} ${SAID[where]}.${when}`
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

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

const counts = (row: GroupRow): string =>
  [
    row.skills > 0 ? plural(row.skills, 'skill') : '',
    row.tools > 0 ? plural(row.tools, 'tool') : '',
    row.agents > 0 ? plural(row.agents, 'agent') : '',
    row.mods > 0 ? 'mod' : '',
    row.hooks > 0 ? 'hook context' : '',
  ]
    .filter(Boolean)
    .join(', ') || (row.kind === 'tool' ? '' : hasListed ? 'seen' : 'last session')

const STATE_WORDS: Record<Where, [string, string, string]> = {
  global: ['on', 'front', 'trimmed'],
  repo: ['on here', 'front here', 'trimmed here'],
  off: ['off', 'deferred', 'full'],
  'off-repo': ['off here', 'deferred here', 'full here'],
}

const stateWord = (row: GroupRow): string => STATE_WORDS[row.state][row.kind === 'tool' ? 1 : row.kind === 'trim' ? 2 : 0]

/** `12 extensions off`, with deferred built-in tools named apart: they are tools of the engine's, not extensions. */
const offWords = (view: GateView): string => {
  const deferred = view.groups.filter(row => row.kind === 'tool' && !isOnState(row.state)).length
  const extensions = view.offCount - deferred

  return [
    extensions > 0 || (deferred === 0 && view.trimmed === 0) ? `${plural(extensions, 'extension')} off` : '',
    deferred > 0 ? `${plural(deferred, 'built-in tool')} deferred` : '',
    view.trimmed > 0 ? `${plural(view.trimmed, 'description')} trimmed` : '',
  ]
    .filter(Boolean)
    .join(', ')
}

const summary = (view: GateView): string =>
  view.groups.length === 0
    ? 'extensions stay off until you turn them on'
    : view.isLate
      ? `${offWords(view)}: refused now, out of the prompt from the next session`
      : view.offChars + view.trimmedChars === 0
        ? offWords(view)
        : `${offWords(view)}, about ${tokens(view.offChars + view.trimmedChars)} tokens a call kept out${view.isEstimate ? ' (last session)' : ''}`

const listText = (): string => {
  const view = buildView()

  return [
    `${summary(view)}.`,
    ...view.groups.map(row => `${stateWord(row).padEnd(13)} ${row.key}  ${counts(row) || 'built-in tool'}  ~${tokens(row.chars)}`),
    'On: /lean on <group> (this repo) or /lean on <group> all (everywhere). Off: /lean off <group> [all]. A heavy built-in tool: /lean defer <tool> [all], /lean front <tool> [all] (an MCP tool too: in front from the start). Shorter built-in descriptions: /lean trim [<tool>] [all], /lean untrim [<tool>] [all].',
  ].join('\n')
}

async function openPane($: Engine): Promise<string> {
  // Inline above the prompt the pane opens a third of the screen tall unless asked: ask for every row.
  const opened = await $.ui.open({ id: PANE, title: 'Lean gate', rows: buildView().groups.length + 11 })

  return opened.isPlaced ? 'pane opened.' : listText()
}

function pressSet($: Engine, key: string, where: Where): void {
  setState($, key, where).then(
    text => $.ui.toast(text, { timeoutMs: 6000 }),
    err => log($, `set ${key}: ${String(err)}`),
  )
}

/**
 * lean-gate's offer to tare's ranked band (shared/band.ts): shown from when the session's engine starts until the
 * second prompt (in a terminal that is before the first prompt, but the desktop app starts the engine only with the
 * first); the status entry stays after. Undefined when there is nothing to show, so a lower offer draws.
 */
export async function band($: Engine, e: RenderInput<'AbovePrompt'>) {
  const isDemo = await read($, demoBandAtom)
  const view = isDemo ? DEMO_VIEW : await read($, viewAtom)
  const isQuiet = !isDemo && (e.props.hasSurvey || (await read($, bandHiddenAtom)) || (await read($, turnsAtom)) >= 2)
  if (view === null || isQuiet) return undefined
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1}>
        <Text color="suggestion" wrap="wrap">
          lean-gate: {summary(view)}.{isDemo ? ' (demo)' : ''}
        </Text>
        <Button
          key="lean-manage"
          label="Manage"
          plain
          onPress={() => openPane($).then(text => (text === 'pane opened.' ? undefined : $.ui.toast(text)))}
        />
        <Button
          key="lean-hide"
          label="Hide"
          plain
          dimColor
          onPress={() =>
            isDemo
              ? update($, demoBandAtom, () => false).then(() => $.ui.toast('demo: Hide would hide the band for this session'))
              : update($, bandHiddenAtom, () => true)
          }
        />
      </Box>
      {view.lateLoads.length > 0 && (
        <Text dimColor wrap="wrap">
          lean-gate: sessions here loaded {view.lateLoads.slice(0, 3).map(load => load.tool).join(', ')}
          {view.lateLoads.length > 3 ? ` and ${view.lateLoads.length - 3} more` : ''} late through ToolSearch, which
          rewrites the cache from the tool list on. Turn on early what a session will load:{' '}
          {frontCommand(view.lateLoads[0]?.tool ?? '')} here puts it in front from the start.
        </Text>
      )}
    </Box>
  )
}

const TOOL_UNCHECKED = 'lean-gate could not check this tool, so it refused it.'
const SKILL_UNCHECKED = 'lean-gate could not check this skill, so it refused it.'

/** What `/lean` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerLean($: Engine, e: { args: string }) {
  await ensureLoaded($)
  const [typed = '', raw = '', scope = ''] = e.args.trim().split(/\s+/)
  if (typed === 'demo') return { text: await demo($, raw) }
  // The instruction-file audit: reads files, changes none, costs no tokens.
  if (typed === 'audit') return { text: await runAudit($).catch((err: unknown) => `audit failed: ${String(err)}`) }
  // `defer` and `front` read better for a built-in tool; they are `off` and `on`.
  const sub = typed === 'defer' || typed === 'untrim' ? 'off' : typed === 'front' || typed === 'trim' ? 'on' : typed
  if (typed === 'trim' || typed === 'untrim') {
    // `/lean trim`, `/lean trim all`: every trim; `/lean trim PowerShell [all]`: one.
    const tool = raw === '' || /^(all|everywhere|global|builtins)$/.test(raw) ? null : Object.keys(TRIMS).find(name => name.toLowerCase() === raw.toLowerCase())
    if (tool === undefined) return { text: `No trim for "${raw}". Trims: ${Object.keys(TRIMS).join(', ')}.` }
    const isEverywhere = /^(all|everywhere|global)$/.test(tool === null ? raw : scope) || repoRoot === null
    const key = tool === null ? TRIM_GROUP : `trim:${tool}`

    return { text: await setState($, key, sub === 'off' ? (isEverywhere ? 'off' : 'off-repo') : isEverywhere ? 'global' : 'repo') }
  }
  if (sub === 'on' || sub === 'off') {
    const key = resolveKey(raw) ?? (typed === 'defer' || typed === 'front' ? resolveKey(`tool:${raw}`) : null)
    if (key === null) return { text: `No group matches "${raw}". /lean list names them.` }
    const isEverywhere = /^(all|everywhere|global)$/.test(scope) || repoRoot === null
    const where: Where = sub === 'off' ? (isEverywhere ? 'off' : 'off-repo') : isEverywhere ? 'global' : 'repo'

    return { text: await setState($, key, where) }
  }
  if (sub === 'list') return { text: listText() }

  return { text: await openPane($) }
}

export const register: Feature = (on, _options, featureCtx) => {
  ctx = featureCtx
  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    try {
      // A fresh load (a reload too): read the on-list and this conversation's answers again from the store and $.state.
      loading = null
      asked = new Map()
      await ensureLoaded($)
      await decideMode($).catch(err => log($, `mode: ${String(err)}`))
      await start($)
    } catch (err) {
      log($, `start: ${String(err)}`)
    }

    return started
  })

  on('turn.start', {}, async ($, e, next) => {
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
        await startConversation($, id, true)
        queueView($)
      }
    } catch (err) {
      log($, `turn: ${String(err)}`)
    }

    return next(e)
  })

  // Mods: a hooks module that is off never joins. Only modules loading after this one are judged; tare's own is
  // never one (its features follow its level).
  on('plugin.register', {}, async ($, e, next) => {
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
    const isAllowedHere = isAllowed(enabled, group)
    // On, and put in front by its own `tool:` key: loaded from the start, so no late ToolSearch load rewrites the cache.
    const fresh: Answer =
      isAllowedHere && isDeferred && e.isDeferred === true && isFresh() && isFront(e.tool)
        ? { isDeferred: false }
        : isAllowedHere || isDeferred || isLate()
          ? 'as-given'
          : { isDeferred: true }
    const answer = settle(`describe:${e.tool}:${e.isDeferred === true ? 'deferred' : 'front'}`, fresh)
    await persist($)

    return described$(described, answer)
  }).catch(($, e, next) => next(e))

  // Built-in tools: a heavy one stays in front unless deferred, and a verbose one's description is trimmed where
  // its trim is on, here or everywhere, from a session's start.
  on('tool.describe', { tool: /^(?!mcp__)/ }, async ($, e, next) => {
    const described = await next(e)
    if (e.provider.plugin !== 'engine' || e.tool === 'ToolSearch') return described
    const isEngineDeferred = e.isDeferred === true || described.isDeferred === true
    if (isEngineDeferred && TRIMS[e.tool] === undefined) {
      await ensureLoaded($)
      if (!isFront(e.tool)) return described
    }
    await ensureLoaded($)
    const key = `tool:${e.tool}`
    if (!isEngineDeferred) noteBuiltin(e.tool, described.description.length)
    const trimmed = trimOf($, e.tool, described.description)
    if (groups.has(key) || trimmed !== null) queueView($)
    const isDeferring = !isEngineDeferred && isFresh() && !isOnState(stateOf(key))
    // One the engine defers itself, fronted on purpose: loaded from the start, so no late ToolSearch load rewrites the cache.
    const isFronting = isEngineDeferred && isFresh() && isFront(e.tool)
    const isTrimming = trimmed !== null && isFresh() && isTrimOn(onList, repoRoot, e.tool)
    const placed = isDeferring ? { isDeferred: true } : isFronting ? { isDeferred: false } : {}
    const fresh: Answer =
      isDeferring || isFronting || isTrimming
        ? { ...placed, ...(isTrimming && trimmed !== null ? { description: trimmed } : {}) }
        : 'as-given'
    const answer = settle(`describe:${e.tool}`, fresh)
    await persist($)

    return described$(described, answer)
  }).catch(($, e, next) => next(e))

  // A tool loaded late through ToolSearch rewrites the prompt cache from the tool list on: at a big context, say once
  // what it cost and how to have it in front from the start next time, and keep it for the band of the next session here.
  on('tool.call', { tool: 'ToolSearch' }, async ($, e, next) => {
    const called = await next(e)
    if (e.agentId !== undefined || called.deny !== undefined || called.isError === true) return called
    try {
      const matches = called.result.matches.filter(name => !toldLate.has(name) && !isFront(name))
      const tokens = (await $.session.usage()).context.tokens ?? 0
      if (matches.length > 0 && tokens >= LATE_TIP_TOKENS) {
        for (const name of matches) toldLate.add(name)
        await ensureLoaded($)
        const at = await $.clock.now()
        lateLoads = mergeLate(await $.store.get(lateKey()), matches.map(tool => ({ tool, tokens, at })), at)
        await $.store.set(lateKey(), lateLoads)
        $.ui.toast(lateTip(matches, tokens), { timeoutMs: 10_000 })
      }
    } catch (err) {
      log($, `late load: ${String(err)}`)
    }

    return called
  }).catch(($, e, next) => next(e))

  // The two gates refuse a check that throws in their own body, before `next`: with usage-meter on, its tool.call
  // observer registers first, so a throw here is answered by its `.catch` (the call goes on), never by these
  // (README section 7). The `.catch` stays for what a body cannot catch, while lean-gate's hook is outermost.
  on('tool.call', { tool: /^mcp__/ }, async ($, e, next) => {
    let refusal: string | undefined
    try {
      const server = serverOf(e.tool)
      const group = server === null ? null : mcpGroup(server, providers.get(server))
      await ensureLoaded($)
      if (!isAllowed(enabled, group)) refusal = offNote(group ?? '')
    } catch (err) {
      log($, `tool check: ${String(err)}`)
      refusal = TOOL_UNCHECKED
    }

    return refusal === undefined ? next(e) : { deny: refusal }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: TOOL_UNCHECKED }))

  // Skills: the model's Skill call for an off skill is refused; a person's own /name still runs. tare's fleet skills
  // follow the fleet-skills feature instead (fleet.ts). A call naming no skill is refused as unchecked.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    let refusal: string | undefined
    try {
      const skill: unknown = e.skill
      if (typeof skill !== 'string' || skill === '') refusal = SKILL_UNCHECKED
      else if (isFleetSkillHidden(skill, ctx.isOn)) refusal = fleetOffNote(skill, ctx.level)
      else {
        await ensureLoaded($)
        const group = skillGroup(skill, commands.get(skill))
        if (!isAllowed(enabled, group, `skill:${skill}`)) refusal = offNote(group ?? '')
      }
    } catch (err) {
      log($, `skill check: ${String(err)}`)
      refusal = SKILL_UNCHECKED
    }

    return refusal === undefined ? next(e) : { deny: refusal }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: SKILL_UNCHECKED }))

  // Agents: an off type is neither listed nor dispatched.
  on('agent.offer', {}, async ($, e, next) => {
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
      if (isFleetSkillHidden(name, ctx.isOn)) return false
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

    return reply($, e.type, shown, isLate() ? shown.text : filtered.text)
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
    // The engine names only the tools it deferred itself: a loop's first notice names the built-ins lean-gate moved.
    const told = `told-deferred:${e.agentId ?? 'main'}`
    const isFirst = answers !== null && answers.byAsk[told] === undefined
    if (answers !== null && isFirst) {
      answers.byAsk[told] = ['as-given']
      isDirty = true
    }
    const text = isLate() ? shown.text : filtered.text

    return reply($, e.type, shown, isFirst && isFresh() ? withDeferredNames(text, deferredBuiltins()) : text)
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

    return reply($, e.type, shown, isLate() ? shown.text : filtered.text)
  }).catch(($, e, next) => next(e))

  // A classic plugin's hook context (its SessionStart text, a per-prompt reminder) goes with its plugin's group.
  on('prompt.attachment', { type: /^hook_(additional_context|success)$/ }, async ($, e, next) => {
    const shown = await next(e)
    if (shown.text === null || e.origin.kind !== 'hook') return shown
    await ensureLoaded($)
    const { event } = e.origin
    const { plugins, settingsEvents } = await ensureOwners($)
    const owner = hookOwner(shown.text, event, plugins, settingsEvents.has(event))
    const group = owner === null ? null : `plugin:${owner}`
    if (group === null) return reply($, e.type, shown, shown.text)
    note(group, 'hooks', `hook:${event}`, shown.text.length)
    queueView($)
    const isOff = !isAllowed(enabled, group)
    if (isOff) hold(group, `hook:${event}`, `Its ${event} hook context:\n${shown.text}`)

    return reply($, e.type, shown, isOff && isFresh() ? null : shown.text)
  }).catch(($, e, next) => next(e))

  // What changed mid-session is said beside the next prompt: the cached prompt stays as it is.
  on('prompt.submit', {}, async ($, e, next) => {
    if (e.command !== undefined) return next(e)
    await ensureLoaded($)
    if (pending.length === 0 && !isLateUntold) return next(e)
    const texts = [...(isLateUntold ? [lateAnnouncement()] : []), ...(pending.length > 0 ? [announcement()] : [])]
    pending = []
    isDirty = true
    await persist($)
    if (isLateUntold && sessionId !== null) {
      isLateUntold = false
      await saveMode($, sessionId, { late: true, told: true, at: await $.clock.now() })
    }

    return next({ ...e, context: [...(e.context ?? []), ...texts] })
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'lean' }, async ($, e) => answerLean($, e))


  registerAuditPane(on)

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const view = (await read($, viewAtom)) ?? buildView()

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text weight="bold" wrap="wrap">
            {summary(view)}.
          </Text>
          <Text dimColor wrap="wrap">
            Off until turned on: MCP servers, skills, hook contexts, agents and mods from plugins and claude.ai; tare's
            own features follow its level (/tare). Built-in
            tools stay in front unless deferred; their descriptions stay whole unless trimmed. {view.repoRoot === null ? 'No repository here.' : `Here: ${view.repoRoot}`}
          </Text>
        </Box>
        <Box flexDirection="column">
          {view.groups.map(row => {
            const [onWord, offWord] = row.kind === 'tool' ? ['Front', 'Defer'] : row.kind === 'trim' ? ['Trim', 'Full'] : ['On', 'Off']
            const isOn = isOnState(row.state)
            const hasRepo = view.repoRoot !== null

            return (
              <Box key={`row-${row.key}`} flexDirection="row" gap={1}>
                <Text color={isOn ? 'success' : 'inactive'} wrap="truncate">
                  {[stateWord(row), row.label, counts(row), `~${tokens(row.chars)}`].filter(Boolean).join(' · ')}
                </Text>
                {!isOn && hasRepo && (
                  <Button key={`here-${row.key}`} label={`${onWord} here`} plain onPress={() => pressSet($, row.key, 'repo')} />
                )}
                {row.state !== 'global' && (
                  <Button key={`all-${row.key}`} label={`${onWord} everywhere`} plain onPress={() => pressSet($, row.key, 'global')} />
                )}
                {isOn && hasRepo && (
                  <Button key={`offhere-${row.key}`} label={`${offWord} here`} plain dimColor onPress={() => pressSet($, row.key, 'off-repo')} />
                )}
                {row.state !== 'off' && (
                  <Button key={`off-${row.key}`} label={`${offWord} everywhere`} plain dimColor onPress={() => pressSet($, row.key, 'off')} />
                )}
              </Box>
            )
          })}
        </Box>
        <Text dimColor wrap="wrap">
          Turning something on mid-session keeps the prompt cache: the model is told beside your next prompt and loads
          tools through ToolSearch. A mod changes after /reload-plugins, a built-in tool from the next session.
          {view.isLate
            ? ' lean-gate joined this session after it began, so the listings already sent stay as they are (a rewrite would rebuild the whole prompt cache); what is off is refused.'
            : ''}
        </Text>
        <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
      </Box>
    )
  })
}
