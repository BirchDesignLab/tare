// inbox-batcher's $.state values: whether this session batches, and what it holds, kept across a reload.
// The sessions marked as managers are also kept in $.store as `managers` (session ids), so a resume keeps the mark.

/** One peer message held for the next digest. */
export type Held = {
  /** When it arrived (ms). */
  at: number
  /** The delivery's text as the model would have read it. */
  text: string
  /** Who sent it, as the message says (its LANE line, or the envelope's sender). */
  label: string
  /** Marked urgent or blocked: the digest went at once. */
  urgent: boolean
}

/** /inbox demo: sample held messages the band and the status entry show in place of the real ones; never delivered. */
export type InboxBatcherDemo = {
  band: Held[] | null
  status: Held[] | null
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  manager: boolean
  inboxBatcherHeld: Held[]
  inboxBatcherDemo: InboxBatcherDemo
}
