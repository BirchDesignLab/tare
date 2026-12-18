// Balance, the docs look: lacquer and brass, one red for the line. The docs are dark only, whatever the reader's
// GitHub theme: every image carries its own dark plate (a rounded rect with a 1px border), so it reads as a card on
// GitHub's white page too. One palette, one file per image.
export const PAL = { mode: 'dark', bg: '#0b0906', bg2: '#1b160f', ink: '#c9a25a', fine: '#7a6640', text: '#efe6d2', mut: '#978b74', red: '#d24a3c', acc: '#e2c27f', line: '#2e281e' }

const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))

  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
export const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)

  return (hi + 0.05) / (lo + 0.05)
}

/**
 * The catalogue, numbered along one scale: 01-18 in the order of the levels, 00 for the two commands that come with
 * every level. The level breaks (BREAKS) follow from the counts: core 6 (usage-meter to feedback), flow 14, fleet 18. A new
 * feature renumbers the plates: rerun the build. Never cite a number in prose.
 */
export const FEATURES = [
  ['usage-meter', 'core', 'What every model call costs, on screen, with a price on anything that would rebuild the prompt cache.'],
  ['lean-gate', 'core', 'MCP servers, skills, agents and other plugins stay out of the prompt until you turn them on.'],
  ['tiering-guard', 'core', 'Every subagent runs on the model and effort you meant, not silently on your main model.'],
  ['sessions', 'core', 'Every session leaves a small presence file; /sessions lists the live ones and how to resume the recent ones.'],
  ['look', 'core', 'Optional looks for the desktop and mobile apps: Balance, Meniscus and Thermal draw the context and the cache behind the chat. The default is the app’s own look.'],
  ['feedback', 'core', 'Writes what went wrong in a session as small local records, and /gripe notes a complaint; nothing leaves the machine.'],
  ['radar', 'flow', 'Git, the PR and CI, watched with no model tokens, so Claude ends its turn instead of polling.'],
  ['turf', 'flow', 'Says when another live session in the same work tree touched the file you are about to change.'],
  ['fanout', 'flow', 'Counts the main thread’s subagents and what their reports cost the context; warns before a fan-out floods it.'],
  ['papercut', 'flow', 'Stops the shell and Edit slips that fail every time, and flags waste where it starts.'],
  ['checks', 'flow', 'Runs the check you set after each edit, and your tests when a turn that edited is done.'],
  ['shadow-undo', 'flow', 'Undo for what /rewind cannot reach: shell commands, formatters, code generators and subagents.'],
  ['condense', 'flow', 'A long test, lint or build run that passed reaches the model as its first and last lines.'],
  ['handoff', 'flow', 'Write the session’s handoff from the prompt cache, review it, and start fresh.'],
  ['inbox-batcher', 'fleet', 'Holds lane messages while a manager session is idle and delivers them as one digest.'],
  ['board', 'fleet', 'One board per repository: sessions post status, asks and rulings; every session reads them merged.'],
  ['fleet-skills', 'fleet', 'Five skills for running a manager and its lane sessions with small contexts and one message per stop.'],
  ['sdd', 'fleet', 'Spec-driven development as three Workflow scripts: implement, review, rule and gate each task.'],
].map(([id, level, line], i) => ({ id, level, line, no: i + 1 }))

export const CHECK_AND_DOCTOR = { id: 'check-and-doctor', level: 'every', line: 'Two commands that come with every level: bring up each surface Tare draws, and check the setup.', no: 0 }

/** All 19 pages, 00 first. */
export const PAGES = [CHECK_AND_DOCTOR, ...FEATURES]
export const BY_ID = Object.fromEntries(PAGES.map(f => [f.id, f]))
export const nn = n => String(n).padStart(2, '0')
/** The scale's last number: the count of features. */
export const LAST = FEATURES.length
/** Level breaks on the catalogue scale, from the features' levels. */
export const BREAKS = (() => {
  const out = {}
  let at = 0
  for (const level of ['core', 'flow', 'fleet']) {
    const n = FEATURES.filter(f => f.level === level).length
    out[level] = [at, at + n]
    at += n
  }

  return out
})()
/** The level a number on the scale falls in; 0 is every level's. */
export const levelAt = i => (i === 0 ? 'every' : Object.entries(BREAKS).find(([, [, b]]) => i <= b)?.[0])
