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
}

/** The pane's two sections. */
export type SessionsView = {
  /** When it was read (ms). */
  at: number
  live: SessionsRow[]
  recent: SessionsRow[]
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  sessionsView: SessionsView | null
  /** /sessions demo pane: sample rows the pane shows in place of the real ones. */
  sessionsDemo: SessionsView | null
}
