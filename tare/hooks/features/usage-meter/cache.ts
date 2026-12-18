// The cache pack: the keeper's ping plan, the sentinel's miss causes and the waste tallies. Pure functions; register.tsx
// wires them to the engine. Waste classes follow scripts/analysis/waste-census.mjs, so the live view and the census agree.
import type { ModelUsage } from 'claude-code'

import type { Hold, Keeper, Ledger, MissCause, Tally, Waste } from './state'
import { contextOf, priceOf, rebuildCost } from './pricing'
import type { CacheTtl, PriceRow } from './pricing'

const MINUTE = 60_000

export const ttlMsOf = (ttl: CacheTtl): number => (ttl === '1h' ? 60 : 5) * MINUTE

export const emptyTally = (): Tally => ({ n: 0, tokens: 0, cost: 0 })

export const addTally = (t: Tally | undefined, n: number, tokens: number, cost: number): Tally => {
  const a = t ?? emptyTally()

  return { n: a.n + n, tokens: a.tokens + tokens, cost: a.cost + cost }
}

export const emptyWaste = (): Waste => ({ misses: {}, polls: emptyTally(), errors: emptyTally(), carry: {} })

export const emptyKeeper = (): Keeper => ({ pings: 0, pingCost: 0, saves: 0, saved: 0, gapPings: 0, dayPings: 0, work: { agents: 0, shells: 0 } })

export const wasteOf = (l: Ledger): Waste => l.waste ?? emptyWaste()
export const keeperOf = (l: Ledger): Keeper => l.keeper ?? emptyKeeper()

/** FNV-1a over a string: enough to tell two request shapes apart. */
export const hashOf = (text: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }

  return (h >>> 0).toString(16)
}

// Shell command classes, first match wins: the census's table.
const SHELL_CLASSES: readonly [string, RegExp][] = [
  ['test', /\b(vitest|jest|pytest|mocha|playwright|go test|cargo test|dotnet test|(npm|pnpm|yarn|bun)( run)? test|claude(\.exe)? plugin test)\b/],
  ['build/lint', /\b(tsc|eslint|biome|prettier|dotnet build|msbuild|webpack|vite build|next build|cargo build|gradle|mvn|(npm|pnpm|yarn|bun)( run)? (build|lint|typecheck|check)|plugin validate)\b/],
  ['sleep/wait', /\b(sleep \d|Start-Sleep|timeout \/t|Wait-Process|until .*; do)/],
  ['status poll', /\b(git fetch|git status|gh (pr|run) (checks|view|list|watch)|gh api)\b/],
  ['git', /\bgit\b/],
  ['gh', /\bgh\b/],
  ['read/search', /\b(cat|head|tail|sed -n|grep|rg|find|ls|Get-Content|Select-String|Get-ChildItem|wc)\b/],
  ['script', /\b(node|python|python3|py|npx|pwsh|powershell)\b/],
]

export const shellClass = (command: string): string => (SHELL_CLASSES.find(([, re]) => re.test(command)) ?? ['other'])[0]

const SHELLS = new Set(['Bash', 'PowerShell'])

/** The carry key of a tool call: the tool, a shell call by its command class, an MCP tool by its server. */
export const toolKey = (tool: string, command?: string): string =>
  SHELLS.has(tool) ? `${tool}:${shellClass(command ?? '')}` : tool.startsWith('mcp__') ? `mcp:${tool.split('__')[1] ?? '?'}` : tool

export const isPoll = (key: string): boolean => key.endsWith(':sleep/wait') || key.endsWith(':status poll')

/** A result's tokens as the census estimates them: characters / 4. */
export const tokensOfText = (text: string): number => Math.round(text.length / 4)

/** Every later main call reads the held tool results again: each key's held tokens at this call's read price. */
export const chargeCarry = (w: Waste, table: readonly PriceRow[], model: string, ctx: number): Waste => {
  const read = priceOf(table, model, ctx).read
  const carry: Record<string, Tally> = {}
  for (const [key, t] of Object.entries(w.carry)) carry[key] = { ...t, cost: t.cost + (t.tokens * read) / 1e6 }

  return { ...w, carry }
}

export const holdCarry = (w: Waste, key: string, tokens: number): Waste => ({
  ...w,
  carry: { ...w.carry, [key]: addTally(w.carry[key], 1, tokens, 0) },
})

/** A compaction drops every held result: the tallies keep their cost, the held tokens go. */
export const dropCarry = (w: Waste): Waste => {
  const carry: Record<string, Tally> = {}
  for (const [key, t] of Object.entries(w.carry)) carry[key] = { ...t, tokens: 0 }

  return { ...w, carry }
}

