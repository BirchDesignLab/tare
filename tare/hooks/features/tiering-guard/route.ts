// Pure rules for the router (a dispatch's prompt classified, then mapped to model and effort), the fan-out
// price and the prefix stagger's groups.
import { family, isFable } from './policy'
import { FALLBACK_NAME } from '../../shared/prices'
import { inputPrice } from './price'

export const KINDS = ['lookup', 'research', 'mechanical edit', 'judgment'] as const
export type Kind = (typeof KINDS)[number]
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Route = { model: string; effort?: Effort }

const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** Read-only work on Haiku or Sonnet, anything that writes on Sonnet at least; judgment on Opus at high. */
export const DEFAULT_ROUTES: Record<Kind, Route> = {
  lookup: { model: 'haiku' },
  research: { model: 'sonnet', effort: 'medium' },
  'mechanical edit': { model: 'sonnet', effort: 'low' },
  judgment: { model: 'opus', effort: 'high' },
}

/** Built-in types that only look things up: never above Sonnet. Plan is not here: a plan is judgment. */
export const READ_ONLY = new Set(['Explore', 'claude-code-guide'])

/** An effort the caller gave that says the task is deep: it is routed as judgment, with no classification. */
export const DEEP: readonly string[] = ['high', 'xhigh', 'max']

/** `sonnet medium`, `haiku`, `claude-opus-5-5 high`. */
export const parseRoute = (text: string): Route | undefined => {
  const [model, effort, ...rest] = text.trim().split(/\s+/)
  if (model === undefined || model === '' || rest.length > 0) return undefined
  if (effort === undefined) return { model }
  return EFFORTS.includes(effort) ? { model, effort: effort as Effort } : undefined
}

export const routeText = (r: Route): string => (r.effort === undefined ? r.model : `${r.model} ${r.effort}`)

/** The user's routes merged over the built-in ones; a bad value keeps the built-in routes and says why. */
export const parseRoutes = (json: string): { routes: Record<Kind, Route>; error?: string } => {
  if (json.trim() === '') return { routes: DEFAULT_ROUTES }
  try {
    const parsed: unknown = JSON.parse(json)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    const own: Partial<Record<Kind, Route>> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (!(KINDS as readonly string[]).includes(k)) throw new Error(`unknown kind ${k}; kinds are ${KINDS.join(', ')}`)
      const r = typeof v === 'string' ? parseRoute(v) : undefined
      if (r === undefined) throw new Error(`${k}: "${String(v)}" is not "<model> [low|medium|high|xhigh|max]"`)
      own[k as Kind] = r
    }
    return { routes: { ...DEFAULT_ROUTES, ...own } }
  } catch (err) {
    return { routes: DEFAULT_ROUTES, error: `routeModels: ${(err as Error).message}; using the built-in routes` }
  }
}

/** What the classifier reads: the description and the head of the prompt (the task is said early). */
export const classifyText = (description: string, prompt: string): string =>
  `A subagent task. Pick how much model it needs: lookup (find or list something), research (read and explain), mechanical edit (a change already fully specified), judgment (design, debugging, review, anything open).\n\nDescription: ${description}\n\nTask:\n${prompt.slice(0, 4000)}`

/** The route for a kind and type: read-only types capped at Sonnet; Fable, when blocked, falls back (undefined). */
export const routeFor = (
  routes: Record<Kind, Route>,
  kind: Kind,
  subagentType: string,
  blockFable: boolean,
): { route: Route; capped: boolean } | undefined => {
  const r = routes[kind]
  if (blockFable && isFable(r.model)) return undefined
  const f = family(r.model)
  if (READ_ONLY.has(subagentType) && (f === 'opus' || f === 'fable')) return { route: { ...r, model: 'sonnet' }, capped: true }
  return { route: r, capped: false }
}

/** `research: sonnet medium` (capped read-only types say so), appended to the agent's description. */
export const tag = (kind: Kind, r: Route, capped: boolean): string => `[${kind}: ${routeText(r)}${capped ? ', read-only cap' : ''}]`

/** The tag when the caller's own effort chose the route: `[effort xhigh asked: opus]`. */
export const askedTag = (effort: string, r: Route, capped: boolean): string => `[effort ${effort} asked: ${r.model}${capped ? ', read-only cap' : ''}]`

