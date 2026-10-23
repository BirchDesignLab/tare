import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionReceiveInput } from 'claude-code'

import type { Demo, Held } from '../types'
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

type Config = { holdMs: number; maxHeld: number; checkSends: boolean }

const num = (v: unknown, def: number, min: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : def)

const configOf = (o: Record<string, unknown>): Config => ({
  holdMs: num(o.holdMinutes, 10, 1) * 60_000,
  maxHeld: Math.round(num(o.maxHeld, 4, 1)),
  checkSends: o.checkSends !== false,
})

const managerAtom = atom({ plugin: 'inbox-batcher', key: 'manager' } as const, false)
const heldAtom = atom({ plugin: 'inbox-batcher', key: 'held' } as const, [] as Held[])
// Sample held messages for /inbox demo: the band and the status entry draw from them in place of the real ones.
const demoAtom = atom({ plugin: 'inbox-batcher', key: 'demo' } as const, { band: null, status: null } as Demo)

const TICK_MS = 15_000
const MANAGERS_KEPT = 50

// Module state starts over on a reload; the mark and what is held live in $.state.
let cfg: Config = configOf({})
let busy = false
let delivering = false
/** The sender's hint for its next prompt, after a lane message went with a note. */
let hint: string | null = null

const log = ($: EngineInterface, text: string): void => $.ui.log(`inbox-batcher: ${text}`, { to: 'debug' })

const guard = async ($: EngineInterface, what: string, fn: () => Promise<void>): Promise<void> => {
  try {
    await fn()
  } catch (err) {
    log($, `${what}: ${String(err)}`)
  }
}

const showStatus = async ($: EngineInterface): Promise<void> => {
  const demo = await read($, demoAtom)
  if (demo.status !== null) {
    $.ui.status(statusText(true, demo.status, cfg.holdMs, await $.clock.now()))
    return
  }
  $.ui.status(statusText(await read($, managerAtom), await read($, heldAtom), cfg.holdMs, await $.clock.now()))
}

const managersOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const setManager = async ($: EngineInterface, on: boolean): Promise<void> => {
  await update($, managerAtom, () => on)
  const id = await $.session.id()
  const rest = managersOf(await $.store.get('managers')).filter(x => x !== id)
  await $.store.set('managers', on ? [...rest, id].slice(-MANAGERS_KEPT) : rest)
}

/** Sends what is held as one prompt; on a refusal the messages go back to the hold. */
const deliver = async ($: EngineInterface, why: string): Promise<number> => {
  const held = await read($, heldAtom)
  if (held.length === 0 || delivering) return 0
  delivering = true
  try {
    const now = await $.clock.now()
    await update($, heldAtom, () => [])
    await showStatus($)
    log($, `digest of ${held.length} (${why})`)
    const r = await $.prompt.submit({ text: digestText(held, now) })
    if ('drop' in r && r.drop !== undefined) throw new Error(`dropped: ${r.drop}`)
    return held.length
  } catch (err) {
    await update($, heldAtom, now => [...held, ...now])
    await showStatus($)
    $.ui.toast(`digest not delivered (${String(err)}); still held.`)
    throw err
  } finally {
    delivering = false
  }
}

const deliverLater = ($: EngineInterface, why: string): void => {
  $.clock.after(0, () => void guard($, 'deliver', async () => void (await deliver($, why))))
}

const tick = async ($: EngineInterface): Promise<void> => {
  if (busy || !(await read($, managerAtom))) return
  const held = await read($, heldAtom)
  const due = dueAt(held, cfg.holdMs)
  const now = await $.clock.now()
  if (due !== null && now >= due) await deliver($, 'hold time reached')
  else await showStatus($)
}

const isPeer = (e: SessionReceiveInput): boolean =>
  e.agentId === undefined && (e.origin.kind === 'peer' || e.origin.kind === 'peer-send-message')

const readGit = async ($: EngineInterface) => {
  try {
    const ran = await $.process.run(['git', 'rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'], { timeoutMs: 5_000 })
    return ran.exitCode === 0 ? parseGit(ran.stdout) : null
  } catch {
    return null
  }
}