/** What the main thread looked like at one request: compared across requests to name a miss. */
export type Shape = { model: string; effort?: string; tools?: string; system?: string; compactions: number }

export type MissInput = {
  usage: ModelUsage
  now: number
  ttl: CacheTtl | undefined
  /** When the cache was last written or read by the main thread or a ping; undefined before this process's first call. */
  cacheAt: number | undefined
  prev: Shape | undefined
  shape: Shape
  /** The process found this session's ledger at start: a resume. */
  isResumed: boolean
}

/** A main call that wrote most of a context over 20k tokens to the cache again, and its likely cause; else undefined. */
export const missOf = (m: MissInput): MissCause | undefined => {
  const ctx = contextOf(m.usage)
  if (ctx < 20_000 || m.usage.cache_creation_input_tokens < 0.5 * ctx) return undefined
  if (m.cacheAt === undefined) return m.isResumed ? 'resume' : undefined
  if (m.prev !== undefined && m.shape.compactions !== m.prev.compactions) return 'compaction'
  if (m.ttl !== undefined && m.now - m.cacheAt >= ttlMsOf(m.ttl)) return 'idle past TTL'
  if (m.prev === undefined) return m.isResumed ? 'resume' : undefined
  if (m.shape.model !== m.prev.model) return 'model switch'
  if (m.shape.effort !== m.prev.effort && !/-5-5/.test(m.shape.model)) return 'effort change'
  if (m.shape.tools !== undefined && m.prev.tools !== undefined && m.shape.tools !== m.prev.tools) return 'tools changed'
  if (m.shape.system !== undefined && m.prev.system !== undefined && m.shape.system !== m.prev.system) return 'system prompt changed'

  return 'unknown'
}

/** What a miss cost over a warm read of the same tokens. */
export const missCost = (table: readonly PriceRow[], model: string, u: ModelUsage, ttl: CacheTtl | undefined): number =>
  rebuildCost(table, model, u.cache_creation_input_tokens, ttl)

/** Causes a person could have avoided, or an engine bug: a toast names them; a lapse past the TTL or a compaction is expected. */
export const isAvoidable = (cause: MissCause): boolean => cause !== 'idle past TTL' && cause !== 'compaction'

export type KeeperPolicy = 'auto' | 'by hand' | 'off'

export type PlanInput = {
  now: number
  policy: KeeperPolicy
  ttl: CacheTtl | undefined
  cacheAt: number | undefined
  ctx: number
  floor: number
  isWorking: boolean
  work: { agents: number; shells: number }
  hold: Hold['hold']
  gapPings: number
  /** Pings sent on the Keep warm in force. A real call does not reset it: only a new Keep warm does. */
  holdPings?: number
  /** How the Keep warm in force last stopped (`holdStopOf`): it pings no more until pressed again, or until a real call for `nothing-to-fork`. */
  holdStop?: HoldStop
  dayPings: number
  maxGapPings: number
  isUsualHour: boolean
  /** The person typed into the prompt box this recently (ms ago). */
  typedAgoMs?: number
  lastPingAt?: number
}

/** Why a Keep warm stopped: its ping failed, found no cache, or the host had nothing to fork with. */
export type HoldStop = 'failed' | 'missed' | 'nothing-to-fork'

const HOLD_STOP_REASON: Record<HoldStop, string> = {
  failed: 'the ping failed',
  missed: 'the ping missed the cache',
  'nothing-to-fork': 'nothing to fork until you send a message',
}

/** The words for a stopped Keep warm (the plan's reason, and the band's). */
export const holdStopSays = (stop: HoldStop): string => HOLD_STOP_REASON[stop]

export type Plan = {
  /** Ping now. */
  ping: boolean
  /** Why it pings or will ping (`kept warm`, `work running`, `likely back`, `typing`), or why it will not. */
  reason: string
  /** Whether a ping is planned before the cache lapses. */
  willPing: boolean
  /** When the planned ping goes out. */
  at?: number
}

const DAY_CAP = 24
/** The gap count that stops the keeper until the next real call. */
export const STOPPED = 99
// Pings while something says the session will be back: one an hour for up to 12 hours. A Keep warm gets these 12
// once, not once per idle gap: a call nobody typed (a wake-up, a digest) ends the gap but is not the person coming
// back, and must not hand an abandoned session another 12.
export const HELD_CAP = 12

export const leadOf = (ttl: CacheTtl): number => (ttl === '1h' ? 5 * MINUTE : 60_000)

