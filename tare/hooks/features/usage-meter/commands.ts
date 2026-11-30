// What /meter's subcommands and /meter-report do: ask (Haiku over the ledgers), backfill, the month report.

import { guard } from '../../shared/guard'
import { configDir } from '../../shared/paths'
import { slash } from '../../shared/slash'
import { flush, loadLedgers, refreshMonth } from './disk'
import { ASK_SYSTEM, askPrompt, ledgerSummary, questionOf } from './extras'
import { count, dur, tok, usd } from './format'
import { dayKey, daysInMonth, latestBySession, monthKey, nextMonth, prevMonth } from './ledger'
import { S, VERSION } from './live'
import type { Engine } from './live'
import { callCost, contextOf } from './pricing'
import { buildReport, countPrs, parseShortstat } from './report'
import type { RepoOutput } from './report'

/** `/meter ask`: Haiku over a summary of this month's and last month's ledgers. */
export async function ask($: Engine, args: string): Promise<string> {
  const question = questionOf(args)
  if (question === '') return 'Usage: /meter ask "why was Tuesday expensive?"'
  const now = await $.clock.now()
  const month = monthKey(now, S.tzOffset)
  await flush($, true)
  const ledgers = latestBySession(await loadLedgers($, [prevMonth(month), month]))
  if (ledgers.length === 0) return 'No ledgers yet: /meter backfill reads past sessions in.'
  const r = await $.model.complete({
    model: 'haiku',
    system: ASK_SYSTEM,
    prompt: askPrompt(question, ledgerSummary(ledgers, dayKey(now, S.tzOffset))),
    maxTokens: 800,
    timeoutMs: 60_000,
  })
  if (!r.isAnswered) return `No answer: ${r.reason}${r.reason === 'api-error' ? ` (${r.status ?? 'no status'})` : ''}.`
  const cost = callCost(S.prices, 'claude-haiku-5-5', r.usage, '5m')

  return `${r.text.trim()}\n\n(Haiku over ${count(ledgers.length)} ledgers, ${tok(contextOf(r.usage))} in, about ${usd(cost)}.)`
}

export async function gitOutput($: Engine, repoRoot: string, month: string): Promise<RepoOutput> {
  const empty: RepoOutput = { root: repoRoot, commits: 0, added: 0, removed: 0 }
  try {
    const email = (await $.process.run(['git', '-C', repoRoot, 'config', 'user.email'], { timeoutMs: 5000 })).stdout.trim()
    const ran = await $.process.run(
      [
        'git', '-C', repoRoot, 'log', '--all', '--no-merges',
        `--since=${month}-01T00:00:00`, `--until=${nextMonth(month)}-01T00:00:00`,
        ...(email === '' ? [] : [`--author=${email}`]),
        '--shortstat', '--format=@%H',
      ],
      { timeoutMs: 30_000 },
    )
    if (ran.exitCode !== 0) return { ...empty, error: ran.stderr.trim().slice(0, 200) }

    return { ...empty, ...parseShortstat(ran.stdout), ...(email === '' ? {} : { author: email }), ...(await prOutput($, repoRoot, month)) }
  } catch (err) {
    return { ...empty, error: String(err).slice(0, 200) }
  }
}

// The month's pull requests by the gh user, opened and merged, from the repo's own remote.
export async function prOutput($: Engine, repoRoot: string, month: string): Promise<Pick<RepoOutput, 'prs' | 'prError'>> {
  try {
    const remotes = await $.process.run(['git', '-C', repoRoot, 'remote'], { timeoutMs: 5000 })
    if (remotes.exitCode !== 0 || remotes.stdout.trim() === '') return { prError: 'no git remote' }
    const range = `${month}-01..${month}-${String(daysInMonth(month)).padStart(2, '0')}`
    const counts: number[] = []
    for (const search of [`created:${range}`, `merged:${range}`]) {
      const ran = await $.process.run(
        ['gh', 'pr', 'list', '--author', '@me', '--state', 'all', '--search', search, '--json', 'number', '--limit', '1000'],
        { cwd: repoRoot, timeoutMs: 30_000 },
      )
      const found = ran.exitCode === 0 ? countPrs(ran.stdout) : undefined
      if (found === undefined) return { prError: (ran.stderr.trim().split(/\r?\n/)[0] ?? '').slice(0, 200) || 'gh gave no list' }
      counts.push(found)
    }

    return { prs: { opened: counts[0] ?? 0, merged: counts[1] ?? 0 } }
  } catch (err) {
    return { prError: `gh not run: ${String(err).slice(0, 160)}` }
  }
}

