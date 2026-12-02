// What the look feature does: set the theme, track who owns it, keep a choice, follow another session's. Every
// function that takes `$` is a declaration, and every atom a function reads or updates is declared in this file.
//
// Rules this file keeps (LOCKED.md, "Themes"):
//   - `$.theme.set` once at session start when a look is chosen, again only when sound or colors must change (warm to
//     cold, the line crossed), at most once a minute, and only while Tare's look is the one showing.
//   - Never over another plugin's look unless the person picks: the `theme.set` hook records `next.origin`.
//   - `$.theme.clear` only while Tare's look is the one showing.
//   - Keep writes the option (which reloads the module) as its last step, after mirroring into `$.store`.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, ThemeResult, ThemeSetArgs } from 'claude-code'

import type { Ctx } from '../../shared/feature'
import { log } from '../../shared/guard'
import type { State as MeterState } from '../usage-meter/state'
import { deriveState, demoState, isDemoWord, setKey, stepKey } from './derive'
import type { DemoWord } from './derive'
import type { State } from './state'
import { STORE_ASKED, STORE_LOOK, followLook, parseAsked, parseStoreLook, startLook } from './sync'
import type { Asked, StoreLook } from './sync'
import { THEMES } from './themes/index'
import { LOOK_KEY } from './types'
import type { LookId, LookState, ThemeId } from './types'

type Engine = EngineInterface

const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as MeterState['ledger'])
const stateAtom = atom({ plugin: 'tare', key: 'lookState' } as const, null as State['lookState'])
const ownerAtom = atom({ plugin: 'tare', key: 'lookOwner' } as const, null as State['lookOwner'])
const paneAtom = atom({ plugin: 'tare', key: 'lookPane' } as const, { trying: null, before: null } as State['lookPane'])
const showingAtom = atom({ plugin: 'tare', key: 'lookShowing' } as const, { id: 'none', mode: 'dark' } as State['lookShowing'])
const askedAtom = atom({ plugin: 'tare', key: 'lookAsked' } as const, null as State['lookAsked'])

/** A tick: another session's pick, a cache gone cold with no event to say so. */
export const TICK_MS = 30_000
/** `$.theme.set` again no sooner than this after the last, for a sound or color change. */
export const SET_MIN_MS = 60_000

const NO_CTX: Ctx = { plugin: 'tare', feature: 'look', level: 'core', isOn: () => false }

/** Module state: starts over on a reload (the next session.start sets it up again). */
export const S = {
  ctx: NO_CTX,
  /** The option as this load got it. */
  option: 'none' as LookId,
  /** The look this session keeps: the option, or a newer pick another session mirrored. */
  chosen: 'none' as LookId,
  /** Where the session draws (`terminal`, `desktop`, ...); null before start. */
  surface: null as string | null,
  /** The Tare look in the last successful `$.theme.set`; `none` after a clear or while another plugin's look stands. */
  applied: 'none' as LookId,
  /** The last set said a client draws it. */
  isDrawn: true,
  lastSetAt: 0,
  lastSetKey: '',
  /** The newest mirrored pick this session has acted on or written. */
  seenAt: 0,
  isTicking: false,
  /** `/tare theme demo <word>`: the state forced in place of the real one, until `off`. Starts over on a reload. */
  demo: null as DemoWord | null,
}

/** Whether this surface draws a look (and so the pane, the ask and a Backdrop mean something). */
export const drawsLook = (surface: string | null): boolean => surface === 'desktop' || surface === 'mobile'

/** Who owns the standing theme: from the `theme.set` and `theme.clear` hooks. */
export async function noteOwner($: Engine, plugin: string | null): Promise<void> {
  await update($, ownerAtom, () => plugin)
  await publishShowing($)
}

/** What `lookShowing` says: Tare's look, while Tare owns the theme and a client draws it. */
async function publishShowing($: Engine): Promise<void> {
  const owner = await read($, ownerAtom)
  const mode = (await read($, stateAtom))?.mode ?? 'dark'
  const id: LookId = owner === 'tare' && S.isDrawn ? S.applied : 'none'
  await update($, showingAtom, was => (was.id === id && was.mode === mode ? was : { id, mode }))
}

/** The state themes draw from, rebuilt from usage-meter's ledger; published only when a step changed. */
export async function refresh($: Engine): Promise<LookState> {
  const now = await $.clock.now()
  const prev = await read($, stateAtom)
  const next = S.demo === null ? deriveState(await read($, ledgerAtom), now, prev?.mode) : demoState(S.demo, prev?.mode)
  if (prev !== null && stepKey(prev) === stepKey(next)) return prev
  await update($, stateAtom, () => next)
  await publishShowing($)

  return next
}

/**
 * `$.theme.set`, and when the build refuses a part of it, again with less: without the style (the sound kept), then
 * without the sound (the style kept), then without either. Each refusal is logged by name, so a style bug is not
 * mistaken for a sound one. Null when nothing was accepted.
 */
