// One band row for the plugin, ranked. The engine gives the band above the prompt one row per plugin, and three
// features drew one (usage-meter's alerts and gauge, inbox-batcher's held messages). Stacking
// them in one row is not verified on every surface, so tare shows one offer at a time:
//
//   - a feature offers its band by `"band": <priority>` in its feature.json and an export from its index:
//       export async function band($, e: RenderInput<'AbovePrompt'>): Promise<tree | undefined>
//     undefined means nothing to show (none up, dismissed, a survey holds the band);
//   - the generator (scripts/build/manifest.mjs) writes the entry module's one AbovePrompt hook: it asks the offers
//     of the features that are on, highest priority first, and draws the first that is not undefined; when that one
//     is dismissed, the next draws at the redraw. A throw is logged and passes to the next offer.
//
// `band` must be a function declaration (`export async function`): the engine follows `$` across files only into
// one. Its content and buttons are the feature's own.
//
// Priorities: usage-meter 30 (the alarm rows: over the line, cooling, limits), inbox-batcher 20 (a manager's lanes wait:
// the last alarm), look 1 (the one-time ask), usage-meter's resting gauge 0 (`bandRest` in its feature.json). An alarm
// row takes the gauge's place, so the number never shows twice. lean-gate draws no band row: what it keeps out is in
// the status segment and the Meter's kept-cold list.

import type { RenderInput } from 'claude-code'

/** What a feature's `band` takes: the AbovePrompt event as the entry hook got it. */
export type BandInput = RenderInput<'AbovePrompt'>
