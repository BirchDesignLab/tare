// /tare check: the surface check, keyed by feature: every surface tare's features draw, how the pane
// brings each one up, and the report of what the person saw on each surface. Pure: tested without the engine.
//
// Demo surfaces come from the features' own demo modules (their exported DEMO_IDS): a feature that adds a demo adds a
// row here without an edit. `open` rows run a feature's real command; `look` rows say where to look.

import { DEMO_IDS as boardDemos } from './features/board/index'
import { DEMO_IDS as handoffDemos } from './features/handoff/index'
import { DEMO_IDS as inboxDemos } from './features/inbox-batcher/index'
import { DEMO_IDS as leanDemos } from './features/lean-gate/index'
import { DEMO_IDS as radarDemos } from './features/radar/demo'
import { DEMO_IDS as sessionsDemos } from './features/sessions/index'
import { DEMO_IDS as shadowDemos } from './features/shadow-undo/demo'
import { DEMO_IDS as tieringDemos } from './features/tiering-guard/index'
import { DEMO_IDS as meterDemos } from './features/usage-meter/demos'

export type How = { kind: 'demo'; args: string } | { kind: 'open'; args: string } | { kind: 'look'; hint: string }

export type Check = {
  /** `<feature>/<surface>`, the key results are kept by. */
  id: string
  /** The feature's folder name. */
  feature: string
  /** The slash command that serves it. */
  command: string
  label: string
  how: How
}

/** One surface checked by eye. */
export type CheckResult = { verdict: 'ok' | 'wrong'; surface: string; at: number }
export type CheckResults = Record<string, Record<string, CheckResult>>

/** Labels for demo ids; an id with none shows as itself. */
const LABELS: Readonly<Record<string, string>> = {
  'usage-meter/band-handover': 'Over-the-line row, Hand off · $ and Compact',
  'usage-meter/band-cache': 'Cooling row, Keep warm · $ and Let it cool',
  'usage-meter/band-limit': 'Rate-limit band',
  'usage-meter/band-forecast': 'Rate-limit band from the forecast (fill under 30 minutes)',
  'usage-meter/band-budget': 'Over-budget band',
  'usage-meter/ask-price': 'Price tag before a rebuild',
  'usage-meter/ask-cold': 'Cold-send ask, Hand off instead',
  'usage-meter/toast-rebuild': 'Rebuild toast',
  'usage-meter/receipt': 'Turn receipt line',
  'usage-meter/notify': 'Budget-stop notice (notification, else toast)',
  'lean-gate/audit': 'Instruction audit pane (sample files)',
  'tiering-guard/dialog': 'Effort dialog with the price line',
  'sessions/pane': 'Sessions pane, Live and Recent with resume lines',
  'radar/status': 'Status entry with a PR and CI',
  'radar/notify': 'Native notification (says whether it showed)',
  'shadow-undo/pane': 'Snapshot list pane',
  'shadow-undo/ask': 'Snap back question',
  'handoff/pane': 'Handoff pane, Start fresh fills the box',
  'handoff/toast-saved': 'Saved toast',
  'handoff/toast-cold': 'Cold-resume toast',
  'inbox-batcher/band': 'Held-messages band, Deliver now',
  'inbox-batcher/status': 'Manager status entry',
  'board/pane': 'Board pane, newest first, a button per kind',
}

const demos = (feature: string, command: string, ids: readonly string[]): Check[] =>
  ids.map(id => ({ id: `${feature}/${id}`, feature, command, label: LABELS[`${feature}/${id}`] ?? id, how: { kind: 'demo', args: `demo ${id}` } }))

const open = (feature: string, command: string, id: string, label: string, args = ''): Check => ({
  id: `${feature}/${id}`,
  feature,
  command,
  label,
  how: { kind: 'open', args },
})

const look = (feature: string, command: string, id: string, label: string, hint: string): Check => ({
  id: `${feature}/${id}`,
  feature,
  command,
  label,
  how: { kind: 'look', hint },
})

