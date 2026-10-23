// Pure rules for the router (a dispatch's prompt classified, then mapped to model and effort), the fan-out
// price and the prefix stagger's groups.
import { family, isFable } from './policy'

export const KINDS = ['lookup', 'research', 'mechanical edit', 'judgment'] as const
export type Kind = (typeof KINDS)[number]
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Route = { model: string; effort?: Effort }

const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** Read-only work on Haiku or Sonnet, anything that writes on Sonnet at least; judgment on Opus. */
export const DEFAULT_ROUTES: Record<Kind, Route> = {
  lookup: { model: 'haiku' },
  research: { model: 'sonnet', effort: 'medium' },
  'mechanical edit': { model: 'sonnet', effort: 'low' },
  judgment: { model: 'opus', effort: 'medium' },
}

/** Built-in types that only read: never above Sonnet, whatever the prompt reads like. */
export const READ_ONLY = new Set(['Explore', 'Plan', 'claude-code-guide'])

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

// A follower's first request writes about this much prefix (system prompt, tools) cold: a 5m cache write, 1.25x input.
export const PREFIX_TOKENS = 46_000
const INPUT_PER_M: Record<string, number> = { haiku: 0.1, sonnet: 2, opus: 4, fable: 10 }

export const coldPrefixCost = (model: string): number => (PREFIX_TOKENS * 1.25 * (INPUT_PER_M[family(model)] ?? 4)) / 1_000_000

/** `3 agents × ~46k cold prefix ≈ $0.69 on opus`. */
export const fanOutText = (agents: number, model: string, atLeast = false): string =>
  `${atLeast ? 'at least ' : ''}${agents} agent${agents === 1 ? '' : 's'} × ~46k cold prefix ≈ $${(agents * coldPrefixCost(model)).toFixed(2)}${atLeast ? '+' : ''} on ${family(model)}`

/** What a workflow script asks for: xhigh or max effort, Fable, how many agent() call sites, the models named. */
export const scanScript = (script: string): { level: 'xhigh' | 'max' | null; fable: boolean; sites: number; model?: string } => {
  const level = /effort\s*:\s*['"`](max)['"`]/.test(script) ? 'max' : /effort\s*:\s*['"`](xhigh)['"`]/.test(script) ? 'xhigh' : null
  const models = [...script.matchAll(/model\s*:\s*['"`]([^'"`]+)['"`]/g)].map(m => m[1] ?? '')
  const rank = (m: string): number => ['haiku', 'sonnet', 'opus', 'fable'].indexOf(family(m))
  const top = [...models].sort((a, b) => rank(b) - rank(a))[0]
  return {
    level,
    fable: models.some(isFable),
    sites: [...script.matchAll(/\bagent\s*\(/g)].length,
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
