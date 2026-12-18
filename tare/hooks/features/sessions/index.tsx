// sessions: each session keeps a small presence file of its own (shared/peers.ts reads the others'); /sessions lists
// the live ones and the recent ones with how to resume each. Prompt text is kept only while sessionsPrompts is on.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { VERSION } from '../../catalog'
import { DEMO_TAG, demoHelp, parseDemo } from '../../shared/demo'
import type { Feature } from '../../shared/feature'
import { guard } from '../../shared/guard'
import type { Who } from '../../shared/guard'
import { forgetPeers, onPublish, peersDir, published, readPeers } from '../../shared/peers'
import type { Peer } from '../../shared/peers'
import { slash } from '../../shared/slash'
import { S } from '../usage-meter/live'
import type { State as MeterState } from '../usage-meter/state'
import { LABEL_CHARS, cut, freshPeer, monthOf, paneRows, parseRev, sampleView, viewOf, viewText } from './presence'
import type { CacheInfo } from './presence'
import { liveRows } from './rows'
import type { SessionsView } from './state'

type Engine = EngineInterface
type Config = { prompts: boolean; sayChars: number }

const PANE = 'sessions'
const HEARTBEAT_MS = 2 * 60_000
const WRITE_MS = 15_000
const PEOPLE = new Set(['composer', 'bridge', 'sdk'])
const FALLBACK = 'lanes'

// What the meter publishes of this session and the others: their caches, for the pane's order of urgency (empty with the meter off).
const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as MeterState['ledger'])
const monthAtom = atom({ plugin: 'tare', key: 'month' } as const, null as MeterState['month'])
const viewAtom = atom({ plugin: 'tare', key: 'sessionsView' } as const, null as SessionsView | null)
// Sample rows for /sessions demo pane: the pane shows them in place of the real ones until Close or demo off.
const demoAtom = atom({ plugin: 'tare', key: 'sessionsDemo' } as const, null as SessionsView | null)

/** The ids `/sessions demo <id>` shows (tare's /tare check lists them). */
export const DEMO_IDS = ['pane'] as const

// Module state starts over on a reload: the next session.start writes the file afresh.
let cfg: Config = { prompts: false, sayChars: 160 }
let who: Who = 'sessions'
let me: Peer | null = null
export const presenceTree = (): string | null => me?.tree ?? null
let path: string | null = null
let startMonth: string | undefined
let command = 'sessions'
let isDirty = false
let isQueued = false
let isBeating = false

/** Changes this session's record, unless it has ended. */
const change = (fn: (p: Peer) => Peer): void => {
  if (me !== null && me.endedAt === undefined) me = fn(me)
}

async function write($: Engine): Promise<void> {
  if (me === null || path === null) return
  isDirty = false
  await $.fs.write(path, JSON.stringify(me))
}

/** The write goes 15 s after the first change; changes in between ride along. */
function markDirty($: Engine): void {
  isDirty = true
  if (isQueued) return
  isQueued = true
  $.clock.after(WRITE_MS, () => {
    isQueued = false
    if (isDirty) void guard($, who, 'write', () => write($))
  })
}

async function readGit($: Engine, cwd: string): Promise<{ tree: string | null; branch?: string }> {
  try {
    const ran = await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD'], { timeoutMs: 5_000 })
    return ran.exitCode === 0 ? parseRev(ran.stdout) : { tree: null }
  } catch {
    return { tree: null }
  }
}

/** The branch and tree as git has them now; the folder may have moved since start. */
async function refreshGit($: Engine): Promise<void> {
  if (me === null) return
  const cwd = slash(await $.session.cwd().catch(() => me?.cwd ?? ''))
  const git = await readGit($, cwd)
  change(({ branch: _, ...p }) => ({ ...p, cwd, tree: git.tree, ...(git.branch === undefined ? {} : { branch: git.branch }) }))
  markDirty($)
}

async function beat($: Engine): Promise<void> {
  if (me === null || me.endedAt !== undefined) return
  me = { ...me, aliveAt: await $.clock.now() }
  await write($)
}

/** `sessions`, or `lanes` when something other than tare already lists that name. */
async function freeName($: Engine): Promise<string> {
  const rows = (await $.command.list().catch(() => [])) as { name: string; source?: string; plugin?: string }[]
  const taken = rows.some(r => r.name === 'sessions' && (r.plugin === undefined ? ['builtin', 'user', 'project'].includes(r.source ?? '') : r.plugin !== 'tare'))
  return taken ? FALLBACK : 'sessions'
}

