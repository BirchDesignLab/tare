// inbox-batcher: for a manager session with lanes, holds peer messages while idle and
// delivers one digest; checks lanes' stop messages against the one-message format.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput, SessionReceiveInput } from 'claude-code'

import { DEMO_TAG, demoWords } from '../../shared/demo'
import type { Ctx, Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { status } from '../../shared/status'
import {
  bandText,
  checkLane,
  contextText,
  digestText,
  dueAt,
  hintText,
  isClean,
  isLaneMessage,
  isUrgent,
  labelOf,
  noteText,
  parseGit,
  statusText,
} from './inbox'
import type { Held, InboxBatcherDemo } from './state'

type Config = { holdMs: number; maxHeld: number; checkSends: boolean }

const num = (v: unknown, def: number, min: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : def)

const configOf = (o: Record<string, unknown>): Config => ({
  holdMs: num(o.holdMinutes, 10, 1) * 60_000,
  maxHeld: Math.round(num(o.maxHeld, 4, 1)),
  checkSends: o.checkSends !== false,
})

const managerAtom = atom({ plugin: 'tare', key: 'manager' } as const, false)
const heldAtom = atom({ plugin: 'tare', key: 'inboxBatcherHeld' } as const, [] as Held[])
// Sample held messages for /inbox demo: the band and the status entry draw from them in place of the real ones.
const demoAtom = atom({ plugin: 'tare', key: 'inboxBatcherDemo' } as const, { band: null, status: null } as InboxBatcherDemo)

const TICK_MS = 15_000
const MANAGERS_KEPT = 50

// Module state starts over on a reload; the mark and what is held live in $.state.
let cfg: Config = configOf({})
let me: Ctx = { plugin: 'tare', feature: 'inbox-batcher', level: 'fleet', isOn: () => false }
let busy = false
let delivering = false
/** A digest in flight: out of the hold, not yet taken by the engine; the store keeps it until it is. */
let inflight: Held[] = []
/** The sender's hint for its next prompt, after a lane message went with a note. */
let hint: string | null = null

async function showStatus($: EngineInterface): Promise<void> {
  const demo = await read($, demoAtom)
  if (demo.status !== null) {
    status($, me, statusText(true, demo.status, cfg.holdMs, await $.clock.now()))
    return
  }
  status($, me, statusText(await read($, managerAtom), await read($, heldAtom), cfg.holdMs, await $.clock.now()))
}

// $.state is the process's: what a manager holds is also kept in the store under its session id, so an exit,
// a crash or a resume does not lose a message the sender was told was taken. Cleared once delivered.
const heldKey = (id: string): string => `inboxBatcherHeld:${id}`

const heldOf = (v: unknown): Held[] =>
  Array.isArray(v) ? v.filter((h): h is Held => typeof h === 'object' && h !== null && typeof h.at === 'number' && typeof h.text === 'string') : []

/** Writes what is held now, and any digest still in flight, to the store (a fresh read each time); nothing to keep deletes the key. Throws if the write fails. */
async function keepHeld($: EngineInterface): Promise<void> {
  const held = [...inflight, ...(await read($, heldAtom))]
  const key = heldKey(await $.session.id())
  if (held.length > 0) await $.store.set(key, held)
  else await $.store.delete(key)
}

// Atom reads are copies, so a held message is found again by its arrival and text, not by identity.
const same = (a: Held, b: Held): boolean => a.at === b.at && a.text === b.text

/** The list without its last entry equal to `item` (the one just added). */
const without = (list: Held[], item: Held): Held[] => {
  const i = list.map(h => same(h, item)).lastIndexOf(true)
  return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)]
}

const managersOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

async function setManager($: EngineInterface, on: boolean): Promise<void> {
  await update($, managerAtom, () => on)
  const id = await $.session.id()
  const rest = managersOf(await $.store.get('managers')).filter(x => x !== id)
  await $.store.set('managers', on ? [...rest, id].slice(-MANAGERS_KEPT) : rest)
}

