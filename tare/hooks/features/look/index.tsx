// look: optional looks for the desktop and mobile apps (Balance, Meniscus, Thermal), chosen with /tare theme.
// The default, `none`, is the app's own look; Tare's surfaces still draw, plainly. The feature sets a theme once at
// session start when a look is chosen, again only when sound or colors must change, and never over another plugin's
// look unless the person picks. What other features read: ./active.ts. Writing a look: ./themes/README.md.

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { Feature } from '../../shared/feature'
import { guard } from '../../shared/guard'
import { S, answerAsk, begin, demoLook, drawsLook, noteOwner, setLook, settle } from './actions'
import { freshen } from './derive'
import { lookState } from './active'
import { LOOK_PANE, lookPane, openPane } from './pane'
import type { State } from './state'
import { THEMES } from './themes/index'
import { LOOK_IDS, isLookId, isThemeId } from './types'
import type { LookId } from './types'

type Engine = EngineInterface

const askedAtom = atom({ plugin: 'tare', key: 'lookAsked' } as const, null as State['lookAsked'])

/** The options of this load: `theme` is the choice (the plugin's `lookTheme`). Anything else is none. */
const lookOf = (value: unknown): LookId => (isLookId(value) ? value : 'none')

const THEMES_IN_ORDER = LOOK_IDS.filter(isThemeId)

const LIST = `Looks: balance, meniscus, thermal, or none (the app's own look).`

const ownedBy = (id: LookId): string => (id === 'none' ? "the app's look" : THEMES[id].title)

/**
 * `/tare theme`: the entry module's command calls this. On the desktop and mobile apps it opens the Look pane; in the
 * terminal it prints the list and how to set one. `/tare theme <name>` sets it directly everywhere.
 * Declared at the top of the file: the entry module's /tare route calls it with its `$`.
 */
export async function answerTheme($: Engine, args: string): Promise<string> {
  const word = args.trim().toLowerCase()
  const now = `Now: ${ownedBy(S.chosen)}.`
  if (word === '') {
    if (drawsLook(S.surface) && (await openPane($))) return 'Look pane open: Try a card, then Keep or Back. /tare theme demo <warm|cooling|cold|over|off> shows it in a forced state.'

    return [
      LIST,
      now,
      '/tare theme <balance|meniscus|thermal|none> sets one.',
      drawsLook(S.surface) ? '/tare theme demo <warm|cooling|cold|over|off> shows it in a forced state.' : '',
      drawsLook(S.surface) ? '' : 'The desktop and mobile apps draw a look; this surface keeps the app\'s own for now.',
    ]
      .filter(line => line !== '')
      .join('\n')
  }
  if (word === 'demo' || word.startsWith('demo ')) return demoLook($, word.slice(4).trim())
  const id = word === 'app' || word === 'default' ? 'none' : word
  if (!isLookId(id)) return `"${word}" is not a look. ${LIST}`

  return setLook($, id)
}

/** The one-time ask, as the band's lowest-priority row: shown until a look is pressed or the app's look is kept. */
export async function band($: Engine, e: RenderInput<'AbovePrompt'>) {
  if (e.props.hasSurvey || !drawsLook(e.surface) || S.chosen !== 'none' || (await read($, askedAtom)) !== false) return undefined
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="row" gap={1}>
      <Text>Tare has looks:</Text>
      {THEMES_IN_ORDER.map((id, at) => (
        <Box key={id} flexDirection="row" gap={1}>
          {at > 0 && <Text dimColor>·</Text>}
          <Button key={`look-${id}`} label={THEMES[id].title} plain onPress={() => void guard($, S.ctx, 'ask', () => answerAsk($, id))} />
        </Box>
      ))}
      <Text dimColor>·</Text>
      <Button key="look-keep" label="Keep the app's look" plain dimColor onPress={() => void guard($, S.ctx, 'ask', () => answerAsk($, 'keep'))} />
    </Box>
  )
}

export const register: Feature = (on, options, ctx) => {
  S.ctx = ctx
  S.option = lookOf(options.theme)
  S.chosen = S.option
  S.applied = 'none'
  S.isDrawn = true
  S.surface = null
  S.lastSetAt = 0
  S.lastSetKey = ''
  S.seenAt = 0
  S.isTicking = false
  S.demo = null

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, ctx, 'start', () => begin($, e.surface))
    return started
  })

  // Who owns the standing theme: there is no `$.theme.get`, so the hooks watch every set and clear, ours included.
  on('theme.set', {}, async ($, e, next) => {
    const result = await next(e)
    await guard($, ctx, 'owner', () => noteOwner($, next.origin.plugin))
    return result
  })

  on('theme.clear', {}, async ($, e, next) => {
    const result = await next(e)
    await guard($, ctx, 'owner', () => noteOwner($, null))
    return result
  })

  // Level and warmth reach the backdrop through $.state: rebuild it when the meter has new figures.
  on('session.measure', {}, async ($, e, next) => {
    const result = await next(e)
    void guard($, ctx, 'measure', () => settle($))
    return result
  })

  on('turn.complete', {}, async ($, e, next) => {
    const result = await next(e)
    void guard($, ctx, 'turn', () => settle($))
    return result
  })

  on('session.compact', {}, async ($, e, next) => {
    const result = await next(e)
    void guard($, ctx, 'compact', () => settle($))
    return result
  })

  // The scene of a look of Tare's. Desktop and mobile only; another plugin's scene is left to its own hook.
  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.plugin !== 'tare' || !isThemeId(e.props.scene)) return next(e)

    // Minutes to cold from the clock, not from the last published step (a resize or a remount asks again, and the
    // scene's live motion would restart from stale minutes). The themes stay pure.
    const state = freshen(await lookState($), await $.clock.now())
    const scene = THEMES[e.props.scene].backdrop(state, e.surface)

    return scene.type === 'Svg' ? { ...scene, props: { ...scene.props, isInteractive: true } } : scene
  })

  on('ui.render', { component: 'Pane', requestId: LOOK_PANE }, async ($, e) => lookPane($, e))
}
