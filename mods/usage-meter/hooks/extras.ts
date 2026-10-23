// Idea 8's extras: a receipt after each main turn, the budget stop, and the ledger summary /meter ask reads.
import type { Acc, Ledger, MissCause } from '../types'
import { wasteOf } from './cache'
import { count, tok, usd } from './format'
import { emptyAcc, repoLabel } from './ledger'

/** What one main turn spent: every call while it ran (its subagents' too), and the tool calls it made. */
export type TurnTally = { calls: number; cost: number; polls: number; errors: number; rebuild: number }

export const emptyTally = (): TurnTally => ({ calls: 0, cost: 0, polls: 0, errors: 0, rebuild: 0 })

const plural = (n: number, one: string): string => `${count(n)} ${one}${n === 1 ? '' : 's'}`

/** `7 calls · $0.84 · 2 polls · 1 error`; zero polls, errors and rebuilds are left out. */
export const receiptText = (t: TurnTally, stopped?: string): string =>
  [
    plural(t.calls, 'call'),
    usd(t.cost),
    t.polls > 0 ? plural(t.polls, 'poll') : '',
    t.errors > 0 ? plural(t.errors, 'error') : '',
    t.rebuild > 0 ? `cache rebuilt ${usd(t.rebuild)}` : '',
    stopped === undefined ? '' : `stopped: ${stopped}`,
  ]
    .filter(Boolean)
    .join(' · ')

/** The budget stop's verdict on the calls since the person's last prompt: why it stops, or undefined. */
export const overBudget = (since: { calls: number; cost: number }, limit: { usd: number; calls: number }): string | undefined =>
  limit.usd > 0 && since.cost >= limit.usd
    ? `${usd(since.cost)} since your last prompt (budget ${usd(limit.usd)})`
    : limit.calls > 0 && since.calls >= limit.calls
      ? `${count(since.calls)} calls since your last prompt (budget ${count(limit.calls)})`
      : undefined

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const weekday = (day: string): string =>
  WEEKDAYS[new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))).getUTCDay()] ?? ''

const short = (model: string): string => model.replace(/^claude-/, '')

const topModel = (l: Ledger): string =>
  short(Object.entries(l.byModel).sort((a, b) => b[1].cost - a[1].cost)[0]?.[0] ?? '?')

const sumBy = (rows: [string, number][]): [string, number][] => {
  const sums = new Map<string, number>()
  for (const [key, n] of rows) sums.set(key, (sums.get(key) ?? 0) + n)

  return [...sums].sort((a, b) => b[1] - a[1])
}

const missesOf = (l: Ledger): string => {
  const misses = Object.entries(wasteOf(l).misses) as [MissCause, { n: number; cost: number }][]
  const shown = misses.filter(([, t]) => t.n > 0).map(([cause, t]) => `${cause} ${t.n}x ${usd(t.cost)}`)

  return shown.length === 0 ? '' : ` · rebuilds: ${shown.join(', ')}`
}

const SESSION_LINES = 40
const RECENT_DAYS = 14
const PER_DAY = 3

/** The last two weeks, each day's costliest sessions by what they spent that day. */
const recentDays = (ledgers: readonly Ledger[], days: readonly string[]): string[] =>
  days.slice(-RECENT_DAYS).flatMap(day => {
    const top = ledgers
      .filter(l => (l.byDay[day]?.cost ?? 0) > 0)
      .sort((a, b) => (b.byDay[day]?.cost ?? 0) - (a.byDay[day]?.cost ?? 0))
      .slice(0, PER_DAY)

    return top.length === 0
      ? []
      : [`${day} ${weekday(day)}: ${top.map(l => `${repoLabel(l)} ${usd(l.byDay[day]?.cost ?? 0)} (${count(l.byDay[day]?.calls ?? 0)} calls, peak ${tok(l.totals.peakCtx)}, ${topModel(l)})`).join('; ')}`]
  })

/**
 * The ledgers as plain text for the ask: days with weekday names, models, repos, the costliest sessions with their
 * waste. List-price estimates; the model reads nothing else.
 */