/** Sends what is held as one prompt; on a refusal the messages go back to the hold. */
async function deliver($: EngineInterface, why: string): Promise<number> {
  const held = await read($, heldAtom)
  if (held.length === 0 || delivering) return 0
  delivering = true
  try {
    const now = await $.clock.now()
    // The store keeps the digest's messages (inflight) until the engine has taken the prompt: a kill before then loses nothing.
    inflight = held
    await update($, heldAtom, () => [])
    await showStatus($)
    log($, me, `digest of ${held.length} (${why})`)
    const r = await $.prompt.submit({ text: digestText(held, now) })
    if ('drop' in r && r.drop !== undefined) throw new Error(`dropped: ${r.drop}`)
  } catch (err) {
    inflight = []
    await update($, heldAtom, now => [...held, ...now])
    await guard($, me, 'keep', () => keepHeld($))
    await showStatus($)
    $.ui.toast(`digest not delivered (${String(err)}); still held.`)
    throw err
  } finally {
    delivering = false
  }
  // Delivered. A store that will not update now is only a stale copy (a restart may repeat the digest), never a reason to hold it again.
  inflight = []
  await guard($, me, 'keep', () => keepHeld($))
  return held.length
}

function deliverLater($: EngineInterface, why: string): void {
  $.clock.after(0, () => void guard($, me, 'deliver', async () => void (await deliver($, why))))
}

async function tick($: EngineInterface): Promise<void> {
  if (busy || !(await read($, managerAtom))) return
  const held = await read($, heldAtom)
  const due = dueAt(held, cfg.holdMs)
  const now = await $.clock.now()
  if (due !== null && now >= due) await deliver($, 'hold time reached')
  else await showStatus($)
}

const isPeer = (e: SessionReceiveInput): boolean =>
  e.agentId === undefined && (e.origin.kind === 'peer' || e.origin.kind === 'peer-send-message')

async function readGit($: EngineInterface) {
  try {
    const ran = await $.process.run(['git', 'rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'], { timeoutMs: 5_000 })
    return ran.exitCode === 0 ? parseGit(ran.stdout) : null
  } catch {
    return null
  }
}

async function report($: EngineInterface): Promise<string> {
  const isManager = await read($, managerAtom)
  const held = await read($, heldAtom)
  const now = await $.clock.now()
  const minutes = cfg.holdMs / 60_000
  if (!isManager)
    return `Off in this session: peer messages arrive as they come. /inbox on marks it a manager (holds messages while idle, a digest every ${minutes}m or at ${cfg.maxHeld}; urgent or blocked at once).`
  return [
    `Manager: peer messages wait while idle, up to ${minutes}m or ${cfg.maxHeld} messages; urgent or blocked go at once.`,
    held.length === 0 ? 'Nothing held.' : bandText(held, cfg.holdMs, now).replace(/^inbox-batcher: /, ''),
    '/inbox now delivers, /inbox off stops batching (and delivers what is held).',
  ].join('\n')
}

/** The ids `/inbox demo <id>` shows (tare's /tare check lists them). */
export const DEMO_IDS = ['band', 'status'] as const

/** Two sample messages from lane-a and lane-b, the oldest 3 minutes ago: the digest is 7 minutes off whatever the hold time. */
const sampleHeld = (now: number): Held[] => [
  { at: now + 7 * 60_000 - cfg.holdMs, text: 'LANE: lane-a\nASK: push request', label: 'lane-a', urgent: false },
  { at: now + 8 * 60_000 - cfg.holdMs, text: 'LANE: lane-b\nASK: ruling needed', label: 'lane-b', urgent: false },
]

