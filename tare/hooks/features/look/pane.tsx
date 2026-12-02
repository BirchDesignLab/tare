// The Look pane: four cards (Balance, Meniscus, Thermal, The app's look). Try applies one live; then Keep or Back.
// The pane's state (which one is being tried) lives in $.state, so it survives the reload Keep causes.
// Its Text and Box take ThemeKeys only: a hook cannot read the app's mode, and a palette hex is one mode's color (the
// dark one, unless a look overrides the scheme), which is near-invisible on the other. ThemeKeys follow the app.

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { guard } from '../../shared/guard'
import { S, backLook, keepLook, tryLook } from './actions'
import type { State } from './state'
import { replaceWarning } from './sync'
import { THEMES } from './themes/index'
import { THEME_IDS } from './types'
import type { LookId } from './types'

type Engine = EngineInterface

/** The pane's request id. */
export const LOOK_PANE = 'look'

const paneAtom = atom({ plugin: 'tare', key: 'lookPane' } as const, { trying: null, before: null } as State['lookPane'])
const ownerAtom = atom({ plugin: 'tare', key: 'lookOwner' } as const, null as State['lookOwner'])

export type Card = { id: LookId; title: string; blurb: string }

/** The four cards, in order. */
export const CARDS: readonly Card[] = [
  ...THEME_IDS.map((id): Card => ({ id, title: THEMES[id].title, blurb: THEMES[id].blurb })),
  { id: 'none', title: "The app's look", blurb: "Claude Code's own look. Tare's surfaces still draw, plainly." },
]

export async function openPane($: Engine): Promise<boolean> {
  return (await $.ui.open({ id: LOOK_PANE, title: 'Look', rows: 24 }).catch(() => ({ isPlaced: false }))).isPlaced
}

export async function lookPane($: Engine, e: RenderInput<'Pane'>) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const pane = await read($, paneAtom)
  const warning = replaceWarning(await read($, ownerAtom))

  return (
    <Box flexDirection="column" gap={1}>
      <Text weight="bold">Look</Text>
      <Text dimColor>
        Try one to see it now, then Keep it or go Back. You can change it any time with /tare theme.
      </Text>
      {warning !== undefined && (
        <Text color="warning" wrap="wrap">
          {warning}
        </Text>
      )}
      {CARDS.map(card => {
        const isTrying = pane.trying === card.id
        const isKept = S.chosen === card.id
        return (
          <Box key={card.id} flexDirection="column" borderStyle="round" borderColor={isTrying ? 'suggestion' : 'subtle'} paddingX={1}>
            <Text weight="bold">
              {`${card.title}${isTrying ? ' (trying)' : isKept ? ' (kept)' : ''}`}
            </Text>
            <Text dimColor wrap="wrap">
              {card.blurb}
            </Text>
            <Box flexDirection="row" gap={1}>
              {isTrying && (
                <Button key={`keep-${card.id}`} label="Keep" variant="primary" onPress={() => void guard($, S.ctx, 'keep', async () => $.ui.toast(await keepLook($, card.id)))} />
              )}
              {isTrying && <Button key="back" label="Back" onPress={() => void guard($, S.ctx, 'back', () => backLook($))} />}
              {!isTrying && <Button key={`try-${card.id}`} label="Try" onPress={() => void guard($, S.ctx, 'try', () => tryLook($, card.id))} />}
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}
