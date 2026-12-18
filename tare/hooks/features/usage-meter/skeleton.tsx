// The meter's small surfaces: the cache clock and price beside the prompt, the weight chip on tool rows, "What did this
// cost?" in the right-click menu, and the spinner's suffix. Each is a function the hooks in index.tsx call with their
// `$` (a declaration, so the engine's scan follows it); the hook itself keeps `next`.

import { atom, read } from 'claude-code'
import type { RenderElement, RenderInput } from 'claude-code'

import { coolingMs } from '../../shared/scale'
import { weightText } from '../../shared/weight'
import { tokensOfText } from './cache'
import { WIDTH } from './cacheclock'
import { mainContext, nextCallCost, ttlMs, usd } from './format'
import { cacheAtOf, isKeptNow } from './keeper'
import { S, ttl } from './live'
import type { Engine } from './live'
import { openPane } from './panes'
import type { State } from './state'
import { besideMoved } from './statusline'

const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const turnAtom = atom({ plugin: 'tare', key: 'usageMeterTurn' } as const, null as State['usageMeterTurn'])
const costAtom = atom({ plugin: 'tare', key: 'usageMeterCost' } as const, null as State['usageMeterCost'])

/** The cache clock needs a context worth keeping warm: the same floor as the status entry's `cache` segment. */
const CLOCK_FLOOR = 20_000

/**
 * BesidePrompt: the cache clock (a Client, so it ticks by itself) over the next call's price, which turns to the cold
 * price within the TTL's cooling window and when cold. Undefined when there is nothing to say (a turn is running, no
 * TTL or call known yet, no room): the hook then answers `next(e)`.
 */
export async function besideCell($: Engine, e: RenderInput<'BesidePrompt'>) {
  // While a turn runs the cell is blank by design and the footer hides `cache` itself: no word on whether it draws.
  if (e.props.isWorking) return undefined
  const cell = await drawCell($, e)
  besideMoved($, cell !== undefined)

  return cell
}

async function drawCell($: Engine, e: RenderInput<'BesidePrompt'>) {
  if (e.props.maxColumns < WIDTH) return undefined
  const l = await read($, ledgerAtom)
  const t = ttl()
  const cacheAt = l === null ? undefined : cacheAtOf(l)
  const ctx = l === null ? 0 : (mainContext(l) ?? 0)
  if (l === null || t === undefined || cacheAt === undefined || ctx < CLOCK_FLOOR) return undefined
  const price = nextCallCost(S.prices, l.last.mainModel ?? '', ctx, t)
  const els = $.ui.resolve(e)
  if (!('Client' in els)) return undefined
  const { Box, Client } = els

  return (
    <Box flexDirection="column">
      <Client
        key="cache-clock"
        module="./cacheclock.tsx"
        props={{ view: 'beside', coldAt: cacheAt + ttlMs(t), cooling: coolingMs(t), next: usd(price.warm), cold: usd(price.cold), isKept: await isKeptNow($, l) }}
        width={WIDTH}
        height={2}
      />
    </Box>
  )
}

/** A result's weight in tokens: the text in every string of it, a quarter of a token a character. */
export const outputTokens = (output: unknown, depth = 0): number => {
  if (typeof output === 'string') return tokensOfText(output)
  if (depth > 6 || typeof output !== 'object' || output === null) return 0
  const values = Array.isArray(output) ? output : Object.values(output)

  return values.reduce<number>((sum, value) => sum + outputTokens(value, depth + 1), 0)
}


/** The chip on a tool row: the weight from 5k tokens up, `report 2.4k` for an agent's whole report. Never a price. */
export const chipOf = (tool: string, tokens: number): string | undefined =>
  tool === 'Agent' ? (tokens > 0 ? `report ${weightText(tokens)}` : undefined) : tokens >= 5000 ? weightText(tokens) : undefined

/** ToolUse: the engine's row with the chip beside it, or the row alone. */
export async function withChip($: Engine, e: RenderInput<'ToolUse'>, row: RenderElement) {
  if (e.props.isRunning || e.props.output === undefined) return row
  const chip = chipOf(e.props.tool, outputTokens(e.props.output))
  if (chip === undefined) return row
  const { Box, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="row" gap={1}>
      {row}
      <Text key="weight" dimColor>
        {chip}
      </Text>
    </Box>
  )
}

/**
 * ContextMenu: "What did this cost?" with the last turn's price under it, precomputed from the ledger. The hook is matched
 * to a right-click on a reply (index.tsx); the price is the last turn's, not the clicked reply's, and the line says so.
 */
export async function costRow($: Engine, e: RenderInput<'ContextMenu'>) {
  const cost = await read($, costAtom)
  if (cost === null) return undefined
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column">
      <Button key="cost" onPress={() => openPane($).then(() => undefined)}>
        What did this cost? <Text dimColor>{`Last turn: ${cost.text}`}</Text>
      </Button>
    </Box>
  )
}

/** The spinner's suffix: the engine's own (an ellipsis), then `· 9 calls · $0.31 this turn`; undefined before the turn's first call. */
export async function spinnerSuffix($: Engine, e: RenderInput<'Spinner'>): Promise<string | undefined> {
  const turn = await read($, turnAtom)
  if (turn === null || turn.calls === 0) return undefined

  return `${e.props.suffix} · ${turn.calls} call${turn.calls === 1 ? '' : 's'} · ${usd(turn.cost)} this turn`
}