/** /inbox demo <id>: a surface through the real drawing code with sample data; nothing is held, delivered or marked. */
async function demo($: EngineInterface, id: string): Promise<string> {
  if (id === 'off') {
    const was = await read($, demoAtom)
    await update($, demoAtom, () => ({ band: null, status: null }))
    await showStatus($)
    return was.band !== null || was.status !== null ? 'demo off: the sample band and status are cleared.' : 'demo off: nothing to clear.'
  }
  if (id === 'band') {
    const sample = sampleHeld(await $.clock.now())
    await update($, demoAtom, d => ({ ...d, band: sample }))
    return 'demo band: the held-messages band shows 2 sample messages (Deliver now or /inbox demo off clears it).'
  }
  if (id === 'status') {
    const sample = sampleHeld(await $.clock.now())
    await update($, demoAtom, d => ({ ...d, status: sample }))
    await showStatus($)
    return 'demo status: the status entry shows 2 sample held messages (/inbox demo off restores it).'
  }
  return `demo ids: ${[...DEMO_IDS, 'off'].join(', ')}`
}

/** The row's words: the held messages and when the digest goes, without the feature's name (a band row names none). */
const rowText = (held: Held[], now: number): string => bandText(held, cfg.holdMs, now).replace(/^inbox-batcher: /, '')

/**
 * inbox-batcher's offer to tare's ranked band (shared/band.ts): the last of the alarm rows, below usage-meter's, and in
 * the gauge's place while it shows (usage-meter's resting gauge ranks below it); undefined when nothing is held or a
 * survey holds the band, so a lower offer draws.
 */
export async function band($: EngineInterface, e: RenderInput<'AbovePrompt'>) {
  const sample = (await read($, demoAtom)).band
  const isDemo = sample !== null
  const held = sample ?? ((await read($, managerAtom)) ? await read($, heldAtom) : [])
  if (e.props.hasSurvey || held.length === 0) return undefined
  const { Box, Button, Text } = $.ui.resolve(e)
  const now = await $.clock.now()
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1}>
        <Text color="suggestion" wrap="wrap">
          {isDemo ? `${rowText(held, now)}${DEMO_TAG}` : rowText(held, now)}
        </Text>
        <Button
          key="inbox-now"
          label="Deliver now"
          plain
          onPress={() => {
            if (!isDemo) return deliverLater($, 'band')
            void update($, demoAtom, d => ({ ...d, band: null }))
            $.ui.toast(`demo: Deliver now would send the ${held.length} held messages as one digest.`)
          }}
        />
      </Box>
    </Box>
  )
}

