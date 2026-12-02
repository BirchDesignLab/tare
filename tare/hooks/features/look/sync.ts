// Which look a session keeps, and how a pick in one live session reaches the others. Pure: tested without the engine.
//
// Two places hold the choice. The plugin option (`tare.lookTheme`, settings) is what a new session loads. `$.store` is
// one file for the plugin, shared by every live session: a Keep mirrors the value there, with a time, so another live
// session (whose option was loaded before the Keep) follows it on its next tick or state change. When the engine
// refuses the option (managed settings), the store record says so (`via: 'store'`) and is the only home of the choice.

import { isLookId } from './types'
import type { LookId } from './types'

/** `$.store` key of the mirrored choice. */
export const STORE_LOOK = 'look'
/** `$.store` key of the one-time ask's answer. */
export const STORE_ASKED = 'lookAsked'

/** The mirrored choice: when it was made, and whether the option holds it too (`config`) or the store alone does (`store`). */
export type StoreLook = { look: LookId; at: number; via: 'config' | 'store' }
/** The ask's answer: a look pressed, or `keep` (the app's own look, or a dismissal). */
export type Asked = { answer: LookId | 'keep'; at: number }

export const parseStoreLook = (raw: unknown): StoreLook | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { look, at, via } = raw as Record<string, unknown>

  return isLookId(look) && typeof at === 'number' && (via === 'config' || via === 'store') ? { look, at, via } : null
}

export const parseAsked = (raw: unknown): Asked | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { answer, at } = raw as Record<string, unknown>

  return (answer === 'keep' || isLookId(answer)) && typeof at === 'number' ? { answer, at } : null
}

/**
 * The look a starting session keeps. The option wins, as it is what the person's settings say now, unless the store
 * holds the choice alone (`via: 'store'`, the engine refused the option). `mirror`: the option disagrees with a
 * `config` record, so the store is stale and the session rewrites it for the others to follow.
 */
export const startLook = (option: LookId, stored: StoreLook | null): { look: LookId; mirror: boolean } => {
  if (stored === null) return { look: option, mirror: false }
  if (stored.via === 'store') return { look: stored.look, mirror: false }

  return { look: option, mirror: stored.look !== option }
}

/** The look a live session should move to because another session's Keep is newer than what it has seen; null for none. */
export const followLook = (stored: StoreLook | null, seenAt: number, chosen: LookId): LookId | null =>
  stored !== null && stored.at > seenAt && stored.look !== chosen ? stored.look : null

/** What the pane calls a plugin: its name, or the app for the engine's own. */
export const modName = (plugin: string): string => (plugin === 'engine' || plugin === 'client' ? 'the app' : plugin)

/** The pane's warning when another plugin's look stands, which a try replaces; undefined when nothing would be replaced. */
export const replaceWarning = (owner: string | null): string | undefined =>
  owner === null || owner === 'tare' ? undefined : `Trying replaces ${modName(owner)}'s look; /reload-plugins brings it back.`
