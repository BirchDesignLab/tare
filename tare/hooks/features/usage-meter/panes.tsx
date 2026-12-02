// The /meter pane (this session, live sessions with their keeper buttons, the month) and the /meter waste pane.

import { atom, read } from 'claude-code'
import type { RenderInput } from 'claude-code'

import { guard, log } from '../../shared/guard'
import { NEUTRAL } from '../../shared/modecss'
import { activeLook } from '../look/active'
import type { State as LeanState } from '../lean-gate/state'
import { writeReport } from './commands'
import { refreshMonth } from './disk'
import { forecastSection } from './forecast'
import { hourMapAlt, hourMapSvg } from './hours'
import type { Section } from './format'
import { paneRows, paneSections, usd, wasteSections } from './format'
import { holdAny } from './keeper'
import { monthKey } from './ledger'
import { PANE, S, WASTE_PANE, agentTtl, ttl } from './live'
import type { Engine } from './live'
import type { State } from './state'

const holdAtom = atom({ plugin: 'tare', key: 'hold' } as const, null as State['hold'])
const holdsAtom = atom({ plugin: 'tare', key: 'holds' } as const, {} as State['holds'])
const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const monthAtom = atom({ plugin: 'tare', key: 'month' } as const, null as State['month'])
const keptAtom = atom({ plugin: 'tare', key: 'leanGateKept' } as const, null as LeanState['leanGateKept'])
const wasteViewAtom = atom({ plugin: 'tare', key: 'wasteView' } as const, null as State['wasteView'])

export async function currentSections($: Engine): Promise<Section[]> {
  const now = await $.clock.now()
  const t = ttl()
  const ledger = await read($, ledgerAtom)
  const month = await read($, monthAtom)
  const forecast = S.cfg.forecast && ledger !== null ? forecastSection({ ledger, month, now, tzOffset: S.tzOffset }) : undefined

  const kept = await read($, keptAtom)

  return paneSections({
    ledger,
    month,
    ...(kept === null ? {} : { kept: [{ who: 'lean-gate', tokens: kept.tokens }] }),
    ...(forecast === undefined ? {} : { forecast }),
    monthKey: monthKey(now, S.tzOffset),
    now,
    tzOffset: S.tzOffset,
    budget: S.cfg.budget,
    ttl: t,
    ttlSource:
      S.cfg.cacheTtl !== 'auto' ? 'config' : S.settingsTtl !== undefined ? 'settings' : t === undefined ? 'not learned yet' : 'learned',
    subagentTtl: agentTtl(),
    subagentTtlSource: S.settingsAgentTtl === undefined ? 'default' : 'settings',
    prices: S.prices,
    hold: await read($, holdAtom),
    holds: await read($, holdsAtom),
  })
}

export async function openPane($: Engine): Promise<string> {
  $.clock.after(0, () => void guard($, S.ctx, 'month', () => refreshMonth($)))
  // Inline above the prompt the pane opens a third of the screen tall unless asked: ask for the whole of it.
  const opened = await $.ui.open({ id: PANE, title: 'Usage meter', rows: paneRows(await currentSections($)) })

  return opened.isPlaced ? 'pane opened.' : `pane waiting: ${opened.reason}.`
}

export async function openWaste($: Engine): Promise<string> {
  await refreshMonth($)
  const now = await $.clock.now()
  const sections = wasteSections({ ledger: await read($, ledgerAtom), view: await read($, wasteViewAtom), monthKey: monthKey(now, S.tzOffset), now })
  const opened = await $.ui.open({ id: WASTE_PANE, title: 'Usage meter: waste', rows: paneRows(sections) })

  return opened.isPlaced ? 'waste pane opened.' : `waste pane waiting: ${opened.reason}.`
}

export async function meterPane($: Engine, e: RenderInput<'Pane'>) {
  const els = $.ui.resolve(e)
  const { Box, Button, Text } = els
  const sections = await currentSections($)
  const hasSvg = e.surface !== 'terminal' && 'Svg' in els
  const look = hasSvg ? await activeLook($) : undefined

  return (
    <Box flexDirection="column" gap={1}>
      {sections.map(section => (
        <Box key={`section-${section.heading}`} flexDirection="column">
          <Text weight="bold">{section.heading}</Text>
          {hasSvg && section.id === 'hours' && (
            <els.Svg key="hours-map" source={hourMapSvg(section.grid ?? [], look?.modes ?? NEUTRAL)} alt={hourMapAlt(section.grid ?? [])} width={340} height={96} />
          )}
          {(section.id === 'hours' && hasSvg ? section.rows.slice(-1) : section.rows).map(row =>
            typeof row === 'string' ? (
              <Text wrap="wrap">{row}</Text>
            ) : (
              <Box key={`row-${row.sessionId}`} flexDirection="row" gap={1}>
                <Text wrap="wrap">{row.text}</Text>
                {row.hold !== null ? (
                  <Button key={`release-${row.sessionId}`} label="Release" plain dimColor onPress={() => holdAny($, row.sessionId, null)} />
                ) : row.canPing ? (
                  [
                    <Button key={`warm-${row.sessionId}`} label={row.ping === undefined ? 'Keep warm' : `Keep warm · ${usd(row.ping)}`} plain dimColor onPress={() => holdAny($, row.sessionId, 'warm')} />,
                    <Button key={`go-${row.sessionId}`} label="Let it cool" plain dimColor onPress={() => holdAny($, row.sessionId, 'let-go')} />,
                  ]
                ) : null}
              </Box>
            ),
          )}
        </Box>
      ))}
      <Box flexDirection="row" gap={2}>
        <Button key="refresh" label="Refresh" onPress={() => refreshMonth($).catch(err => log($, S.ctx, `month: ${String(err)}`))} />
        <Button
          key="report"
          label="Write report"
          onPress={() =>
            writeReport($, undefined).then(
              text => $.ui.toast(text, { timeoutMs: 10_000 }),
              err => $.ui.toast(`Report failed: ${String(err)}`),
            )
          }
        />
        <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
      </Box>
    </Box>
  )
}

export async function wastePane($: Engine, e: RenderInput<'Pane'>) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const now = await $.clock.now()
  const sections = wasteSections({ ledger: await read($, ledgerAtom), view: await read($, wasteViewAtom), monthKey: monthKey(now, S.tzOffset), now })

  return (
    <Box flexDirection="column" gap={1}>
      {sections.map(section => (
        <Box key={`waste-${section.heading}`} flexDirection="column">
          <Text weight="bold">{section.heading}</Text>
          {section.rows.map(row => (
            <Text wrap="wrap">{typeof row === 'string' ? row : row.text}</Text>
          ))}
        </Box>
      ))}
      <Box flexDirection="row" gap={2}>
        <Button key="refresh" label="Refresh" onPress={() => refreshMonth($).catch(err => log($, S.ctx, `month: ${String(err)}`))} />
        <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: WASTE_PANE })} />
      </Box>
    </Box>
  )
}