/** What `/inbox` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerInbox($: EngineInterface, e: { args: string }) {
  const sub = e.args.trim().toLowerCase()
  const words = demoWords(sub)
  if (words !== null) return { text: await demo($, words) }
  if (sub === 'on' || sub === 'manager') {
    await setManager($, true)
    await showStatus($)
    return { text: `this session is a manager: peer messages wait while it is idle, one digest every ${cfg.holdMs / 60_000}m.` }
  }
  if (sub === 'off') {
    // A command hook cannot submit (it would wait on its own turn): the digest goes just after.
    await setManager($, false)
    const n = (await read($, heldAtom)).length
    if (n > 0) deliverLater($, 'turned off')
    await showStatus($)
    return { text: `off here: messages arrive as they come${n > 0 ? `; delivering the ${n} held` : ''}.` }
  }
  if (sub === 'now') {
    const n = (await read($, heldAtom)).length
    if (n > 0) deliverLater($, 'asked')
    return { text: n > 0 ? `delivering ${n}.` : 'nothing held.' }
  }
  return { text: await report($) }
}

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options)
  me = ctx
  busy = false
  delivering = false
  inflight = []
  hint = null

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, me, 'start', async () => {
      await $.command.register({ name: 'inbox', description: 'Inbox batcher: on (this session is a manager), off, now, demo <id>, or what is held' })
      // A resumed manager keeps its mark.
      if (!(await read($, managerAtom)) && managersOf(await $.store.get('managers')).includes(await $.session.id()))
        await update($, managerAtom, () => true)
      // What this session held when its last process ended comes back, and goes as a digest.
      const kept = heldOf(await $.store.get(heldKey(await $.session.id())))
      if (kept.length > 0 && (await read($, heldAtom)).length === 0) {
        await update($, heldAtom, () => kept)
        if (!(await read($, managerAtom))) deliverLater($, 'kept from before')
      }
      await showStatus($)
      $.clock.every(TICK_MS, () => void guard($, me, 'tick', () => tick($)))
    })
    return started
  })

  on('command.run', { command: 'inbox' }, async ($, e) => answerInbox($, e)).catch(() => ({ text: 'the command failed; see the debug log.' }))

  on('turn.start', {}, async ($, e, next) => {
    if (e.agentId === undefined) busy = true
    return next(e)
  })

  on('turn.complete', {}, async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      busy = false
      // Hold time that ran out mid-turn delivers now.
      $.clock.after(0, () => void guard($, me, 'tick', () => tick($)))
    }
    return done
  })

  on('session.receive', {}, async ($, e, next) => {
    if (!isPeer(e) || busy || !(await read($, managerAtom))) return next(e)
    const now = await $.clock.now()
    const urgent = isUrgent(e.text)
    const item: Held = { at: now, text: e.text, label: labelOf(e.text), urgent }
    let held: Held[]
    try {
      held = await update($, heldAtom, h => [...h, item])
      // On disk before it is taken: only then is the message consumed.
      await keepHeld($)
    } catch (err) {
      // Not on disk. Held in memory alone a kill would lose it, so it comes out of the hold and goes through to the model now, once.
      await update($, heldAtom, h => without(h, item))
      log($, me, `store write failed, message passed through: ${String(err)}`)
      return next(e)
    }
    // Written: nothing below may send it through as well.
    await guard($, me, 'status', () => showStatus($))
    if (urgent) deliverLater($, 'urgent')
    else if (held.length >= cfg.maxHeld) deliverLater($, `${held.length} held`)
    return { consumed: 'inbox-batcher: held for the next digest' }
  }).catch(($, e, next) => {
    // A failure must never lose a message: let it through.
    if (next.called) throw new Error('inbox-batcher: receive hook failed after queueing')
    return next(e)
  })

  // Any other prompt carries what is held, so a turn the user starts reads it with no wake of its own.
  on('prompt.submit', {}, async ($, e, next) => {
    const context: string[] = []
    let carried: Held[] = []
    if (e.command === undefined && hint !== null) {
      context.push(hint)
      hint = null
    }
    if (e.command === undefined && (await read($, managerAtom))) {
      const held = await read($, heldAtom)
      if (held.length > 0) {
        context.push(contextText(held, await $.clock.now()))
        carried = held
      }
    }
    const withContext = context.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...context] }
    if (carried.length === 0) return next(withContext)
    // They stay held, and stored, until the prompt has entered: a kill, a drop or a failure on the way loses none.
    // `delivering` keeps a digest from taking them too meanwhile (a digest's own prompt already has it set).
    const owned = !delivering
    delivering = true
    try {
      const sent = await next(withContext)
      await guard($, me, 'carried', async () => {
        await update($, heldAtom, h => h.filter(x => !carried.some(c => same(c, x))))
        await keepHeld($)
        await showStatus($)
      })
      return sent
    } finally {
      if (owned) delivering = false
    }
  }).catch(($, e, next) => {
    if (next.called) throw new Error('inbox-batcher: prompt hook failed after the prompt entered')
    return next(e)
  })

  // A lane's stop message: check the format, add git's branch and head where they are missing or wrong.
  on('session.send', {}, async ($, e, next) => {
    if (!cfg.checkSends || e.origin.kind !== 'model' || e.agentId !== undefined || !isLaneMessage(e.text)) return next(e)
    if (await read($, managerAtom)) return next(e)
    const git = await readGit($)
    const c = checkLane(e.text, git)
    if (isClean(c)) return next(e)
    hint = hintText(c)
    return next({ ...e, text: `${e.text.trimEnd()}\n\n${noteText(c, git)}` })
  }).catch(($, e, next) => {
    if (next.called) throw new Error('inbox-batcher: send hook failed after sending')
    return next(e)
  })

}
