// tare's one hooks module. Each feature lives in hooks/features/<name>/ and exports `register(on, options, ctx)`;
// this module imports every feature statically and calls it only when the feature is on at the level in force
// (or its override says on). Changing an option reloads the plugin, and this runs again with the new options.
//
// The import list, the calls and the ranked band between the generated markers are written by
// scripts/build/manifest.mjs from the feature folders: run `node scripts/build/manifest.mjs` after adding a feature,
// never edit them by hand. The rest of this file is the template the generator splices into.

import type { PluginOptions, Register } from 'claude-code'

import { CATALOG, SHARED_OPTIONS } from './catalog'
import { CHECK_PANE } from './check'
import { clearCheckResults, drawCheckPane, loadCheckResults, openCheckPane, takeCheckNote, writeCheckResults } from './checkpane'
import { runDoctor } from './doctor'
import { gateFleetSkills } from './features/lean-gate/fleet'
import { SKILLS as FLEET_SKILLS } from './features/fleet-skills/index'
import { enabled, levelOf, ownOptions, prefixed } from './levels'
import type { CatalogEntry } from './levels'
import { drawn, noBand, resetBand } from './shared/band'
import { makeCtx } from './shared/feature'
import type { Ctx } from './shared/feature'
import { log } from './shared/guard'
import { migrateStores } from './shared/migrate'
import { resetStatus, statusOrder } from './shared/status'
import { welcomeOnce } from './shared/welcome'
import { HELP, VERSION, levelByHand, overviewText, parseArgs, setLevel } from './tare'
import { answerTheme } from './features/look/index'
import { bandMoved as usageMeterBandMoved } from './features/usage-meter/index'

// <generated imports: scripts/build/manifest.mjs>
import { band as lookBand, register as lookFeature } from './features/look/index'
import { band as usageMeterBand, bandRest as usageMeterBandRest, register as usageMeterFeature } from './features/usage-meter/index'
import { register as leanGateFeature } from './features/lean-gate/index'
import { register as tieringGuardFeature } from './features/tiering-guard/index'
import { register as sessionsFeature } from './features/sessions/index'
import { register as feedbackFeature } from './features/feedback/index'
import { register as radarFeature } from './features/radar/index'
import { register as turfFeature } from './features/turf/index'
import { register as fanoutFeature } from './features/fanout/index'
import { register as papercutFeature } from './features/papercut/index'
import { register as checksFeature } from './features/checks/index'
import { register as shadowUndoFeature } from './features/shadow-undo/index'
import { register as condenseFeature } from './features/condense/index'
import { register as handoffFeature } from './features/handoff/index'
import { band as inboxBatcherBand, register as inboxBatcherFeature } from './features/inbox-batcher/index'
import { register as boardFeature } from './features/board/index'
import { register as fleetSkillsFeature } from './features/fleet-skills/index'
import { register as sddFeature } from './features/sdd/index'
import { register as probeFeature } from './features/_probe/index'
// </generated imports>

/** The catalog entry of a feature by folder name; the catalog is generated, so a miss is a generator bug. */
const entryOf = (name: string): CatalogEntry => {
  const entry = CATALOG.find(f => f.name === name)
  if (entry === undefined) throw new Error(`tare: ${name} is not in the catalog; run node scripts/build/manifest.mjs`)
  return entry
}

/** The field of one of tare's `/config` rows (`tare.radarGitSeconds` is `radarGitSeconds`); undefined for others. */
const fieldOf = (key: string): string | undefined => /^tare(?:@[^.]*)?\.(.+)$/.exec(key)?.[1]

/** A `/config` row key to the feature whose own option it is, if any. */
const rowOwner = (key: string): CatalogEntry | undefined => {
  const field = fieldOf(key)
  return field === undefined ? undefined : CATALOG.find(f => f.options.some(o => prefixed(f.id, o) === field))
}

/** A `/config` row key to the features reading it, when it is a shared option (`tare.cacheTtl`). */
const rowReaders = (key: string): readonly string[] | undefined => {
  const field = fieldOf(key)
  return field === undefined ? undefined : SHARED_OPTIONS.find(s => s.name === field)?.usedBy
}

/** A manual feature's override row (`tare.probe`): an internal switch, hidden from /config. */
const isManualRow = (key: string): boolean => {
  const field = fieldOf(key)
  return field !== undefined && CATALOG.some(f => f.level === 'manual' && f.id === field)
}