/** What is said when an agent is launched on a model it did not name: `find loader: haiku (lookup)`. */
export const launchText = (description: string, route: string, why: string): string => `${description}: ${route} (${why})`

// A follower's first request writes about this much prefix (system prompt, tools) cold: a 5m cache write, 1.25x input.
export const PREFIX_TOKENS = 46_000

/** A bare family name is priced as the model it stands for (shared/prices.ts ALIASES); an unknown model as Opus 5.5. */
export const coldPrefixCost = (model: string): number => (PREFIX_TOKENS * 1.25 * inputPrice(model).in) / 1_000_000

/** `3 agents × ~46k cold prefix ≈ $0.69 on opus`; an unknown model's price says it is an estimate. */
export const fanOutText = (agents: number, model: string, atLeast = false): string =>
  `${atLeast ? 'at least ' : ''}${agents} agent${agents === 1 ? '' : 's'} × ~46k cold prefix ≈ $${(agents * coldPrefixCost(model)).toFixed(2)}${atLeast ? '+' : ''} on ${family(model)}${inputPrice(model).isEstimate ? ` (est.: priced as ${FALLBACK_NAME})` : ''}`

/**
 * What a workflow script asks for: xhigh or max effort, Fable, how many agent() call sites, the models named, and
 * whether it fans out (a loop, a map, parallel or pipeline), in which case the call sites are only a floor.
 */
export const scanScript = (script: string): { level: 'xhigh' | 'max' | null; fable: boolean; sites: number; fans: boolean; model?: string } => {
  const level = /effort\s*:\s*['"`](max)['"`]/.test(script) ? 'max' : /effort\s*:\s*['"`](xhigh)['"`]/.test(script) ? 'xhigh' : null
  const models = [...script.matchAll(/model\s*:\s*['"`]([^'"`]+)['"`]/g)].map(m => m[1] ?? '')
  const rank = (m: string): number => ['haiku', 'sonnet', 'opus', 'fable'].indexOf(family(m))
  const top = [...models].sort((a, b) => rank(b) - rank(a))[0]
  return {
    level,
    fable: models.some(isFable),
    sites: [...script.matchAll(/\bagent\s*\(/g)].length,
    fans: /\b(parallel|pipeline)\s*\(|\.(map|forEach)\s*\(|\b(for|while)\s*\(/.test(script),
    ...(top === undefined ? {} : { model: top }),
  }
}

/** The script at effort high: every xhigh or max effort lowered. */
export const scriptAtHigh = (script: string): string => script.replace(/(effort\s*:\s*)(['"`])(xhigh|max)\2/g, '$1$2high$2')

// Siblings spawned together share their prefix only once the first one's request has written it. A follower
// (same parent, type and model) waits for the leader's first streamed chunk, at most until HOLD_MS after the
// leader joined; past that the group is stale and the next spawn leads a new one.
export const HOLD_MS = 7_000

type Group = { at: number; open: boolean; opened: Promise<void>; release: () => void }

export class Stagger {
  private groups = new Map<string, Group>()
  private leaders = new Map<string, Group>()

  join(key: string, now: number): { role: 'lead'; group: Group } | { role: 'follow'; opened: Promise<void>; waitMs: number } {
    const g = this.groups.get(key)
    if (g !== undefined && !g.open && now - g.at < HOLD_MS) return { role: 'follow', opened: g.opened, waitMs: g.at + HOLD_MS - now }
    let release = (): void => {}
    const opened = new Promise<void>(r => (release = r))
    const group: Group = { at: now, open: false, opened, release: () => {} }
    group.release = () => {
      group.open = true
      release()
    }
    this.groups.set(key, group)
    return { role: 'lead', group }
  }

  /** The leader started: its first streamed chunk opens the group. No agent id (refused, remote): open now. */
  led(group: Group, agentId: string | undefined): void {
    if (agentId === undefined) group.release()
    else this.leaders.set(agentId, group)
  }

  /** Called on a loop's step: true when this agent leads a group still closed. */
  isLeader(agentId: string | undefined): boolean {
    return agentId !== undefined && this.leaders.has(agentId)
  }

  opened(agentId: string): void {
    this.leaders.get(agentId)?.release()
    this.leaders.delete(agentId)
  }
}
