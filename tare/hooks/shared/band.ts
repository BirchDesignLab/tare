// One band row for the plugin, ranked. The engine gives the band above the prompt one row per plugin, and three
// features drew one (usage-meter's alerts, lean-gate's session-open summary, inbox-batcher's held messages). Stacking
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
// one. Its content and buttons are the mod's own, unchanged.
//
// Priorities: usage-meter 30 (money and the cache's minutes), inbox-batcher 20 (a manager's lanes wait), lean-gate
// 10 (an overview at the session's open).

import type { RenderInput } from 'claude-code'

/** What a feature's `band` takes: the AbovePrompt event as the entry hook got it. */
export type BandInput = RenderInput<'AbovePrompt'>
