// handoff's $.state values (from mods/handoff/types/index.d.ts).

/** A handoff written and saved: what the review pane shows. */
export type HandoffDraft = {
  /** Absolute path of the saved file. */
  path: string
  /** The path relative to the session's root, as the resume prompt names it. */
  rel: string
  text: string
  /** The fenced block under "Resume prompt"; null when the reply had none. */
  resume: string | null
  /** fork: one request over the cached transcript; transcript: a completion over the condensed transcript. */
  via: 'fork' | 'transcript'
  model: string
  input: number
  read: number
  written: number
  output: number
  cost: number
  /** The model had no list price: `cost` is a guess at Opus 5.5's prices, shown as `est.`. Absent in drafts before 0.2.1. */
  isEstimate?: boolean
  ms: number
  at: number
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  draft: HandoffDraft | null
  /** What is being written now, for the pane; null when idle. */
  busy: string | null
  /** A sample handoff the demo pane shows in place of the real one; never written to disk. (The mod's `demo`.) */
  handoffDemo: HandoffDraft | null
}