export async function setWithFallback($: Engine, args: ThemeSetArgs): Promise<ThemeResult | null> {
  const { sound: _sound, ...noSound } = args
  const { style: _style, ...noStyle } = args
  const { style: _plainStyle, ...plain } = noSound
  const tries: [string, ThemeSetArgs][] = [['whole', args]]
  if (args.style !== undefined) tries.push(['without the style', noStyle])
  if (args.sound !== undefined) tries.push(['without the sound', noSound])
  if (args.sound !== undefined && args.style !== undefined) tries.push(['without the sound or the style', plain])
  for (const [name, attempt] of tries) {
    try {
      return await $.theme.set(attempt)
    } catch (err) {
      log($, S.ctx, `theme.set refused (${name}): ${String(err)}`)
    }
  }

  return null
}

/** Sets Tare's theme for `id` from the state as it is now. True when a client draws it. */
async function applyTheme($: Engine, id: ThemeId): Promise<boolean> {
  const theme = THEMES[id]
  let state = await refresh($)
  let args = theme.themeArgs(state)
  const mode = args.overrideColorScheme ?? 'dark'
  if (mode !== state.mode) {
    state = { ...state, mode }
    await update($, stateAtom, () => state)
    args = theme.themeArgs(state)
  }
  const result = await setWithFallback($, args)
  if (result === null) return false
  S.applied = id
  S.isDrawn = result.isDrawn
  S.lastSetAt = await $.clock.now()
  S.lastSetKey = setKey(state)
  await update($, ownerAtom, () => 'tare')
  await publishShowing($)

  return result.isDrawn
}

/** Clears the theme, but only while it is Tare's own. True when it did. */
async function clearIfOurs($: Engine): Promise<boolean> {
  if ((await read($, ownerAtom)) !== 'tare') return false
  await $.theme.clear()
  S.applied = 'none'
  await update($, ownerAtom, () => null)
  await publishShowing($)

  return true
}

/** Puts a look on the screen at the person's pick, over whatever stands: a theme, or the app's own. */
async function showLook($: Engine, id: LookId): Promise<void> {
  if (id === 'none') await clearIfOurs($)
  else await applyTheme($, id)
}

/** Whether Tare may set a theme unasked: nothing stands, or its own does. */
async function isFree($: Engine): Promise<boolean> {
  const owner = await read($, ownerAtom)

  return owner === null || owner === 'tare'
}

/** At session start: which look this session keeps, and showing it when it may. */
export async function begin($: Engine, surface: string | null): Promise<void> {
  S.surface = surface
  S.isDrawn = true
  const now = await $.clock.now()
  const stored = parseStoreLook(await $.store.get(STORE_LOOK))
  const start = startLook(S.option, stored)
  S.chosen = start.look
  S.seenAt = stored?.at ?? 0
  if (start.mirror) {
    const record: StoreLook = { look: S.option, at: now, via: 'config' }
    await $.store.set(STORE_LOOK, record)
    S.seenAt = now
  }
  const isAsked = parseAsked(await $.store.get(STORE_ASKED)) !== null
  await update($, askedAtom, () => isAsked)
  await refresh($)
  // A try that was open when the module reloaded stays open: its look is what shows.
  const target = (await read($, paneAtom)).trying ?? S.chosen
  if (target === 'none') {
    await clearIfOurs($)
  } else if (await isFree($)) {
    await applyTheme($, target)
  } else {
    S.applied = 'none'
    await publishShowing($)
    log($, S.ctx, `another plugin's look stands (${String(await read($, ownerAtom))}): not setting ${target}`)
  }
  // Nothing to follow or settle where no look is drawn (the terminal, editors, a headless run).
  if (drawsLook(surface)) startTick($)
}

function startTick($: Engine): void {
  if (S.isTicking) return
  S.isTicking = true
  $.clock.every(TICK_MS, () => void tickSafe($))
}

async function tickSafe($: Engine): Promise<void> {
  try {
    await tick($)
  } catch (err) {
    log($, S.ctx, `tick: ${String(err)}`)
  }
}

/** What to do when the state may have moved: rebuild it, and set the theme again if sound or colors must change. */
export async function settle($: Engine): Promise<void> {
  const state = await refresh($)
  const target = (await read($, paneAtom)).trying ?? S.chosen
  if (target === 'none' || S.applied !== target) return
  if ((await read($, ownerAtom)) !== 'tare' || setKey(state) === S.lastSetKey) return
  // Throttled: the next tick or state change finds the key still different and tries again.
  if ((await $.clock.now()) - S.lastSetAt < SET_MIN_MS) return
  await applyTheme($, target)
}

