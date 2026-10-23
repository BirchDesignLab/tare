// lean-gate's $.state contract: what the band, the pane and the status entry draw from.
// The on-list itself is kept in $.store as `on`, last session's figures per repo as `last:<repo root>`.

export type GroupKind = 'plugin' | 'mcp' | 'skills' | 'agents' | 'mod'

/** Keys that are on: everywhere, and per repository root (forward slashes). */
export type OnList = { global: string[]; repos: Record<string, string[]> }

/** One group of extensions as this session has seen it: a plugin, an MCP server, a set of skills or agents, a mod. */
export type GroupRow = {
  key: string
  label: string
  kind: GroupKind
  skills: number
  tools: number
  agents: number
  mods: number
  /** Characters the group puts in a request while on, about four to a token. */
  chars: number
  state: 'global' | 'repo' | 'off'
}

export type GateView = {
  repoRoot: string | null
  groups: GroupRow[]
  offCount: number
  offChars: number
  /** True while some figures are last session's, before this session's first request lists its own. */
  isEstimate: boolean
  /**
   * True where lean-gate joined after the session's first prompt: what is off is refused, but the listings
   * already in the conversation stay as sent, since rewriting them would cost a full prompt-cache rebuild.
   */
  isLate: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'lean-gate': {
      view: GateView | null
      isBandHidden: boolean
      /** Main-thread prompts since lean-gate loaded: the band shows until the second, since the desktop starts a session's engine only at the first. */
      turnsSeen: number
    }
  }
}