const report = async ($: EngineInterface): Promise<string> => {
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

const DEMO_IDS = 'band, status, off'

/** Two sample messages from lane-a and lane-b, the oldest 3 minutes ago: the digest is 7 minutes off whatever the hold time. */
const sampleHeld = (now: number): Held[] => [
  { at: now + 7 * 60_000 - cfg.holdMs, text: 'LANE: lane-a\nASK: push request', label: 'lane-a', urgent: false },
  { at: now + 8 * 60_000 - cfg.holdMs, text: 'LANE: lane-b\nASK: ruling needed', label: 'lane-b', urgent: false },
]

/** /inbox demo <id>: a surface through the real drawing code with sample data; nothing is held, delivered or marked. */
const demo = async ($: EngineInterface, id: string): Promise<string> => {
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
  return `demo ids: ${DEMO_IDS}`
}

export const register: Register = (on, options) => {
  cfg = configOf(options)
  busy = false
  delivering = false
  hint = null

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await guard($, 'start', async () => {
      await $.command.register({ name: 'inbox', description: 'Inbox batcher: on (this session is a manager), off, now, demo <id>, or what is held' })
      // A resumed manager keeps its mark.
      if (!(await read($, managerAtom)) && managersOf(await $.store.get('managers')).includes(await $.session.id()))
        await update($, managerAtom, () => true)
      await showStatus($)
      $.clock.every(TICK_MS, () => void guard($, 'tick', () => tick($)))
    })
    return started
  })

  on('command.run', { command: 'inbox' }, async ($, e) => {
    const sub = e.args.trim().toLowerCase()
    if (sub === 'demo' || sub.startsWith('demo ')) return { text: await demo($, sub.slice(4).trim()) }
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
  }).catch(() => ({ text: 'the command failed; see the debug log.' }))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) busy = true
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      busy = false
      // Hold time that ran out mid-turn delivers now.
      $.clock.after(0, () => void guard($, 'tick', () => tick($)))
    }
    return done
  })

  on('session.receive', async ($, e, next) => {
    if (!isPeer(e) || busy || !(await read($, managerAtom))) return next(e)
    const now = await $.clock.now()
    const urgent = isUrgent(e.text)
    const item: Held = { at: now, text: e.text, label: labelOf(e.text), urgent }
    const held = await update($, heldAtom, h => [...h, item])
    await showStatus($)
    if (urgent) deliverLater($, 'urgent')
    else if (held.length >= cfg.maxHeld) deliverLater($, `${held.length} held`)
    return { consumed: 'inbox-batcher: held for the next digest' }
  }).catch(($, e, next) => {
    // A failure must never lose a message: let it through.
    if (next.called) throw new Error('inbox-batcher: receive hook failed after queueing')
    return next(e)
  })

  // Any other prompt carries what is held, so a turn the user starts reads it with no wake of its own.
  on('prompt.submit', async ($, e, next) => {
    const context: string[] = []
    if (e.command === undefined && hint !== null) {
      context.push(hint)
      hint = null
    }
    if (e.command === undefined && (await read($, managerAtom))) {
      const held = await read($, heldAtom)
      if (held.length > 0) {
        context.push(contextText(held, await $.clock.now()))
        await update($, heldAtom, () => [])
        await showStatus($)
      }
    }
    return next(context.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...context] })
  }).catch(($, e, next) => {
    if (next.called) throw new Error('inbox-batcher: prompt hook failed after the prompt entered')
    return next(e)
  })

  // A lane's stop message: check the format, add git's branch and head where they are missing or wrong.
  on('session.send', async ($, e, next) => {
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

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const sample = (await read($, demoAtom)).band
    const isDemo = sample !== null
    const held = sample ?? ((await read($, managerAtom)) ? await read($, heldAtom) : [])
    if (e.props.hasSurvey || held.length === 0) return next(e)
    const below = await next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await $.clock.now()
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text color="suggestion" wrap="wrap">
            {isDemo ? `${bandText(held, cfg.holdMs, now)} (demo)` : bandText(held, cfg.holdMs, now)}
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
        {below}
      </Box>
    )
  })
}