/** The tick: follow another session's Keep and its answer to the ask, then settle. */
export async function tick($: Engine): Promise<void> {
  const pane = await read($, paneAtom)
  const stored = parseStoreLook(await $.store.get(STORE_LOOK))
  const want = pane.trying === null ? followLook(stored, S.seenAt, S.chosen) : null
  if (stored !== null) S.seenAt = Math.max(S.seenAt, stored.at)
  if (want !== null) {
    S.chosen = want
    if (want === 'none') await clearIfOurs($)
    else if (await isFree($)) await applyTheme($, want)
  }
  if (!(await read($, askedAtom)) && parseAsked(await $.store.get(STORE_ASKED)) !== null) await update($, askedAtom, () => true)
  await settle($)
}

/** The pane's Try: shows `id` live and remembers what was kept, for Back. */
export async function tryLook($: Engine, id: LookId): Promise<void> {
  await update($, paneAtom, p => ({ trying: id, before: p.before ?? S.chosen }))
  await showLook($, id)
}

/** The pane's Back: the kept look again. */
export async function backLook($: Engine): Promise<void> {
  await update($, paneAtom, () => ({ trying: null, before: null }))
  await showLook($, S.chosen)
}

/**
 * Keep: the choice is the person's from now on. Mirrors it into `$.store` first, then writes the option, which
 * reloads the module (the last step: the pane state is already cleared, and session.start sets the look again).
 * Where the engine refuses the option (managed settings), the store keeps the choice alone.
 */
export async function keepLook($: Engine, id: LookId): Promise<string> {
  await update($, paneAtom, () => ({ trying: null, before: null }))
  S.chosen = id
  const now = await $.clock.now()
  S.seenAt = now
  const record: StoreLook = { look: id, at: now, via: 'config' }
  await $.store.set(STORE_LOOK, record)
  // A look kept by any road is an answer to the one-time ask: the first answer stands.
  if (parseAsked(await $.store.get(STORE_ASKED)) === null) {
    await $.store.set(STORE_ASKED, { answer: id === 'none' ? 'keep' : id, at: now } satisfies Asked)
    await update($, askedAtom, () => true)
  }
  const name = id === 'none' ? "the app's look" : THEMES[id].title
  let refused: string | undefined
  try {
    refused = (await $.config.set({ key: LOOK_KEY, value: id })).deny
  } catch (err) {
    refused = String(err instanceof Error ? err.message : err)
  }
  if (refused === undefined) return `look kept: ${name}.`
  await $.store.set(STORE_LOOK, { ...record, via: 'store' } satisfies StoreLook)
  log($, S.ctx, `option not written (${refused}): kept in the store`)

  return `look kept: ${name}, on this machine only (the setting is managed, so Tare keeps it in its own store).`
}

/** Shows `id` and keeps it: `/tare theme <name>` and the one-time ask's buttons. */
export async function setLook($: Engine, id: LookId): Promise<string> {
  await showLook($, id)

  return keepLook($, id)
}

/** The ask is answered, for good: the pressed look (then set), or `keep`. */
export async function answerAsk($: Engine, answer: LookId | 'keep'): Promise<void> {
  const record: Asked = { answer, at: await $.clock.now() }
  await $.store.set(STORE_ASKED, record)
  await update($, askedAtom, () => true)
  if (answer !== 'keep') await setLook($, answer)
}

const DEMO_LIST = 'warm|cooling|cold|over|off'

/**
 * `/tare theme demo <warm|cooling|cold|over|off>`: shows the look in a forced state, so a look can be judged without a
 * real 300k session: warm (214k), cooling (2 minutes left), cold, over (332k). It holds until `off`, which returns to
 * the real state. It sets the theme again where the sound must change, past the minute's throttle.
 */
export async function demoLook($: Engine, word: string): Promise<string> {
  if (word !== 'off' && !isDemoWord(word)) return `demo states: ${DEMO_LIST}. /tare theme demo <${DEMO_LIST}>`
  if (!drawsLook(S.surface)) return 'nothing draws a look here: demo it in the desktop or mobile app.'
  const target = (await read($, paneAtom)).trying ?? S.chosen
  if (target === 'none') return `no look to demo: pick one first (/tare theme balance, meniscus or thermal), or Try one in the pane.`
  if (!(await isFree($))) return `no look of Tare's is showing (another plugin's look stands): pick one with /tare theme, then demo it.`
  if (word === 'off') S.demo = null
  else S.demo = word
  const state = await refresh($)
  if (S.applied !== target || setKey(state) !== S.lastSetKey) await applyTheme($, target)

  return word === 'off'
    ? 'demo off: the real state again.'
    : `demo ${word}: ${state.over ? `${Math.round(state.ctx / 1000)}k, past the line` : `${Math.round(state.ctx / 1000)}k`}, cache ${state.warmth}${state.warmth === 'cooling' ? `, ${state.minutesToCold ?? 0} min to cold` : ''}. Held until /tare theme demo off.`
}
