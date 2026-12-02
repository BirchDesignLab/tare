// look's $.state values. Other features read the first two through `active.ts` (activeLook, lookState), never by key.

/** The state the themes draw from (see types.ts LookState, which has the same shape): published on a step, never on a timer. */
export type LookSnapshot = {
  ctx: number
  line: 300000
  over: boolean
  warmth: 'warm' | 'cooling' | 'cold'
  minutesToCold: number | null
  coldAt: number | null
  coolingMs?: number
  calls?: number[]
  mode: 'light' | 'dark'
}

/** The Look pane's try: `trying` the look being previewed, `before` the look kept when the try began. */
export type LookPane = { trying: 'none' | 'balance' | 'meniscus' | 'thermal' | null; before: 'none' | 'balance' | 'meniscus' | 'thermal' | null }

/** The look Tare is showing now (`none` while another plugin's look stands, or nothing draws) and the mode its palette is for. */
export type LookShowing = { id: 'none' | 'balance' | 'meniscus' | 'thermal'; mode: 'light' | 'dark' }

/** The keys this feature adds to tare's $.state, inlined into PluginState['tare'] by scripts/build/manifest.mjs. */
export interface State {
  /** The published LookState; null before the first. */
  lookState: LookSnapshot | null
  /** The plugin whose theme stands (from the `theme.set` hook's `next.origin`); null when none, or after a clear. */
  lookOwner: string | null
  lookPane: LookPane
  lookShowing: LookShowing
  /** The one-time ask: false while it is open, true once answered; null until the session has read the store. */
  lookAsked: boolean | null
}