export const register: Register = (on, options) => {
  const level = levelOf(options)
  resetStatus(statusOrder(CATALOG.map(f => f.name)))
  resetBand()
  const isOn = (name: string): boolean => {
    const entry = CATALOG.find(f => f.name === name)
    return entry !== undefined && enabled(entry, options)
  }
  const onList = CATALOG.filter(f => f.level !== 'manual' && isOn(f.name)).map(f => f.name)
  const mounted: string[] = []
  const failed = new Map<string, string>()

  /** Whether to call a feature's register now: it is on. */
  const wants = (name: string): boolean => enabled(entryOf(name), options)
  const own = (name: string): PluginOptions => ownOptions(options, entryOf(name))
  const ctx = (name: string): Ctx => {
    mounted.push(name)
    return makeCtx(entryOf(name), level, isOn)
  }
  const fail = (name: string, err: unknown): void => {
    failed.set(name, String(err instanceof Error ? err.message : err))
  }

  // The entry's own hooks first: they are outermost. Before `next`, the one-time store migration, so each feature's
  // session.start reads what came over; after it, /tare and the one welcome toast (carrying the migration's line:
  // one plugin's toasts replace each other).
  on('session.start', {}, async ($, e, next) => {
    let carried: string | undefined
    try {
      carried = await migrateStores($)
    } catch (err) {
      log($, 'tare', `migration: ${String(err)}`)
    }
    const started = await next(e)
    try {
      await $.command.register({
        name: 'tare',
        description: 'tare: the level and which features are on; /tare level <core|flow|fleet>, /tare theme, /tare check, /tare doctor',
        argumentHint: '[level <core|flow|fleet> | theme [balance|meniscus|thermal|none] | check [results|clear] | doctor]',
      })
      await loadCheckResults($)
      for (const [name, why] of failed) log($, 'tare', `${name} did not register: ${why}`)
      await welcomeOnce($, level, mounted.filter(name => !failed.has(name) && entryOf(name).level !== 'manual'), carried)
    } catch (err) {
      log($, 'tare', `start: ${String(err)}`)
    }
    return started
  })

  on('command.run', { command: 'tare' }, async ($, e) => {
    const ask = parseArgs(e.args)
    if (ask.kind === 'show') return { text: overviewText(CATALOG, options, failed) }
    if (ask.kind === 'set') return { text: await setLevel($, options, ask.level) }
    if (ask.kind === 'bad') return { text: `"${ask.text}" is not a level. ${HELP}` }
    if (ask.kind === 'doctor') return { text: await runDoctor($, { version: VERSION, level, options, catalog: CATALOG, isOn, failed }) }
    if (ask.kind === 'check') {
      if (ask.sub === 'results') {
        const path = await writeCheckResults($, onList)
        return { text: `results written to ${path}; Claude reads them with your next prompt.` }
      }
      if (ask.sub === 'clear') {
        await clearCheckResults($)
        return { text: 'check results cleared.' }
      }
      await openCheckPane($)
      return { text: 'check pane open: Show brings each surface up, then OK or Wrong.' }
    }
    if (ask.kind === 'theme') {
      return { text: isOn('look') ? await answerTheme($, ask.args) : 'the look feature is off: set Look to auto or on in /config first.' }
    }
    return { text: HELP }
  }).catch(() => ({ text: `the command failed; see the debug log. ${levelByHand(level, 'error')}` }))

  // /tare check's written results go to the model beside the next prompt, once.
  on('prompt.submit', {}, async ($, e, next) => {
    if (e.command !== undefined) return next(e)
    const note = takeCheckNote()
    return note === undefined ? next(e) : next({ ...e, context: [...(e.context ?? []), note] })
  })

  on('ui.render', { component: 'Pane', requestId: CHECK_PANE }, async ($, e) => drawCheckPane($, e, isOn, onList))

  // Option rows of features that are off, and internal switches, stay out of /config; overrides and the level stay.
  // A shared row (cacheTtl) shows while any feature reading it is on.
  on('config.describe', {}, async ($, e, next) => {
    const owner = rowOwner(e.key)
    const readers = rowReaders(e.key)
    const hide =
      isManualRow(e.key) ||
      (owner !== undefined && !enabled(owner, options)) ||
      (readers !== undefined && !readers.some(name => enabled(entryOf(name), options)))
    return hide ? next({ ...e, isHidden: true }) : next(e)
  }).catch(($, e, next) => next(e))

  // The band above the prompt: one row for the plugin, the highest-priority offer that has something to show
  // (shared/band.ts). A feature that is off is not asked.
  // The band's last draw is noted (shared/band.ts), and the footer told once the hook has answered: usage-meter's status
  // leaves the context out only while its gauge is what the band shows.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    try {
      // <generated bands: scripts/build/manifest.mjs>
      if (isOn('usage-meter')) {
        try {
          const row = await usageMeterBand($, e)
          if (row !== undefined) return drawn('usage-meter', row)
        } catch (err) {
          log($, 'usage-meter', `band: ${String(err)}`)
        }
      }
      if (isOn('inbox-batcher')) {
        try {
          const row = await inboxBatcherBand($, e)
          if (row !== undefined) return drawn('inbox-batcher', row)
        } catch (err) {
          log($, 'inbox-batcher', `band: ${String(err)}`)
        }
      }
      if (isOn('look')) {
        try {
          const row = await lookBand($, e)
          if (row !== undefined) return drawn('look', row)
        } catch (err) {
          log($, 'look', `band: ${String(err)}`)
        }
      }
      if (isOn('usage-meter')) {
        try {
          const row = await usageMeterBandRest($, e)
          if (row !== undefined) return drawn('usage-meter/rest', row)
        } catch (err) {
          log($, 'usage-meter', `band: ${String(err)}`)
        }
      }
      // </generated bands>
      noBand()
      return next(e)
    } finally {
      if (isOn('usage-meter')) await usageMeterBandMoved($)
    }
  }).catch(($, e, next) => next(e))

  // tare's fleet skills load whatever the level (a plugin's skills/ always do): hidden while fleet-skills is off,
  // before any feature registers. While lean-gate is on its own hooks do it and this registers nothing.
  gateFleetSkills(on, { level, isOn }, FLEET_SKILLS)

  // Features, in catalog order: core first. Each call passes `on` itself, so `claude plugin validate` lists every
  // feature's hooks and calls whatever the level.
  // <generated calls: scripts/build/manifest.mjs>
  try {
    if (wants('look')) lookFeature(on, own('look'), ctx('look'))
  } catch (err) {
    fail('look', err)
  }
  try {
    if (wants('usage-meter')) usageMeterFeature(on, own('usage-meter'), ctx('usage-meter'))
  } catch (err) {
    fail('usage-meter', err)
  }
  try {
    if (wants('lean-gate')) leanGateFeature(on, own('lean-gate'), ctx('lean-gate'))
  } catch (err) {
    fail('lean-gate', err)
  }
  try {
    if (wants('tiering-guard')) tieringGuardFeature(on, own('tiering-guard'), ctx('tiering-guard'))
  } catch (err) {
    fail('tiering-guard', err)
  }
  try {
    if (wants('sessions')) sessionsFeature(on, own('sessions'), ctx('sessions'))
  } catch (err) {
    fail('sessions', err)
  }
  try {
    if (wants('feedback')) feedbackFeature(on, own('feedback'), ctx('feedback'))
  } catch (err) {
    fail('feedback', err)
  }
  try {
    if (wants('radar')) radarFeature(on, own('radar'), ctx('radar'))
  } catch (err) {
    fail('radar', err)
  }
  try {
    if (wants('turf')) turfFeature(on, own('turf'), ctx('turf'))
  } catch (err) {
    fail('turf', err)
  }
  try {
    if (wants('fanout')) fanoutFeature(on, own('fanout'), ctx('fanout'))
  } catch (err) {
    fail('fanout', err)
  }
  try {
    if (wants('papercut')) papercutFeature(on, own('papercut'), ctx('papercut'))
  } catch (err) {
    fail('papercut', err)
  }
  try {
    if (wants('checks')) checksFeature(on, own('checks'), ctx('checks'))
  } catch (err) {
    fail('checks', err)
  }
  try {
    if (wants('shadow-undo')) shadowUndoFeature(on, own('shadow-undo'), ctx('shadow-undo'))
  } catch (err) {
    fail('shadow-undo', err)
  }
  try {
    if (wants('condense')) condenseFeature(on, own('condense'), ctx('condense'))
  } catch (err) {
    fail('condense', err)
  }
  try {
    if (wants('handoff')) handoffFeature(on, own('handoff'), ctx('handoff'))
  } catch (err) {
    fail('handoff', err)
  }
  try {
    if (wants('inbox-batcher')) inboxBatcherFeature(on, own('inbox-batcher'), ctx('inbox-batcher'))
  } catch (err) {
    fail('inbox-batcher', err)
  }
  try {
    if (wants('board')) boardFeature(on, own('board'), ctx('board'))
  } catch (err) {
    fail('board', err)
  }
  try {
    if (wants('fleet-skills')) fleetSkillsFeature(on, own('fleet-skills'), ctx('fleet-skills'))
  } catch (err) {
    fail('fleet-skills', err)
  }
  try {
    if (wants('sdd')) sddFeature(on, own('sdd'), ctx('sdd'))
  } catch (err) {
    fail('sdd', err)
  }
  try {
    if (wants('_probe')) probeFeature(on, own('_probe'), ctx('_probe'))
  } catch (err) {
    fail('_probe', err)
  }
  // </generated calls>
}
