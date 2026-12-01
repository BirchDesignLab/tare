import type { Acc, AgentKind, Ledger } from './state'
import { cacheHit, count, dayName, monthName, pct, tok, usd } from './format'
import { emptyAcc, monthDays, repoLabel } from './ledger'
import { PRICES_AS_OF } from '../../shared/prices'

/** What `git log` says a repo produced in the month: the author's commits on every branch, merges left out. */
export type RepoOutput = {
  root: string
  author?: string
  commits: number
  added: number
  removed: number
  error?: string
  /** Pull requests by `gh pr list --author @me`: opened and merged in the month; absent when gh could not say. */
  prs?: { opened: number; merged: number }
  prError?: string
}

/** The length of `gh pr list --json number` output, or undefined when it is not a JSON array. */
export const countPrs = (stdout: string): number | undefined => {
  try {
    const value: unknown = JSON.parse(stdout)

    return Array.isArray(value) ? value.length : undefined
  } catch {
    return undefined
  }
}

export const parseShortstat = (stdout: string): { commits: number; added: number; removed: number } => {
  let commits = 0
  let added = 0
  let removed = 0
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith('@')) commits += 1
    added += Number(/(\d+) insertions?\(\+\)/.exec(line)?.[1] ?? 0)
    removed += Number(/(\d+) deletions?\(-\)/.exec(line)?.[1] ?? 0)
  }

  return { commits, added, removed }
}

const sumAcc = (list: readonly Acc[]): Acc =>
  list.reduce(
    (a, b) => ({
      calls: a.calls + b.calls,
      in: a.in + b.in,
      cw: a.cw + b.cw,
      cr: a.cr + b.cr,
      out: a.out + b.out,
      cost: a.cost + b.cost,
      ctxSum: a.ctxSum + b.ctxSum,
      peakCtx: Math.max(a.peakCtx, b.peakCtx),
    }),
    emptyAcc(),
  )

const SPLIT: readonly [string, readonly AgentKind[]][] = [
  ['main', ['main']],
  ['subagent', ['subagent', 'teammate']],
  ['workflow', ['workflow']],
  ['other', ['fork', 'other']],
]

const localTime = (ms: number, tzOffset: number): string =>
  new Date(ms - tzOffset * 60_000).toISOString().slice(0, 16).replace('T', ' ')

const cell = (value: string | number): string => String(value).replace(/\|/g, '\\|')