export const ledgerSummary = (ledgers: readonly Ledger[], today: string): string => {
  const days = new Map<string, Acc>()
  for (const l of ledgers) {
    for (const [day, acc] of Object.entries(l.byDay)) {
      const held = days.get(day)
      days.set(day, held === undefined ? acc : { ...held, calls: held.calls + acc.calls, cost: held.cost + acc.cost })
    }
  }
  const sessionsByDay = new Map<string, number>()
  for (const l of ledgers) for (const day of Object.keys(l.byDay)) sessionsByDay.set(day, (sessionsByDay.get(day) ?? 0) + 1)
  const total = ledgers.reduce((sum, l) => sum + l.totals.cost, 0)
  const dayKeys = [...days.keys()].sort()
  const sessions = [...ledgers].sort((a, b) => b.totals.cost - a.totals.cost).slice(0, SESSION_LINES)

  return [
    `Today: ${today} (${weekday(today)}). ${ledgers.length} sessions, ${usd(total)} at list price (estimates).`,
    '',
    'By day (day, weekday, cost, calls, sessions):',
    ...dayKeys
      .map((day): [string, Acc] => [day, days.get(day) ?? emptyAcc()])
      .map(([day, acc]) => `${day} ${weekday(day)} ${usd(acc.cost)} ${count(acc.calls)} calls ${sessionsByDay.get(day) ?? 0} sessions`),
    '',
    'By model:',
    ...sumBy(ledgers.flatMap(l => Object.entries(l.byModel).map(([m, acc]): [string, number] => [short(m), acc.cost]))).map(
      ([m, cost]) => `${m} ${usd(cost)}`,
    ),
    '',
    'By kind of loop (main thread, subagents, workflows, forks, keeper pings):',
    ...sumBy(ledgers.flatMap(l => Object.entries(l.byKind).map(([k, acc]): [string, number] => [k, acc?.cost ?? 0]))).map(
      ([k, cost]) => `${k} ${usd(cost)}`,
    ),
    '',
    'By repo:',
    ...sumBy(ledgers.map((l): [string, number] => [repoLabel(l), l.totals.cost])).map(([repo, cost]) => `${repo} ${usd(cost)}`),
    '',
    `The last ${RECENT_DAYS} days, each day's costliest sessions (repo, that day's cost and calls, the session's peak context and top model):`,
    ...recentDays(ledgers, dayKeys),
    '',
    `Costliest ${sessions.length} sessions (start day, repo, cost, calls, peak context, top model, polls, errors, rebuilds):`,
    ...sessions.map(l => {
      const w = wasteOf(l)
      const first = Object.keys(l.byDay).sort()[0] ?? ''

      return `${first} ${weekday(first)} ${repoLabel(l)} ${usd(l.totals.cost)} ${count(l.totals.calls)} calls peak ${tok(l.totals.peakCtx)} ${topModel(l)}${w.polls.n > 0 ? ` · polls ${w.polls.n} ${usd(w.polls.cost)}` : ''}${w.errors.n > 0 ? ` · errors ${w.errors.n} ${usd(w.errors.cost)}` : ''}${missesOf(l)}`
    }),
  ].join('\n')
}

export const ASK_SYSTEM = [
  "You answer questions about one person's Claude Code spending from a ledger summary.",
  'Use only the numbers in the summary; name the days, sessions and figures behind the answer.',
  'A weekday or date without a year means the most recent one up to today.',
  'If the summary cannot answer, say what it lacks. Costs are list-price estimates.',
  'At most six short sentences or bullets, plain text, no headings.',
].join(' ')

export const askPrompt = (question: string, summary: string): string =>
  `<ledger>\n${summary}\n</ledger>\n\nQuestion: ${question}`

/** The question from `/meter ask "..."`: the words after ask, outer quotes dropped. */
export const questionOf = (args: string): string =>
  args
    .trim()
    .replace(/^ask\b/, '')
    .trim()
    .replace(/^["'](.*)["']$/s, '$1')
    .trim()
