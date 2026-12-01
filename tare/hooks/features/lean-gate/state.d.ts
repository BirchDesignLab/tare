// lean-gate's $.state values: what the band, the pane and the status segment draw from, and what a reload must find
// again. The on-list itself is kept in $.store as `on`, last session's figures per repo as `last:<repo root>`.

export type GroupKind = 'plugin' | 'mcp' | 'skills' | 'agents' | 'mod' | 'tool' | 'trim'

/** One way a key can stand. */
export type Where = 'global' | 'repo' | 'off' | 'off-repo'

/**
 * Keys that are on: everywhere, and per repository root (forward slashes); and keys that are off, everywhere
 * (only a built-in tool, on by default, needs it) and per repository root (off here though on everywhere).
 */
export type OnList = {
  global: string[]
  repos: Record<string, string[]>
  off: { global: string[]; repos: Record<string, string[]> }
}

/** One group as this session has seen it: a plugin, an MCP server, a set of skills or agents, a mod, a built-in tool. */
export type GroupRow = {
  key: string
  label: string
  kind: GroupKind
  skills: number
  tools: number
  agents: number
  mods: number
  /** Hook contexts the group's classic hooks wrote. */
  hooks: number
  /** Characters the group puts in a request while on, about four to a token; for a trim, the characters it saves. */
  chars: number
  state: Where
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
  /** Built-in tools whose description is trimmed here, and the characters that saves. */
  trimmed: number
  trimmedChars: number
  /** Tools sessions in this repo loaded late through ToolSearch, newest first: the band's tip to put them in front. */
  lateLoads: { tool: string; tokens: number; at: number }[]
}

/**
 * What lean-gate answered one ask: the engine's own, a text of its own (null: left out), or a tool moved behind
 * ToolSearch or in front, its description trimmed, or both.
 */
export type Answer = 'as-given' | { text: string | null } | { isDeferred?: boolean; description?: string }

/**
 * The answers given in one conversation, by what was asked (an attachment by its text's fingerprint, a tool by
 * name), in the order asked, so a reload answers each again as it was answered and the prompt stays as sent.
 */
export type Answers = {
  session: string
  byAsk: Record<string, Answer[]>
  /** False where lean-gate v0.2 first saw the conversation after it began: hook contexts and built-in tools stay as sent. */
  isFresh: boolean
}

/** One thing /lean audit found in an instruction file: a dead path or command, or a line said again. */
export type AuditFinding = { kind: 'path' | 'command' | 'duplicate'; line: number; text: string }

/** One instruction file loaded into every request, as /lean audit read it. */
export type AuditFile = { path: string; label: string; chars: number; findings: AuditFinding[] }

/** /lean audit's result: files biggest first, their characters in all, and what it could not check. */
export type AuditView = { files: AuditFile[]; chars: number; notes: string[]; isDemo?: boolean }

/** The keys this feature adds to tare's $.state, inlined into PluginState['tare'] by scripts/build/manifest.mjs. */
export interface State {
  view: GateView | null
  isBandHidden: boolean
  /** `/lean demo band`: the session-open band is up with sample figures, whatever the real one's state. Never persisted as a setting. */
  isDemoBand: boolean
  /** Main-thread prompts since lean-gate loaded: the band shows until the second, since the desktop starts a session's engine only at the first. */
  turnsSeen: number
  /** What the model was not shown, by group and item, so turning a group on mid-session can tell it (lean-gate's `held`). */
  leanGateHeld: Record<string, Record<string, string>>
  /** Groups turned on or off since the last prompt, to be told beside the next. */
  pending: { key: string; isOn: boolean }[]
  answers: Answers | null
  /** The last /lean audit (or its demo), for its pane. */
  leanGateAudit: AuditView | null
}