const BACKFILL_FLAGS = ['--force', '--dry-run']

type BackfillDone = { written?: number; kept?: number; calls?: number; cost?: number; ms?: number; dryRun?: boolean }

/**
 * Runs the shipped Node script over the transcripts; it writes the ledgers itself and prints a JSON summary last.
 * The script is `<plugin root>/scripts/backfill.mjs` (tare/scripts/, checked by backfill.check.mjs beside it).
 */
export async function backfill($: Engine, args: readonly string[]): Promise<string> {
  const month = args.find(arg => /^\d{4}-\d{2}$/.test(arg))
  const flags = args.filter(arg => BACKFILL_FLAGS.includes(arg))
  const version = await $.process.run(['node', '--version'], { timeoutMs: 10_000 }).catch(() => undefined)
  if (version === undefined || version.exitCode !== 0) return 'Backfill needs Node 24.22.1 or later on PATH: node was not found.'
  const [major = 0, minor = 0, patch = 0] = version.stdout.trim().replace(/^v/, '').split('.').map(Number)
  if (major < 24 || (major === 24 && (minor < 22 || (minor === 22 && patch < 1)))) return `Backfill needs Node 24.22.1 or later on PATH (found ${version.stdout.trim()}).`
  await flush($, true)
  const ran = await $.process.run(
    [
      'node', `${slash($.plugin.root)}/scripts/backfill.mjs`,
      '--ledger', S.root, '--projects', `${await configDir($)}/projects`,
      '--skip', await $.session.id(), '--tz-offset', String(S.tzOffset),
      ...(month === undefined ? [] : ['--month', month]), ...flags,
    ],
    { timeoutMs: 600_000 },
  )
  const last = ran.stdout.trim().split(/\r?\n/).at(-1) ?? ''
  let done: BackfillDone | undefined
  try {
    done = JSON.parse(last) as BackfillDone
  } catch {
    done = undefined
  }
  if (ran.exitCode !== 0 || done === undefined) {
    return `Backfill failed (exit ${ran.exitCode}): ${(ran.stderr.trim() || last).slice(0, 300)}`
  }
  await refreshMonth($)

  return `Backfill${done.dryRun === true ? ' (dry run)' : ''}${month === undefined ? '' : ` ${month}`}: ${count(done.written ?? 0)} sessions ${done.dryRun === true ? 'to write' : 'written'}, ${count(done.calls ?? 0)} calls, ${usd(done.cost ?? 0)} list-price; ${count(done.kept ?? 0)} kept as they were; ${dur(done.ms ?? 0)}.`
}

export async function runBackfill($: Engine, args: readonly string[]): Promise<void> {
  try {
    $.ui.toast(await backfill($, args), { timeoutMs: 15_000 })
  } catch (err) {
    $.ui.toast(`Backfill failed: ${String(err).slice(0, 300)}`, { timeoutMs: 15_000 })
  } finally {
    S.isBackfilling = false
  }
}

export function startBackfill($: Engine, args: readonly string[]): string {
  if (S.isBackfilling) return 'Backfill is already running.'
  S.isBackfilling = true
  $.clock.after(0, () => void guard($, S.ctx, 'backfill', () => runBackfill($, args)))

  return 'Backfill started: reading the transcripts. A toast says when it is done.'
}

export async function writeReport($: Engine, wanted: string | undefined): Promise<string> {
  const now = await $.clock.now()
  const month = wanted !== undefined && /^\d{4}-\d{2}$/.test(wanted) ? wanted : monthKey(now, S.tzOffset)
  await flush($, true)
  const ledgers = latestBySession(await loadLedgers($, [month, prevMonth(month)]))
  const roots = [...new Set(ledgers.flatMap(l => (l.repo === undefined ? [] : [l.repo.root])))]
  const output: RepoOutput[] = []
  for (const repoRoot of roots) output.push(await gitOutput($, repoRoot, month))
  const report = buildReport({ month, ledgers, output, generatedAt: now, tzOffset: S.tzOffset, ledgerRoot: S.root, version: VERSION })
  const dir = slash(S.cfg.reportDir === '' ? `${S.root}/reports` : S.cfg.reportDir)
  await $.fs.write(`${dir}/usage-${month}.md`, report.md)
  await $.fs.write(`${dir}/usage-${month}.csv`, report.csv)

  return `Wrote ${dir}/usage-${month}.md and .csv: ${usd(report.total)} list-price over ${report.sessions} sessions.`
}
