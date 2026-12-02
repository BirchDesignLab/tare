// The Look pane: four cards (Balance, Meniscus, Thermal, The app's look). Try applies one live; then Keep or Back.
// The pane's state (which one is being tried) lives in $.state, so it survives the reload Keep causes.

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { S, backLook, keepLook, tryLook } from './actions'
import { activeLook } from './active'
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
  const { palette } = await activeLook($)
  const ink = palette?.ink
  const muted = palette?.inkMuted
  const accent = palette?.accent

  return (
    <Box flexDirection="column" gap={1}>
      <Text weight="bold" color={ink}>
        Look
      </Text>
      <Text dimColor color={muted}>
        Try one to see it now, then Keep it or go Back. You can change it any time with /tare theme.
      </Text>
      {warning !== undefined && (
        <Text color={palette?.warm ?? 'warning'} wrap="wrap">
          {warning}
        </Text>
      )}
      {CARDS.map(card => {
        const isTrying = pane.trying === card.id
        const isKept = S.chosen === card.id
        return (
          <Box key={card.id} flexDirection="column" borderStyle="round" borderColor={isTrying ? accent : palette?.hair} paddingX={1}>
            <Text weight="bold" color={ink}>
              {`${card.title}${isTrying ? ' (trying)' : isKept ? ' (kept)' : ''}`}
            </Text>
            <Text dimColor color={muted} wrap="wrap">
              {card.blurb}
            </Text>
            <Box flexDirection="row" gap={1}>
              {isTrying && (
                <Button key={`keep-${card.id}`} label="Keep" variant="primary" onPress={() => void keepLook($, card.id).then(text => $.ui.toast(text))} />
              )}
              {isTrying && <Button key="back" label="Back" onPress={() => void backLook($)} />}
              {!isTrying && <Button key={`try-${card.id}`} label="Try" onPress={() => void tryLook($, card.id)} />}
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}
