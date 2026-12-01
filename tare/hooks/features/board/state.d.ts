// board's $.state values: the posts the /board pane draws, read from the board files when it opens.

/** One post, one line of a session's `<session id>.jsonl`. */
export type BoardPost = {
  /** When it was posted (ms). */
  at: number
  sessionId: string
  /** The session's label from its presence file, else its folder name. */
  label: string
  branch?: string
  kind: 'status' | 'ask' | 'ruling' | 'done' | 'note'
  /** 2,000 characters at most. */
  text: string
}

/** What the pane shows. */
export type BoardView = {
  /** When it was read (ms). */
  at: number
  /** The repository's folder name, for the title. */
  repo: string
  /** A kind, or '' for all. */
  filter: string
  /** Oldest first, as merged; the pane draws them newest first. */
  posts: BoardPost[]
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  boardView: BoardView | null
  /** /board demo pane: sample posts the pane shows in place of the real ones. */
  boardDemo: BoardView | null
}