async function start($: Engine, cwd: string): Promise<void> {
  const now = await $.clock.now()
  startMonth ??= monthOf(now)
  const id = await $.session.id()
  const repo = await $.session.repo().catch(() => null)
  const git = await readGit($, cwd)
  me = {
    ...freshPeer({ sessionId: id, now, cwd, repo: repo === null ? null : slash(repo.root), version: VERSION }),
    tree: git.tree,
    ...(git.branch === undefined ? {} : { branch: git.branch }),
    pub: { ...published() },
  }
  path = `${await peersDir($)}/${startMonth}/${id}.json`
  isDirty = false
  await write($)
  onPublish(isNow => {
    change(p => ({ ...p, pub: { ...published() } }))
    if (!isNow) return markDirty($)
    // The queued write, if any, finds nothing dirty and does nothing.
    return guard($, who, 'write', () => write($))
  })
  if (!isBeating) {
    isBeating = true
    $.clock.every(HEARTBEAT_MS, () => void guard($, who, 'heartbeat', () => beat($)))
  }
}

async function openPane($: Engine, rows: number): Promise<boolean> {
  return (await $.ui.open({ id: PANE, title: 'Sessions', rows }).catch(() => ({ isPlaced: false }))).isPlaced
}

/** The caches of every session the meter knows: its own ledger, and the other live ledgers of the month view. */
async function cachesOf($: Engine): Promise<(id: string) => CacheInfo | undefined> {
  const l = await read($, ledgerAtom)
  const month = await read($, monthAtom)
  const known = new Map<string, CacheInfo>()
  for (const row of month?.live ?? []) {
    known.set(row.sessionId, { ctx: row.ctx, cacheAt: row.cacheAt ?? row.lastMainAt, ...(row.ttl === undefined ? {} : { ttl: row.ttl }), ...(row.model === undefined ? {} : { model: row.model }) })
  }
  if (l !== null) {
    const ctx = l.engine.ctxTokens ?? l.last.mainCtx
    const cacheAt = l.keeper?.cacheAt ?? l.last.mainAt
    if (ctx !== undefined) known.set(l.sessionId, { ctx, ...(cacheAt === undefined ? {} : { cacheAt }), ...(l.keeper?.ttl === undefined ? {} : { ttl: l.keeper.ttl }), ...(l.last.mainModel === undefined ? {} : { model: l.last.mainModel }) })
  }

  return id => known.get(id)
}

async function load($: Engine): Promise<SessionsView> {
  forgetPeers()
  const view = viewOf(me, await readPeers($, { ended: true }), await $.clock.now(), await cachesOf($), S.prices)
  await update($, viewAtom, () => view)
  return view
}

async function clearDemo($: Engine): Promise<boolean> {
  if ((await read($, demoAtom)) === null) return false
  await update($, demoAtom, () => null)
  await $.ui.close({ id: PANE }).catch(() => undefined)
  return true
}

async function run($: Engine, args: string): Promise<string> {
  const ask = parseDemo(args, DEMO_IDS)
  if (ask !== null) {
    const help = demoHelp(command, DEMO_IDS, ask)
    if (help !== undefined) return help
    if (ask.kind === 'off') return (await clearDemo($)) ? 'demo off: the sample sessions are cleared.' : 'demo off: nothing to clear.'
    const sample = sampleView(await $.clock.now())
    await update($, demoAtom, () => sample)
    return (await openPane($, paneRows(sample)))
      ? `demo pane: the Sessions pane shows sample sessions (Close or /${command} demo off clears it).`
      : 'demo pane: no surface placed the pane here.'
  }
  const view = await load($)
  return (await openPane($, paneRows(view))) ? `${view.live.length} live, ${view.recent.length} recent: in the pane.` : viewText(view)
}

