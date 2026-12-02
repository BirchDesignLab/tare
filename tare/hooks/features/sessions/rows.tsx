// The Live section of the Sessions pane: each session's row with its mini gauge (on the surfaces that draw an Svg) and
// its actions. Hand off runs here, on this session's own row; another session cannot be handed off from a hook, so its
// row offers Keep warm and Let it cool (the meter's hold files reach any live session) and Open (its resume line goes to
// the clipboard: the session is live in another window). A sample row only says what it would do.

import type { RenderInput, RenderSurface } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { gaugeAlt, gaugeSvg } from '../../shared/gauge'
import { NEUTRAL } from '../../shared/modecss'
import { activeLook } from '../look/active'
import { startHandoff } from '../handoff/index'
import { usd } from '../usage-meter/format'
import { holdAny } from '../usage-meter/keeper'
import type { SessionsRow } from './state'

type Engine = EngineInterface

/** What the rows may offer: Hand off needs the handoff feature, Keep warm the meter's hold files. */
export type Offers = { canHandOff: boolean; canKeep: boolean; isSample: boolean }

/**
 * Open: the resume line goes to the clipboard, and the person is told the session is open in another window. It is never
 * typed into this prompt box: sent by mistake it would go to Claude as a prompt, and resuming a session that is live
 * elsewhere is not safe to do by accident (nor does the line mean anything in the desktop app).
 */
export async function openRow($: Engine, row: SessionsRow, isSample: boolean, surface?: RenderSurface): Promise<void> {
  const line = row.resumeLine ?? ''
  if (isSample) return void $.ui.toast(`demo: Open would copy "${line}".`)
  const copied = await $.ui
    .copy({ text: line, ...(surface === undefined ? {} : { surface }) })
    .then(result => result.isCopied)
    .catch(() => false)
  $.ui.toast(`That session is open in another window. ${copied ? 'Copied to resume a second copy of it: ' : 'To resume a second copy of it: '}${line}`, { timeoutMs: 10_000 })
}

async function handOffRow($: Engine, isSample: boolean): Promise<void> {
  if (isSample) return void $.ui.toast('demo: Hand off would run /handoff here.')
  $.ui.toast(await startHandoff($, 'auto'))
}

async function holdRow($: Engine, row: SessionsRow, hold: 'warm' | 'let-go', isSample: boolean): Promise<void> {
  if (isSample) return void $.ui.toast(`demo: ${hold === 'warm' ? 'Keep warm would ping before each lapse' : 'Let it cool would send no pings'}.`)
  await holdAny($, row.id, hold)
}

/** The Live rows, most urgent first as the view holds them. */
export async function liveRows($: Engine, e: RenderInput<'Pane'>, rows: readonly SessionsRow[], offers: Offers) {
  const els = $.ui.resolve(e)
  const { Box, Button, Text } = els
  const hasSvg = e.surface !== 'terminal' && 'Svg' in els
  const look = hasSvg ? await activeLook($) : undefined

  return rows.map(r => {
    const hot = r.urgency === 'line' || r.urgency === 'cooling'
    const buttons = [
      ...(r.isSelf === true && offers.canHandOff && hot
        ? [<Button key={`handoff-${r.id}`} label={r.handoffUsd === undefined ? 'Hand off' : `Hand off · ${usd(r.handoffUsd)}`} plain onPress={() => handOffRow($, offers.isSample)} />]
        : []),
      ...(r.urgency === 'cooling' && offers.canKeep
        ? [
            <Button key={`warm-${r.id}`} label={r.pingUsd === undefined ? 'Keep warm' : `Keep warm · ${usd(r.pingUsd)}`} plain onPress={() => holdRow($, r, 'warm', offers.isSample)} />,
            <Button key={`cool-${r.id}`} label="Let it cool" plain dimColor onPress={() => holdRow($, r, 'let-go', offers.isSample)} />,
          ]
        : []),
      ...(r.isSelf === true ? [] : [<Button key={`open-${r.id}`} label="Open" plain dimColor onPress={press => openRow($, r, offers.isSample, press.surface)} />]),
    ]

    return (
      <Box key={`live-${r.id}`} flexDirection="column">
        <Box flexDirection="row" gap={1}>
          {hasSvg && 'Svg' in els && r.ctx !== undefined && (
            <els.Svg key={`gauge-${r.id}`} source={gaugeSvg({ ctx: r.ctx, colors: look?.modes ?? NEUTRAL })} alt={gaugeAlt(r.ctx)} width={140} height={10} />
          )}
          <Text wrap="truncate" color={r.urgency === 'line' ? 'error' : r.urgency === 'cooling' ? 'warning' : undefined}>
            {r.line}
          </Text>
        </Box>
        {r.say !== undefined && <Text dimColor wrap="truncate">{`  ${r.say}`}</Text>}
        {buttons.length > 0 && (
          <Box flexDirection="row" gap={1}>
            {buttons}
          </Box>
        )}
      </Box>
    )
  })
}
