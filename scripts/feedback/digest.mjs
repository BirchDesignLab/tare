#!/usr/bin/env node
// Feedback digest: read signal records, group them, compare with the last run, propose issues. Format: docs/feedback-format.md.
//
//   node scripts/feedback/digest.mjs [--since 30d] [--dirs a,b] [--json] [--file <signature> [--tool <tool>]]
//
// Reads only. `--file <signature>` is the one path that writes to GitHub (issue plus board item), from an existing draft.
// No dependencies; `gh` is called through one injectable runner so tests never touch the network.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const OWNER = 'BirchDesignLab'
const DEFAULT_THRESHOLDS = { events: 3, sessions: 2 }
const ALWAYS = new Set(['gripe', 'correction'])
const TOOLS = new Set(['tare', 'centimanus', 'kit'])
const TOOLS_RE = /^(tare|centimanus|kit)-/
const SIG_RE = /^[a-z0-9:-]+$/
const TRACKER = { tare: { repo: `${OWNER}/tare`, board: 11 }, kit: { repo: `${OWNER}/tare`, board: 11 }, centimanus: { repo: `${OWNER}/centimanus`, board: 9 } }

export const configDir = (env = process.env, home = homedir()) => (env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR : join(home, '.claude'))
const trackerOf = tool => TRACKER[tool] ?? TRACKER.tare
const readJson = file => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const writeJson = (file, value) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}
const isStr = x => typeof x === 'string' && x !== ''

// The gh runner: args in, { ok, stdout } out.
export const ghRun = args => {
  const r = spawnSync('gh', args, { encoding: 'utf8' })
  return { ok: r.status === 0, stdout: r.stdout ?? '' }
}

export function parseSince(s) {
  const m = /^(\d+)([dwh])$/.exec(s ?? '')
  return m ? Number(m[1]) * { h: 36e5, d: 864e5, w: 6048e5 }[m[2]] : null
}

// One line to a record, or null when it must be skipped.
export function parseLine(line) {
  let r
  try {
    r = JSON.parse(line)
  } catch {
    return null
  }
  if (!r || typeof r !== 'object' || r.v !== 1) return null
  if (![r.id, r.at, r.source, r.version, r.signature].every(isStr)) return null
  if (!SIG_RE.test(r.signature) || Number.isNaN(Date.parse(r.at))) return null
  if (!isStr(r.session) && !isStr(r.run)) return null
  if (!('project' in r) || (r.project !== null && typeof r.project !== 'string')) return null
  return r
}

export function readFolder(dir) {
  const out = { records: [], skipped: 0 }
  const seen = new Set()
  let months
  try {
    months = readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && /^\d{4}-\d{2}$/.test(e.name))
  } catch {
    return out
  }
  for (const m of months) {
    let files = []
    try {
      files = readdirSync(join(dir, m.name)).filter(f => f.endsWith('.jsonl'))
    } catch {}
    for (const f of files) {
      let text = ''
      try {
        text = readFileSync(join(dir, m.name, f), 'utf8')
      } catch {
        continue
      }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        const r = parseLine(line)
        if (!r) out.skipped++
        else if (!seen.has(r.id)) {
          seen.add(r.id)
          out.records.push(r)
        }
      }
    }
  }
  return out
}