/** Every surface, by feature in catalog order. */
export const CHECKS: readonly Check[] = [
  look('usage-meter', 'meter', 'status', 'Status segment', "the footer: context, cost, month, limits, cache; first in tare's entry; past 300k the context reads ▲ line"),
  look('usage-meter', 'meter', 'gauge', 'Band at rest: the context gauge', 'send a prompt: the band above the prompt box is a gauge on a 0-400k scale with the 300k line in red, and the words `214k of 300k · 86k to the line · ≈ 9 calls to the line`; an alarm row (the demo rows below) takes its place'),
  look('usage-meter', 'meter', 'beside', 'Cache clock beside the prompt', 'after a turn on a context over 20k: `cache 52m` over `next $0.11` beside the prompt box; the clock counts down by itself, and within the last 10 minutes of the cache (2 on a 5m cache) it reads `cache 3:39` over `cold $2.10`'),
  look('usage-meter', 'meter', 'chip', 'Tool-row weight chip', 'ask Claude to read a big file: its row carries a weight such as `7.8k` from 5k tokens up, and never a price'),
  look('usage-meter', 'meter', 'menu', 'Right-click: What did this cost?', 'right-click a reply (desktop app): a row `What did this cost?` with `≈ $0.31 · 9 calls · 205k read from cache` under it'),
  look('usage-meter', 'meter', 'spinner', 'Spinner suffix', "while a turn runs the spinner keeps the engine's own word and ends `· 9 calls · $0.31 this turn`"),
  ...demos('usage-meter', 'meter', meterDemos),
  open('usage-meter', 'meter', 'pane', '/meter pane and switchboard buttons'),
  open('usage-meter', 'meter', 'waste', '/meter waste pane', 'waste'),

  look('lean-gate', 'lean', 'status', 'Status segment', "the footer: N off · ~Xk tok kept out, last in tare's entry"),
  ...demos('lean-gate', 'lean', leanDemos),
  open('lean-gate', 'lean', 'pane', '/lean pane and its buttons'),
  open('lean-gate', 'lean', 'audit-pane', '/lean audit pane, your files', 'audit'),

  look('tiering-guard', 'tiering', 'status', 'Status segment and routed tag', 'ask Claude to dispatch an Explore agent with no model: the entry gains agents haiku 1, the agent row a [lookup: haiku] tag'),
  ...demos('tiering-guard', 'tiering', tieringDemos),

  ...demos('sessions', 'sessions', sessionsDemos),
  open('sessions', 'sessions', 'open', '/sessions pane with this session and its peers'),

  ...demos('radar', 'radar', radarDemos),
  open('radar', 'radar', 'answer', '/radar answer'),

  look('turf', 'tare', 'note', 'Path note', 'with a second session live in the same work tree, edit a file there, then ask Claude here to edit it: the result carries one turf: line naming the session and how long ago; the entry shows 1 peer here'),

  look('fanout', 'tare', 'note', 'Report-size note', 'ask Claude to dispatch an agent that returns a report over 6,000 tokens: its result carries one fanout line asking for a summary plus a file path (in the desktop app agents run in the background: the line comes at the end of its report when that arrives)'),

  look('papercut', 'tare', 'hint', 'Waste hint line', 'ask Claude to run sleep 1 three times in a row: the third result carries one papercut hint line'),

  look('checks', 'tare', 'note', 'Failure note on an edit', 'set checksEdit to {"*.txt": ["node", "-e", "process.exit(1)"]} and ask Claude to edit a .txt file: the result carries a checks: note, exit 1'),

  ...demos('shadow-undo', 'snapback', shadowDemos),

  look('condense', 'tare', 'result', 'Condensed passing run', 'set condenseMode to on, then ask Claude to run node --test many.test.js on a file of 80 empty tests (claude plugin test tare is too big: core saves its 63 KB to its own file first, so condense leaves it alone): the result keeps 5 + 20 lines with a "lines left out" line between, and names the file under tare/condense/ that holds the whole output'),

  ...demos('handoff', 'handoff', handoffDemos),

  ...demos('inbox-batcher', 'inbox', inboxDemos),

  ...demos('board', 'board', boardDemos),
  open('board', 'board', 'open', "/board pane with this repository's posts"),

  look('fleet-skills', 'tare', 'skills', 'Skills listed', 'type /tare:lean- : five lean-* skills in the typeahead while fleet-skills is on, none while off'),
  open('sdd', 'sdd', 'help', '/sdd help'),
]

/** The features with a row, in catalog order. */
export const CHECK_FEATURES: readonly string[] = [...new Set(CHECKS.map(c => c.feature))]

const MARK = { ok: '✓', wrong: '✗' } as const

/** The row's mark on this surface: ✓, ✗, or · when not checked here yet. */
export const markOf = (results: CheckResults, id: string, surface: string): string => {
  const r = results[id]?.[surface]
  return r === undefined ? '·' : MARK[r.verdict]
}

export const tally = (results: CheckResults, surface: string, checks: readonly Check[] = CHECKS) => {
  let ok = 0
  let wrong = 0
  for (const c of checks) {
    const v = results[c.id]?.[surface]?.verdict
    if (v === 'ok') ok++
    else if (v === 'wrong') wrong++
  }
  return { ok, wrong, open: checks.length - ok - wrong, total: checks.length }
}

export const headingText = (results: CheckResults, surface: string): string => {
  const t = tally(results, surface)
  return `tare check · ${surface} · ${t.ok + t.wrong} of ${t.total} checked${t.wrong > 0 ? ` · ${t.wrong} wrong` : ''}`
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** The results as Markdown: one table per surface seen, every check a row. `on` are the features on. */
export const reportText = (results: CheckResults, on: readonly string[], now: number): string => {
  const surfaces = [...new Set(Object.values(results).flatMap(r => Object.keys(r)))].sort()
  const lines = [`# tare check ${day(now)}`, '']
  if (surfaces.length === 0) return [...lines, 'Nothing checked yet.'].join('\n')
  for (const surface of surfaces) {
    const t = tally(results, surface)
    lines.push(`## ${surface}: ${t.ok} ok, ${t.wrong} wrong, ${t.open} not checked`, '', '| Check | Result |', '|---|---|')
    for (const c of CHECKS) {
      const r = results[c.id]?.[surface]
      const state = r !== undefined ? (r.verdict === 'ok' ? 'ok' : 'WRONG') : on.includes(c.feature) ? 'not checked' : 'off'
      lines.push(`| ${c.feature}: ${c.label} | ${state} |`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

/** A stored value as results; anything else is none. */
export const asResults = (v: unknown): CheckResults => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as CheckResults) : {})

export const CHECK_PANE = 'tare-check'
