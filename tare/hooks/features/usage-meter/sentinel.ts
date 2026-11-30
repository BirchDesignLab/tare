// The sentinel: a price tag before a command that rewrites a warm cache, and the cold-send guard before a prompt
// that would write a big cold cache again.

import { atom, read } from 'claude-code'

import { mainContext, nextCallCost, tok, ttlMs, usd } from './format'
import { cacheAtOf } from './keeper'
import { S, canHandOff, ttl } from './live'
import type { Engine } from './live'
import { rebuildCost } from './pricing'
import type { State } from './state'

const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])

export type PriceChoice = 'run' | 'later' | 'not now'
export type ColdChoice = 'send' | 'compact' | 'cancel' | 'handoff'

/** The sentinel's price tag before a command that rewrites a warm cache, or may. */
export async function priceTag($: Engine, command: string): Promise<PriceChoice> {
  const l = await read($, ledgerAtom)
  const t = ttl()
  const cacheAt = l === null ? undefined : cacheAtOf(l)
  const now = await $.clock.now()
  const ctx = l === null ? 0 : (mainContext(l) ?? 0)
  if (l === null || t === undefined || cacheAt === undefined || now >= cacheAt + ttlMs(t) || ctx < S.cfg.cacheAlertTokens) return 'run'
  const model = l.last.mainModel ?? ''
  // The terminal asks before /model itself; an effort change on a 5.5 model keeps the cache.
  if (command === 'model' && (await $.session.surfaces()).includes('terminal')) return 'run'
  if (command === 'effort' && /-5-5/.test(model)) return 'run'

  return askPrice($, command, ctx, rebuildCost(S.prices, model, ctx, t))
}

export async function askPrice($: Engine, command: string, ctx: number, cost: number, tag = ''): Promise<PriceChoice> {
  const verb = command === 'reload-plugins' || command === 'mcp' ? 'may rewrite' : 'rewrites'
  const answer = await $.ui
    .ask(`${tag}/${command} ${verb} ${tok(ctx)} cached tokens, about ${usd(cost)}. Run it now?`, [
      'Run it now',
      'After the next /clear',
      'Not now',
    ])
    .catch(() => 'Run it now')

  return answer === 'Run it now' ? 'run' : answer === 'After the next /clear' ? 'later' : 'not now'
}

export async function askCold($: Engine, ctx: number, price: { cold: number; warm: number }, canHandOffNow: boolean, tag = ''): Promise<ColdChoice> {
  const answer = await $.ui
    .ask(
      `${tag}The cache is cold on ${tok(ctx)}: this prompt writes it again, about ${usd(price.cold)} (a warm call reads it for ${usd(price.warm)}). Send it?`,
      ['Send', 'Compact first', ...(canHandOffNow ? ['Hand off instead'] : []), 'Cancel'],
    )
    .catch(() => 'Send')

  return answer === 'Compact first' ? 'compact' : answer === 'Hand off instead' ? 'handoff' : answer === 'Cancel' ? 'cancel' : 'send'
}

/** The cold-send guard: a prompt about to rewrite a big cold cache asks first. */
export async function coldSend($: Engine): Promise<ColdChoice> {
  const l = await read($, ledgerAtom)
  const t = ttl()
  const cacheAt = l === null ? undefined : cacheAtOf(l)
  const ctx = l === null ? 0 : (mainContext(l) ?? 0)
  const now = await $.clock.now()
  if (S.cfg.coldSendTokens <= 0 || l === null || t === undefined || cacheAt === undefined) return 'send'
  if (now < cacheAt + ttlMs(t) || ctx < S.cfg.coldSendTokens) return 'send'

  return askCold($, ctx, nextCallCost(S.prices, l.last.mainModel ?? '', ctx, t), canHandOff())
}