const table = (head: readonly string[], rows: readonly (readonly (string | number)[])[]): string =>
  [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map(row => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n')

const csvField = (value: string | number): string => {
  const text = String(value)

  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export type ReportInput = {
  month: string
  ledgers: readonly Ledger[]
  output: readonly RepoOutput[]
  generatedAt: number
  tzOffset: number
  ledgerRoot: string
  version: string
}

type SessionPart = {
  l: Ledger
  /** The month's part of the session, from its days. */
  acc: Acc
  /** That part over the whole session, for the splits a ledger keeps per session (model, kind). */
  share: number
}

export const buildReport = (r: ReportInput): { md: string; csv: string; total: number; sessions: number } => {
  const parts: SessionPart[] = r.ledgers
    .flatMap(l => {
      const days = monthDays(l, r.month)
      if (days.length === 0) return []
      const acc = sumAcc(days.map(([, a]) => a))
      const share = l.totals.cost > 0 ? acc.cost / l.totals.cost : 0

      return [{ l, acc, share }]
    })
    .sort((a, b) => b.acc.cost - a.acc.cost)

  const total = sumAcc(parts.map(p => p.acc))
  const splitOf = (p: SessionPart): number[] =>
    SPLIT.map(([, kinds]) => kinds.reduce((sum, kind) => sum + (p.l.byKind[kind]?.cost ?? 0), 0) * p.share)
  const split = parts.reduce((sums, p) => splitOf(p).map((v, i) => v + (sums[i] ?? 0)), SPLIT.map(() => 0))

  const byModel: Record<string, { calls: number; cost: number }> = {}
  const byDay: Record<string, Acc> = {}
  const byRepo: Record<string, { root?: string; sessions: number; calls: number; cost: number }> = {}
  for (const p of parts) {
    for (const [model, a] of Object.entries(p.l.byModel)) {
      const row = (byModel[model] ??= { calls: 0, cost: 0 })
      row.calls += a.calls * p.share
      row.cost += a.cost * p.share
    }
    for (const [day, a] of monthDays(p.l, r.month)) byDay[day] = sumAcc([byDay[day] ?? emptyAcc(), a])
    const repo = (byRepo[repoLabel(p.l)] ??= {
      sessions: 0,
      calls: 0,
      cost: 0,
      ...(p.l.repo === undefined ? {} : { root: p.l.repo.root }),
    })
    repo.sessions += 1
    repo.calls += p.acc.calls
    repo.cost += p.acc.cost
  }

  const outputOf = new Map(r.output.map(o => [o.root, o]))
  const commits = r.output.reduce((sum, o) => sum + o.commits, 0)
  const added = r.output.reduce((sum, o) => sum + o.added, 0)
  const removed = r.output.reduce((sum, o) => sum + o.removed, 0)
  const withPrs = r.output.filter(o => o.prs !== undefined)
  const opened = withPrs.reduce((sum, o) => sum + (o.prs?.opened ?? 0), 0)
  const merged = withPrs.reduce((sum, o) => sum + (o.prs?.merged ?? 0), 0)
  const prsOf = (o: RepoOutput | undefined): string =>
    o?.prs === undefined ? '-' : `${count(o.prs.opened)} / ${count(o.prs.merged)}`
  const engineParts = parts.filter(p => p.l.engine.costUsd !== undefined)
  const engineCost = engineParts.reduce((sum, p) => sum + (p.l.engine.costUsd ?? 0), 0)
  const rateKinds = [...new Set(parts.flatMap(p => p.l.engine.rateLimitKinds))]
  const failed = r.output.filter(o => o.error !== undefined)
  const share = (cost: number): string => (total.cost > 0 ? pct((cost / total.cost) * 100) : '-')

  const md = [
    `# Claude Code usage: ${monthName(r.month)} ${r.month.slice(0, 4)}`,
    '',
    `Generated ${localTime(r.generatedAt, r.tzOffset)} by usage-meter ${r.version} from ${parts.length} session ledgers in \`${r.ledgerRoot}\`.`,
    'Spend is the list-price equivalent (platform.claude.com pricing, ${PRICES_AS_OF}) of every model call the sessions made: main thread, subagents, workflow agents and the engine\'s own forks. Engine cost is what Claude Code reported for the same sessions, whole sessions, at the prices it was given.',
    '',
    '## Summary',
    '',
    table(
      ['Measure', 'Value'],
      [
        ['Spend, list-price equivalent', usd(total.cost)],
        ['Engine-reported cost (whole sessions)', engineParts.length === 0 ? 'not reported' : `${usd(engineCost)} (${engineParts.length} of ${parts.length} sessions)`],
        ['Sessions', count(parts.length)],
        ['Model calls', count(total.calls)],
        ['Tokens: input / cache write / cache read / output', `${tok(total.in)} / ${tok(total.cw)} / ${tok(total.cr)} / ${tok(total.out)}`],
        ['Average context per call', total.calls === 0 ? '-' : tok(total.ctxSum / total.calls)],
        ['Cache hit ratio', pct(cacheHit(total))],
        ['Main / subagent / workflow / other', split.map(cost => share(cost)).join(' / ')],
        ['Commits (yours, all branches, no merges)', count(commits)],
        ['Lines added / removed', `+${count(added)} / -${count(removed)}`],
        ['Spend per commit', commits === 0 ? '-' : usd(total.cost / commits)],
        ['PRs opened / merged (yours, gh)', withPrs.length === 0 ? 'not available' : `${count(opened)} / ${count(merged)} (${withPrs.length} of ${r.output.length} repos)`],
        ['Spend per merged PR', merged === 0 ? '-' : usd(total.cost / merged)],
      ],
    ),
    '',
    '## By model',
    '',
    table(
      ['Model', 'Calls', 'Spend', 'Share'],
      Object.entries(byModel)
        .sort((a, b) => b[1].cost - a[1].cost)
        .map(([model, m]) => [model, count(m.calls), usd(m.cost), share(m.cost)]),
    ),
    '',
    '## By day',
    '',
    table(
      ['Day', 'Calls', 'Spend', 'Avg context'],
      Object.keys(byDay)
        .sort()
        .map(day => {
          const a = byDay[day] ?? emptyAcc()

          return [dayName(day), count(a.calls), usd(a.cost), a.calls === 0 ? '-' : tok(a.ctxSum / a.calls)]
        }),
    ),
    '',
    '## By repo',
    '',
    table(
      ['Repo', 'Sessions', 'Calls', 'Spend', 'Commits', 'Lines +/-', 'PRs opened / merged'],
      Object.entries(byRepo)
        .sort((a, b) => b[1].cost - a[1].cost)
        .map(([name, repo]) => {
          const o = repo.root === undefined ? undefined : outputOf.get(repo.root)

          return [
            name,
            count(repo.sessions),
            count(repo.calls),
            usd(repo.cost),
            o === undefined || o.error !== undefined ? '-' : count(o.commits),
            o === undefined || o.error !== undefined ? '-' : `+${count(o.added)} / -${count(o.removed)}`,
            prsOf(o),
          ]
        }),
    ),
    '',
    '## Sessions (top 25 by spend)',
    '',
    table(
      ['Started', 'Repo', 'Calls', 'Spend', 'Avg context', 'Main / sub / workflow / other'],
      parts.slice(0, 25).map(p => [
        localTime(p.l.startedAt, r.tzOffset),
        `${repoLabel(p.l)}${p.l.repo?.branch === undefined ? '' : `@${p.l.repo.branch}`}`,
        count(p.acc.calls),
        usd(p.acc.cost),
        p.acc.calls === 0 ? '-' : tok(p.acc.ctxSum / p.acc.calls),
        splitOf(p).map(cost => usd(cost)).join(' / '),
      ]),
    ),
    '',
    '## Notes',
    '',
    `- Rate-limit kinds the engine reported: ${rateKinds.length === 0 ? 'none' : rateKinds.join(', ')}.`,
    '- Commits and lines come from `git log --all --no-merges` in each repo the sessions ran in, by the repo\'s `user.email`.',
    ...failed.map(o => `- git log failed in \`${o.root}\`: ${o.error ?? ''}`),
    '- PRs come from `gh pr list --author @me --state all` with `created:` and `merged:` searches over the month, in each repo with a remote.',
    ...r.output.flatMap(o => (o.prError === undefined ? [] : [`- No PR counts for \`${o.root}\`: ${o.prError}`])),
    '',
  ].join('\n')

  const head = [
    'session_id', 'started', 'ended', 'repo', 'branch', 'calls', 'spend_usd', 'engine_cost_usd',
    'input_tokens', 'cache_write_tokens', 'cache_read_tokens', 'output_tokens', 'avg_ctx', 'peak_ctx',
    'main_usd', 'subagent_usd', 'workflow_usd', 'other_usd',
  ]
  const csv = [
    head.join(','),
    ...parts.map(p =>
      [
        p.l.sessionId,
        localTime(p.l.startedAt, r.tzOffset),
        p.l.endedAt === undefined ? '' : localTime(p.l.endedAt, r.tzOffset),
        repoLabel(p.l),
        p.l.repo?.branch ?? '',
        p.acc.calls,
        p.acc.cost.toFixed(4),
        p.l.engine.costUsd === undefined ? '' : p.l.engine.costUsd.toFixed(4),
        p.acc.in,
        p.acc.cw,
        p.acc.cr,
        p.acc.out,
        p.acc.calls === 0 ? 0 : Math.round(p.acc.ctxSum / p.acc.calls),
        p.acc.peakCtx,
        ...splitOf(p).map(cost => cost.toFixed(4)),
      ]
        .map(csvField)
        .join(','),
    ),
    '',
  ].join('\n')

  return { md, csv, total: total.cost, sessions: parts.length }
}