/** What `/sessions` answers, under whichever name got registered. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerSessions($: Engine, e: { args: string }) {
  return { text: await run($, e.args) }
}

export const register: Feature = (on, options, ctx) => {
  who = ctx
  cfg = {
    prompts: options.prompts === true,
    sayChars: typeof options.sayChars === 'number' && Number.isFinite(options.sayChars) ? Math.min(Math.max(Math.round(options.sayChars), 20), 2000) : 160,
  }
  me = null
  path = null
  isDirty = false
  isQueued = false
  isBeating = false

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, ctx, 'command', async () => {
      command = await freeName($)
      await $.command.register({ name: command, description: 'Sessions: the live ones, and the recent ones with how to resume each', argumentHint: '[demo <id>]' })
    })
    await guard($, ctx, 'start', () => start($, slash(e.cwd)))
    return started
  })

  on('prompt.submit', {}, async ($, e, next) => {
    try {
      if (me !== null && PEOPLE.has(e.origin.kind) && e.isMeta !== true && e.command === undefined) {
        const now = await $.clock.now()
        change(p => ({
          ...p,
          lastPromptAt: now,
          lastPrompt: cfg.prompts ? cut(e.text, cfg.sayChars) : '',
          label: p.label !== '' ? p.label : cfg.prompts ? cut(e.text, LABEL_CHARS) : '',
        }))
        markDirty($)
      }
    } catch {
      // presence is never worth a prompt
    }
    return next(e)
  })

  on('turn.start', {}, async ($, e, next) => {
    try {
      if (me !== null && e.agentId === undefined) {
        const now = await $.clock.now()
        change(p => ({ ...p, turn: 'running', turnAt: now }))
        markDirty($)
        $.clock.after(0, () => void guard($, ctx, 'git', () => refreshGit($)))
      }
    } catch {
      // fails open
    }
    return next(e)
  })

  on('turn.complete', {}, async ($, e, next) => {
    const done = await next(e)
    await guard($, ctx, 'turn', async () => {
      if (me === null || e.agentId !== undefined) return
      const now = await $.clock.now()
      change(p => ({ ...p, turn: 'idle', turnAt: now, lastSay: cfg.prompts ? cut(String(e.answer ?? ''), cfg.sayChars) : '' }))
      markDirty($)
    })
    return done
  })

  on('session.measure', {}, async ($, e, next) => {
    try {
      const tokens = e.context.tokens
      if (me !== null && typeof tokens === 'number' && tokens !== me.ctx) {
        change(p => ({ ...p, ctx: tokens }))
        markDirty($)
      }
    } catch {
      // fails open
    }
    return next(e)
  })

  on('session.end', {}, async ($, e, next) => {
    await guard($, ctx, 'end', async () => {
      if (me === null || me.endedAt !== undefined || (e.sessionId !== undefined && e.sessionId !== me.sessionId)) return
      me = { ...me, endedAt: await $.clock.now(), endReason: String(e.reason) }
      await write($)
    })
    return next(e)
  })

  // Both names are hooked; only the one registered answers, so another's /sessions or /lanes passes by.
  on('command.run', { command: 'sessions' }, async ($, e, next) => (command === 'sessions' ? { text: await run($, e.args) } : next(e))).catch(
    () => ({ text: 'the command failed; see the debug log.' }),
  )
  on('command.run', { command: FALLBACK }, async ($, e, next) => (command === FALLBACK ? { text: await run($, e.args) } : next(e))).catch(
    () => ({ text: 'the command failed; see the debug log.' }),
  )

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const sample = await read($, demoAtom)
    const v = sample ?? (await read($, viewAtom))
    const tag = sample === null ? '' : DEMO_TAG
    if (v === null) return <Text dimColor>{`Nothing read yet: /${command} reads the presence files.`}</Text>
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text weight="bold">{`Live (${v.live.length})${tag}`}</Text>
          {await liveRows($, e, v.live, { canHandOff: ctx.isOn('handoff'), canKeep: ctx.isOn('usage-meter'), isSample: sample !== null })}
        </Box>
        {v.notes.length > 0 && (
          <Box flexDirection="column">
            {v.notes.map((n, at) => (
              <Text key={`note-${at}`} color="warning" wrap="wrap">{n}</Text>
            ))}
          </Box>
        )}
        <Box flexDirection="column">
          <Text weight="bold">{`Recent (${v.recent.length})${tag}`}</Text>
          {v.recent.length === 0 && <Text dimColor>None this month or last.</Text>}
          {v.recent.map(r => (
            <Box key={`recent-${r.id}`} flexDirection="column">
              <Text wrap="truncate">{r.line}</Text>
              <Text color="suggestion" wrap="wrap">{r.resume ?? ''}</Text>
              {r.handoff !== undefined && <Text dimColor wrap="truncate">{`handoff: ${r.handoff}`}</Text>}
            </Box>
          ))}
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button
            key="refresh"
            label="Refresh"
            onPress={() => {
              if (sample === null) void guard($, ctx, 'refresh', () => load($))
            }}
          />
          <Button key="close" label="Close" role="dismiss" onPress={() => void (sample === null ? $.ui.close({ id: PANE }) : clearDemo($))} />
        </Box>
      </Box>
    )
  })
}