/** Whether the keeper pings now, and what it plans for this idle gap. */
export const planPing = (p: PlanInput): Plan => {
  const none = (reason: string): Plan => ({ ping: false, willPing: false, reason })
  if (p.policy === 'off') return none('keeper off')
  if (p.ttl === undefined || p.cacheAt === undefined) return none('cache TTL unknown')
  if (p.isWorking) return none('a turn is running')
  const left = p.cacheAt + ttlMsOf(p.ttl) - p.now
  if (left <= 0) return none('cache cold')
  if (p.hold === 'let-go') return none('let cool')
  if (p.dayPings >= DAY_CAP) return none('daily ping cap reached')
  const isWorkRunning = p.work.agents + p.work.shells > 0
  // By hand spends only on Keep warm: running work, typing and usual hours ping under auto alone.
  const [reason, cap]: [string | undefined, number] =
    p.hold === 'warm'
      ? ['kept warm', HELD_CAP]
      : p.ctx < p.floor || p.policy === 'by hand'
        ? [undefined, 0]
        : isWorkRunning
          ? ['work running', HELD_CAP]
          : p.policy === 'auto' && p.ttl === '1h' && p.isUsualHour
            ? ['likely back', p.maxGapPings]
            : [undefined, 0]
  // Typing into a session whose cache lapses before the prompt likely goes: warm it first. Only within the keeper's
  // own lead (5 minutes on 1h, 1 on 5m): with more left the prompt itself reads the cache, and every keystroke and
  // tick asks again, so a long draft still gets its ping.
  const isTyping =
    p.policy === 'auto' &&
    p.ctx >= p.floor &&
    p.typedAgoMs !== undefined &&
    p.typedAgoMs < 60_000 &&
    left < leadOf(p.ttl) &&
    // A ping that found no cache, failed or had nothing to fork stopped the keeper for this gap: typing too.
    p.gapPings < STOPPED &&
    (p.lastPingAt === undefined || p.now - p.lastPingAt > 2 * MINUTE)
  if (isTyping) return { ping: true, willPing: true, reason: 'typing', at: p.now }
  if (reason === undefined) {
    return none(p.ctx < p.floor ? 'context under the floor' : p.policy === 'by hand' ? 'by hand' : p.ttl === '5m' ? 'no work running' : 'outside usual hours')
  }
  // A ping that found no cache, failed, or had nothing to fork stops the auto policy until the next real call. A Keep warm
  // has its own stop (#77): a new press is a new hold and gets one fresh try, except where there was nothing to fork.
  if (p.hold === 'warm' && p.holdStop !== undefined) return none(HOLD_STOP_REASON[p.holdStop])
  if (p.hold !== 'warm' && p.gapPings >= STOPPED) return none('stopped for this gap')
  if (p.hold === 'warm') {
    if ((p.holdPings ?? 0) >= cap) return none(`${reason}: ${cap} pings on this Keep warm`)
  } else if (p.gapPings >= cap) return none(`${reason}: ${cap} pings this gap`)
  const at = p.cacheAt + ttlMsOf(p.ttl) - leadOf(p.ttl)

  return { ping: p.now >= at, willPing: true, reason, at }
}

/** Whether the hour of a local time is one the person usually prompts in, from the prompt counts per hour. */
export const isUsualHour = (hours: readonly number[], hour: number): boolean => {
  const total = hours.reduce((sum, n) => sum + n, 0)
  if (total < 50) return hour >= 7 && hour <= 23

  return (hours[hour] ?? 0) >= total * 0.02
}

export const sumWaste = (all: readonly Waste[]): Waste =>
  all.reduce<Waste>((acc, w) => {
    const misses = { ...acc.misses }
    for (const [cause, t] of Object.entries(w.misses) as [MissCause, Tally][]) misses[cause] = addTally(misses[cause], t.n, t.tokens, t.cost)
    const carry = { ...acc.carry }
    for (const [key, t] of Object.entries(w.carry)) carry[key] = addTally(carry[key], t.n, t.tokens, t.cost)

    return {
      misses,
      polls: addTally(acc.polls, w.polls.n, w.polls.tokens, w.polls.cost),
      errors: addTally(acc.errors, w.errors.n, w.errors.tokens, w.errors.cost),
      carry,
    }
  }, emptyWaste())

export const sumKeepers = (all: readonly Keeper[]): Keeper =>
  all.reduce<Keeper>(
    (acc, k) => ({
      ...acc,
      pings: acc.pings + k.pings,
      pingCost: acc.pingCost + k.pingCost,
      saves: acc.saves + k.saves,
      saved: acc.saved + k.saved,
    }),
    emptyKeeper(),
  )