// Memory files of type: feedback, as local correction records.
export function readMemory(config) {
  const out = []
  const root = join(config, 'projects')
  let projects = []
  try {
    projects = readdirSync(root)
  } catch {
    return out
  }
  for (const p of projects) {
    const mem = join(root, p, 'memory')
    let files = []
    try {
      files = readdirSync(mem).filter(f => f.endsWith('.md'))
    } catch {
      continue
    }
    for (const f of files) {
      try {
        const text = readFileSync(join(mem, f), 'utf8').replace(/\r\n/g, '\n')
        const fm = /^---\n([\s\S]*?)\n---/.exec(text)
        if (!fm || !/^type:\s*feedback\s*$/m.test(fm[1])) continue
        const desc = /^description:\s*(.*)$/m.exec(fm[1])?.[1]?.trim().replace(/^["']|["']$/g, '') || null
        const id = `memory:${p}/${f}`
        out.push({ v: 1, id, at: statSync(join(mem, f)).mtime.toISOString(), source: 'tare/memory', version: '', session: id, signature: 'correction', project: null, tool: null, text: desc ?? undefined })
      } catch {}
    }
  }
  return out
}

const toolOf = r => (TOOLS.has(r.tool) ? r.tool : (/^(tare|centimanus)\//.exec(r.source)?.[1] ?? null))
const verParts = v => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v).split('+')[0])
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}
// Negative, 0, positive; NaN when either is not a version. The part after + is ignored.
export function cmpVersion(a, b) {
  const x = verParts(a)
  const y = verParts(b)
  if (!x || !y) return NaN
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

const stats = recs => {
  const events = recs.reduce((n, r) => n + (Number.isInteger(r.count) && r.count >= 1 ? r.count : 1), 0)
  const sessions = new Set(recs.map(r => r.session ?? r.run)).size
  return { events, sessions, rate: sessions ? events / sessions : 0 }
}

export function group(records) {
  const by = new Map()
  for (const r of records) {
    const tool = toolOf(r)
    const key = `${tool}|${r.signature}`
    if (!by.has(key)) by.set(key, { tool, signature: r.signature, recs: [] })
    by.get(key).recs.push(r)
  }
  return [...by.entries()].map(([key, g]) => {
    const ats = g.recs.map(r => r.at).sort((a, b) => Date.parse(a) - Date.parse(b))
    const versions = [...new Set(g.recs.map(r => r.version).filter(Boolean))].sort((a, b) => cmpVersion(a, b) || a.localeCompare(b))
    return {
      key,
      tool: g.tool,
      signature: g.signature,
      ...stats(g.recs),
      projects: [...new Set(g.recs.map(r => r.project).filter(Boolean))].sort(),
      first: ats[0],
      last: ats.at(-1),
      versions,
      texts: [...new Set(g.recs.map(r => r.text).filter(Boolean))],
      records: g.recs,
    }
  })
}

// Against the last state: new (not seen), rising / falling (rate moved by a quarter), gone (in the state, no records now).
export function compare(groups, prev) {
  const old = prev?.groups ?? {}
  const out = { new: [], rising: [], falling: [], gone: [] }
  for (const g of groups) {
    const p = old[g.key]
    if (!p) out.new.push(g)
    else if (g.rate >= p.rate * 1.25) out.rising.push(g)
    else if (g.rate <= p.rate * 0.75) out.falling.push(g)
  }
  const now = new Set(groups.map(g => g.key))
  out.gone = Object.keys(old).filter(k => !now.has(k))
  return out
}

// Public names stay; the rest become private-<n>, assigned on first sight and written back to the config.
export function aliasProjects(projects, config = {}) {
  const cfg = { ...config, aliases: { ...(config.aliases ?? {}) } }
  const pub = new Set(cfg.public ?? [])
  let n = Math.max(0, ...Object.values(cfg.aliases).map(a => Number(/^private-(\d+)$/.exec(a)?.[1] ?? 0)))
  const names = []
  for (const p of projects) {
    if (!p) continue
    if (pub.has(p)) names.push(p)
    else {
      cfg.aliases[p] ??= `private-${++n}`
      names.push(cfg.aliases[p])
    }
  }
  return { names, config: cfg }
}

const hasSigLine = (body, sig) => String(body ?? '').split(/\r?\n/).some(l => l.trim() === `feedback-signature: ${sig}`)
const issues = (gh, repo, state, sig, fields) => {
  const r = gh(['issue', 'list', '--repo', repo, '--state', state, '--search', `feedback-signature: ${sig}`, '--json', fields])
  if (!r.ok) return null
  try {
    return JSON.parse(r.stdout).filter(i => hasSigLine(i.body, sig))
  } catch {
    return null
  }
}

export function propose(groups, thresholds, gh) {
  const t = { ...DEFAULT_THRESHOLDS, ...(thresholds ?? {}) }
  const out = { proposals: [], hasOpen: [], unknown: false }
  for (const g of groups) {
    if (!(ALWAYS.has(g.signature) || (g.events >= t.events && g.sessions >= t.sessions))) continue
    const open = issues(gh, trackerOf(g.tool).repo, 'open', g.signature, 'number,body')
    if (open === null) {
      out.unknown = true
      out.proposals.push(g)
    } else if (open.length) out.hasOpen.push(g)
    else out.proposals.push(g)
  }
  return out
}

// Built from the signature and counts only: never text, detail or ref.
export function draftFor(g, projectNames) {
  return [
    `# Feedback: ${g.signature} (${g.tool ?? 'tare'})`,
    '',
    `- tool: ${g.tool ?? 'tare'}`,
    `- signature: ${g.signature}`,
    `- events: ${g.events} across ${g.sessions} session(s) or run(s), ${g.projects.length} project(s)`,
    `- versions seen: ${g.versions.join(', ') || 'none'}`,
    `- first seen: ${g.first}`,
    `- last seen: ${g.last}`,
    `- projects: ${projectNames.join(', ') || 'none'}`,
    '',
    `feedback-signature: ${g.signature}`,
    '',
  ].join('\n')
}

// Rate before and after each fix a closed issue records. Any record after the fix means not fixed.
export function verify(g, repo, gh) {
  const closed = issues(gh, repo, 'closed', g.signature, 'number,body,comments')
  if (!closed) return []
  const out = []
  for (const i of closed) {
    const text = [i.body, ...(i.comments ?? []).map(c => c.body)].join('\n')
    const fixedIn = /^fixed-in:\s*(\S+)/m.exec(text)?.[1]
    const fixedAt = /^fixed-at:\s*(\S+)/m.exec(text)?.[1]
    let after
    if (fixedIn) after = r => cmpVersion(r.version, fixedIn) >= 0
    else if (fixedAt && !Number.isNaN(Date.parse(fixedAt))) after = r => Date.parse(r.at) >= Date.parse(fixedAt)
    else continue
    const a = g.records.filter(after)
    out.push({ number: i.number, fixedIn, fixedAt, before: stats(g.records.filter(r => !after(r))), after: stats(a), notFixed: a.length > 0, tool: g.tool, signature: g.signature })
  }
  return out
}

const fmt = n => (Math.round(n * 100) / 100).toString()
const line = (g, names) => `- ${g.tool ?? 'tare'} \`${g.signature}\`: ${g.events} events, ${g.sessions} session(s)/run(s), rate ${fmt(g.rate)}, ${g.projects.length} project(s)${names ? ` (${names(g).join(', ')})` : ''}, ${g.first} to ${g.last}, versions ${g.versions.join(', ') || 'none'}${g.texts.length ? `; texts: ${g.texts.slice(0, 5).map(t => `"${t}"`).join(' | ')}` : ''}`

export function render({ date, groups, cmp, proposals, unknown, verified, skipped, hasOpen = [], names }) {
  const events = groups.reduce((n, g) => n + g.events, 0)
  const bad = verified.filter(v => v.notFixed)
  const L = [`# Feedback digest ${date}`, '', `${groups.length} signature group(s), ${events} events; ${cmp.new.length} new, ${cmp.rising.length} rising, ${cmp.falling.length} falling, ${cmp.gone.length} gone; ${proposals.length} proposal(s); ${bad.length} not fixed.`, '']
  L.push('## New and rising', '')
  for (const g of cmp.new) L.push(`${line(g, names)} (new)`)
  for (const g of cmp.rising) L.push(`${line(g, names)} (rising)`)
  if (!cmp.new.length && !cmp.rising.length) L.push('None.')
  L.push('', '## Proposals', '')
  if (unknown) L.push('Note: gh failed, so open issues are unknown; these may already be filed.', '')
  for (const p of proposals) L.push(`${line(p.group, names)}`, `  draft: ${p.draft}`, `  file: node scripts/feedback/digest.mjs --file ${p.group.signature}`)
  if (!proposals.length) L.push('None.')
  if (hasOpen.length) L.push('', `Already open: ${hasOpen.map(g => g.signature).join(', ')}`)
  L.push('', '## Not fixed', '')
  for (const v of bad) L.push(`- ${v.tool ?? 'tare'} \`${v.signature}\` issue #${v.number}, fixed ${v.fixedIn ? `in ${v.fixedIn}` : `at ${v.fixedAt}`}: rate ${fmt(v.before.rate)} before, ${fmt(v.after.rate)} after (${v.after.events} events since)`)
  if (!bad.length) L.push('None.')
  const ok = verified.filter(v => !v.notFixed)
  if (ok.length) L.push('', 'Fixes holding:', ...ok.map(v => `- \`${v.signature}\` #${v.number}: rate ${fmt(v.before.rate)} before, ${fmt(v.after.rate)} after`))
  L.push('', '## Falling and gone', '')
  for (const g of cmp.falling) L.push(`${line(g, names)} (falling)`)
  for (const k of cmp.gone) L.push(`- ${k.replace('|', ' ')} (gone)`)
  if (!cmp.falling.length && !cmp.gone.length) L.push('None.')
  L.push('', `Skipped lines: ${skipped}`, '')
  return L.join('\n')
}

export function run({ config = configDir(), now = Date.now(), gh = ghRun, dirs, since = '30d' } = {}) {
  const root = join(config, 'tare')
  const cfgFile = join(root, 'feedback.json')
  const cfg = readJson(cfgFile) ?? {}
  const folders = dirs ?? [join(root, 'feedback'), ...(Array.isArray(cfg.dirs) ? cfg.dirs : [])]
  const seen = new Set()
  let skipped = 0
  let records = []
  for (const d of folders) {
    const r = readFolder(d)
    skipped += r.skipped
    for (const x of r.records) if (!seen.has(x.id)) (seen.add(x.id), records.push(x))
  }
  records.push(...readMemory(config))
  const ms = parseSince(since)
  if (ms !== null) records = records.filter(r => now - Date.parse(r.at) <= ms)

  const groups = group(records)
  const digests = join(root, 'feedback', 'digests')
  const stateFile = join(digests, 'state.json')
  const cmp = compare(groups, readJson(stateFile))
  const { config: cfg2 } = aliasProjects(groups.flatMap(g => g.projects).sort(), cfg)
  if (JSON.stringify(cfg2) !== JSON.stringify(cfg)) writeJson(cfgFile, cfg2)
  const pub = new Set(cfg2.public ?? [])
  const names = g => g.projects.map(p => (pub.has(p) ? p : cfg2.aliases[p]))

  const prop = propose(groups, cfg.thresholds, gh)
  const proposals = prop.proposals.map(g => {
    const file = join(digests, 'drafts', `${g.tool ?? 'tare'}-${g.signature.replace(/:/g, '-')}.md`)
    if (!existsSync(file)) {
      mkdirSync(join(digests, 'drafts'), { recursive: true })
      writeFileSync(file, draftFor(g, names(g)))
    }
    return { group: g, draft: file }
  })
  const verified = groups.flatMap(g => verify(g, trackerOf(g.tool).repo, gh))
  const date = new Date(now).toISOString().slice(0, 10)
  const report = render({ date, groups, cmp, proposals, unknown: prop.unknown, verified, skipped, hasOpen: prop.hasOpen, names })
  mkdirSync(digests, { recursive: true })
  writeFileSync(join(digests, `${date}.md`), report)
  writeJson(stateFile, { at: new Date(now).toISOString(), groups: Object.fromEntries(groups.map(g => [g.key, { events: g.events, sessions: g.sessions, rate: g.rate }])) })
  return { date, report, groups, cmp, proposals, unknown: prop.unknown, hasOpen: prop.hasOpen, verified, skipped, names }
}

// The structured result, without raw records, projects aliased.
export function toJson(r) {
  const plain = g => ({ ...g, projects: r.names(g), records: undefined })
  return {
    date: r.date,
    groups: r.groups.map(plain),
    new: r.cmp.new.map(g => g.key),
    rising: r.cmp.rising.map(g => g.key),
    falling: r.cmp.falling.map(g => g.key),
    gone: r.cmp.gone,
    proposals: r.proposals.map(p => ({ signature: p.group.signature, tool: p.group.tool, draft: p.draft })),
    ghUnknown: r.unknown,
    verified: r.verified,
    skipped: r.skipped,
  }
}

// File one proposal from its draft, then add it to the board. The only code that writes to GitHub.
export function fileDraft(signature, { config = configDir(), gh = ghRun, tool: want } = {}) {
  const dir = join(config, 'tare', 'feedback', 'digests', 'drafts')
  const slug = signature.replace(/:/g, '-')
  let names = []
  try {
    names = readdirSync(dir)
  } catch {}
  const hits = names.filter(f => (want ? f === `${want}-${slug}.md` : TOOLS_RE.test(f) && f.replace(/^[a-z]+-/, '') === `${slug}.md`))
  if (!hits.length) throw new Error(`no draft for ${signature} in ${dir}`)
  if (hits.length > 1) throw new Error(`more than one draft matches ${signature} (${hits.join(', ')}): pass --tool`)
  const file = join(dir, hits[0])
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const [first, ...rest] = text.split('\n')
  const title = first.replace(/^#\s*/, '').trim()
  const body = rest.join('\n').trim() + '\n'
  if (!hasSigLine(body, signature)) throw new Error(`draft lacks the line "feedback-signature: ${signature}"`)
  const tool = /^- tool:\s*(\S+)/m.exec(body)?.[1]
  const { repo, board } = trackerOf(tool)
  const made = gh(['issue', 'create', '--repo', repo, '--title', title, '--body', body])
  if (!made.ok) throw new Error('gh issue create failed')
  const url = made.stdout.trim().split(/\s+/).at(-1)
  const notes = []
  const out = { url, notes }
  const parse = r => {
    try {
      return r.ok ? JSON.parse(r.stdout) : null
    } catch {
      return null
    }
  }
  const fields = parse(gh(['project', 'field-list', String(board), '--owner', OWNER, '--format', 'json']))?.fields
  const proj = parse(gh(['project', 'view', String(board), '--owner', OWNER, '--format', 'json']))?.id
  const item = parse(gh(['project', 'item-add', String(board), '--owner', OWNER, '--url', url, '--format', 'json']))?.id
  if (!fields || !proj || !item) {
    notes.push(`issue filed, but the board step failed (project ${board}): add it by hand`)
    return out
  }
  const evidence = ALWAYS.has(signature) ? 'Seen by owner' : 'Lead in code'
  for (const [name, value] of [['Status', 'Todo'], ['Kind', 'Bug'], ['Evidence', evidence], ['Size', 'S']]) {
    const f = fields.find(x => x.name.toLowerCase() === name.toLowerCase())
    const o = f?.options?.find(x => x.name.toLowerCase() === value.toLowerCase())
    if (!f || !o) {
      notes.push(`${name} = ${value} skipped: ${f ? 'no such option' : 'no such field'} on board ${board}`)
      continue
    }
    const r = gh(['project', 'item-edit', '--id', item, '--project-id', proj, '--field-id', f.id, '--single-select-option-id', o.id])
    if (!r.ok) notes.push(`${name} = ${value} failed to set`)
  }
  return out
}

function main(argv) {
  const opt = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') opt.json = true
    else if (['--since', '--dirs', '--file', '--tool'].includes(a)) opt[a.slice(2)] = argv[++i]
  }
  if (opt.file) {
    const r = fileDraft(opt.file, { tool: opt.tool })
    console.log(r.url)
    for (const n of r.notes) console.log(`note: ${n}`)
    return
  }
  const r = run({ since: opt.since ?? '30d', dirs: opt.dirs ? opt.dirs.split(',').filter(Boolean) : undefined })
  console.log(opt.json ? JSON.stringify(toJson(r), null, 2) : r.report)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2))
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}
