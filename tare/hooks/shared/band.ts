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

// Which offer the band drew last, for the footer: a feature that says what the band says (usage-meter's status leaves the
// context out while its gauge is up) has to know what holds the gauge's place. The generated hook in register.tsx notes
// the offer it returned (`drawn`) or that it drew none (`noBand`), under the feature's name (`usage-meter`, its alarms;
// `usage-meter/rest`, its gauge). Plain state, no `$`: the engine follows `$` only into declared functions, so the hook
// itself tells the feature afterwards (`bandMoved` in usage-meter's index). Module memory: a reload starts with none drawn.

let current: string | undefined

/** The offer the band drew last: `feature` or `feature/rest`; undefined when none was, or none has been yet. */
export const bandDrawn = (): string | undefined => current

/** The entry module's reload: nothing drawn yet. */
export const resetBand = (): void => {
  current = undefined
}

/** The generated hook's `return drawn('usage-meter', row)`: notes the offer and passes its row on. */
export const drawn = <Row,>(key: string, row: Row): Row => {
  current = key

  return row
}

/** The generated hook drew nothing of tare's: the engine's own row (or none) shows. */
export const noBand = (): void => {
  current = undefined
}
