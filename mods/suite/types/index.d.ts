// suite's $.state contract: what the check pane draws from. Results are also kept in $.store as `results`,
// so a sitting can span sessions and reloads.

/** One surface checked by eye. */
export type Result = {
  verdict: 'ok' | 'wrong'
  /** Where it was looked at: `terminal`, `desktop`, `vscode`, `mobile`. */
  surface: string
  /** When (ms). */
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    suite: {
      /** By check id (`<plugin>/<surface>`), then by surface. */
      results: Record<string, Record<string, Result>>
      /** Plugins whose command is listed in this session. */
      loaded: string[]
    }
  }
}
