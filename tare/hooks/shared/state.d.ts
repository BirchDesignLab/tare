// The entry module's own $.state values: /tare check's results (kept in $.store as `checkResults` too, so a sitting
// can span sessions and reloads).

/** One surface checked by eye. */
export type TareCheckResult = {
  verdict: 'ok' | 'wrong'
  /** Where it was looked at: `terminal`, `desktop`, `vscode`, `mobile`. */
  surface: string
  /** When (ms). */
  at: number
}

/** The keys the entry module adds to tare's $.state. */
export interface State {
  /** By check id (`<feature>/<surface>`), then by surface. */
  checkResults: Record<string, Record<string, TareCheckResult>>
}
