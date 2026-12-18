// sessions' $.state values: the rows the /sessions pane draws, read from the presence files when it opens.

/** One row of the pane. */
export type SessionsRow = {
  /** The session id. */
  id: string
  /** label (or folder) · branch · ctx · idle · CI, or for a recent one: what, branch, when it went. */
  line: string
  /** The last answer, while prompt text is kept. */
  say?: string
  /** A recent session: `cd <cwd>; claude --resume <id>`. */
  resume?: string
  /** The handoff it published, if any. */
  handoff?: string
  /** Live rows: the session's context in tokens, and where it stands (the order of the pane: past the line, cooling, the rest). */
  ctx?: number
  urgency?: 'line' | 'cooling' | 'warm' | 'cold'
  /** When its cache goes cold (ms), while the meter knows its TTL. */
  coldAt?: number
  /** About what a handoff from its warm cache costs, and a ping that keeps the cache warm (the meter's prices); known with a model and a context. */
  handoffUsd?: number
  pingUsd?: number
  /** This session's own row: Hand off runs here; the others are only Opened or kept warm. */
  isSelf?: boolean
  /** The line that resumes it, for Open (live rows too). */
  resumeLine?: string
}

/** The pane's two sections. */
export type SessionsView = {
  /** When it was read (ms). */
  at: number
  /** Sessions on older plugin code, each with how to bring it up to date; none when all are level. */
  notes: string[]
  live: SessionsRow[]
  recent: SessionsRow[]
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  sessionsView: SessionsView | null
  /** /sessions demo pane: sample rows the pane shows in place of the real ones. */
  sessionsDemo: SessionsView | null
}
