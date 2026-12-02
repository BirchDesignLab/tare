// fanout's $.state values.

/** The size in tokens of each agent's report, by agent id: the agent row shows it (`report 2.4k`). Kept for the session. */
export type ReportWeights = Record<string, number>

/** The keys this feature adds to tare's $.state. */
export interface State {
  fanoutReports: ReportWeights
}
