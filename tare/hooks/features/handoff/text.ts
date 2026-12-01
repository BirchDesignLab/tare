import type { SessionMessage } from 'claude-code'

/** Where the resume prompt names the handoff before the file has a path; filled in on save. */
export const PLACEHOLDER = '{{HANDOFF}}'

export type Sample = { name: string; text: string }

const SAMPLE_CHARS = 12_000

const format = (dir: string, sample: Sample | undefined, who: string): string =>
  [
    sample === undefined
      ? `The format (${dir}/ holds no handoff yet):`
      : `The format: this repo's handoffs in ${dir}/. The newest, ${sample.name}, is below as a sample of the shape; its facts are another session's.`,
    '- "# Handoff <MM-DD-YY>: <what this session was>"',
    '- "## State": branch, commits or that nothing is committed, versions, what is installed, which checks pass with their counts.',
    '- What was built or changed, a table where the sample uses one.',
    '- What was checked live or by eye, and what was not.',
    '- "## Learned": facts a later session would otherwise find out again (API behaviour, gotchas, measured numbers).',
    '- Conventions or decisions the next session must follow, when there are any.',
    '- "## Open": numbered, what is left and why.',
    `- Last, "## Resume prompt" with one fenced block: a self-contained prompt for a fresh session that continues this work where it stands. It names this handoff as ${PLACEHOLDER} (the path is filled in on save), says what to read first, what to do next and what done looks like.`,
    '',
    `Only facts from ${who}: exact paths, commit hashes, test counts and numbers as they appeared. Say where something was not verified. Keep it as short as the sample.`,
    ...(sample === undefined ? [] : ['', `<sample name="${sample.name}">`, sample.text.slice(0, SAMPLE_CHARS), '</sample>']),
  ].join('\n')

const fileLine = (today: string): string =>
  `<!-- file: ${today}-<slug> -->\nwhere <slug> is two or three lowercase words joined by hyphens naming the work.`

/** The one user message a fork answers over the session's own cached transcript. */
export const forkPrompt = (o: { dir: string; today: string; sample?: Sample; rulings?: string }): string =>
  [
    `Write this session's handoff now: the Markdown file a fresh session starts from, saved under ${o.dir}/. Call no tools. Reply with the file alone, no preamble, its first line:`,
    fileLine(o.today),
    '',
    format(o.dir, o.sample, 'this conversation'),
    ...(o.rulings ? ['', o.rulings] : []),
  ].join('\n')

/** A cold cache or no snapshot to fork: the same ask over a condensed transcript, as one completion. */
export const transcriptPrompt = (o: { dir: string; today: string; sample?: Sample; rulings?: string; transcript: string }): string =>
  [
    '<transcript>',
    o.transcript,
    '</transcript>',
    '',
    `Write the handoff of the session in the transcript above: the Markdown file a fresh session starts from, saved under ${o.dir}/. Tool results in it are cut short; do not guess what was cut. Reply with the file alone, no preamble, its first line:`,
    fileLine(o.today),
    '',
    format(o.dir, o.sample, 'the transcript'),
    ...(o.rulings ? ['', o.rulings] : []),
  ].join('\n')

export const TRANSCRIPT_SYSTEM = "You write a coding session's handoff from its transcript, for the next session to start from."

/** The summarizer's extra instructions at a compaction: the handoff's sections, and where the dropped span went. */
export const COMPACT_GUIDE = [
  'Shape the summary as a handoff: the state (branch, commits, versions, what passes), what was built or changed, what was checked and what was not, what was learned, what is open, and the next step.',
  'Keep exact paths, commit hashes, test counts, numbers and error texts.',
  'End with this line: "The transcript before this compaction is saved; mcp__tare__recall searches it (load it through ToolSearch if it is not among your tools)."',
].join(' ')

/** The file name the reply asked for (`MM-DD-YY-slug`) and the file's text without that line or a wrapping fence. */
export const parseReply = (reply: string): { name?: string; body: string } => {
  let text = reply.trim()
  const fenced = /^```[a-z]*\n([\s\S]*)\n```$/.exec(text)
  if (fenced?.[1] !== undefined) text = fenced[1].trim()
  const line = /^<!--\s*file:\s*(\d{2}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]{0,60})\s*-->[ \t]*\n?/.exec(text)
  const name = line?.[1]?.replace(/-+$/, '')
  if (line !== null) text = text.slice(line[0].length).trim()
  // A short preamble before the title ("Here is the handoff:") goes.
  const title = text.search(/^# /m)
  if (title > 0 && title < 300) text = text.slice(title)

  return { ...(name === undefined ? {} : { name }), body: `${text}\n` }
}

/** The fenced block under the last "Resume prompt" heading, or null. */
export const resumePromptOf = (body: string): string | null => {
  const lines = body.split('\n')
  let at = -1
  lines.forEach((line, i) => {
    if (/^#{2,4} .*resume prompt/i.test(line)) at = i
  })
  if (at < 0) return null
  const open = lines.findIndex((line, i) => i > at && /^```/.test(line))
  if (open < 0) return null
  const close = lines.findIndex((line, i) => i > open && /^```\s*$/.test(line))
  if (close < 0) return null
  const prompt = lines.slice(open + 1, close).join('\n').trim()

  return prompt === '' ? null : prompt
}

export const fillPath = (body: string, rel: string): string => body.split(PLACEHOLDER).join(rel)

/** `MM-DD-YY` of a time, in a zone `offsetMinutes` behind UTC (Date's getTimezoneOffset). */
export const dateOf = (ms: number, offsetMinutes: number): string => {
  const d = new Date(ms - offsetMinutes * 60_000)
  const two = (n: number) => String(n).padStart(2, '0')

  return `${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}-${two(d.getUTCFullYear() % 100)}`
}

/** A free file name in `taken`: `name.md`, else `name-2.md`, `name-3.md`. */
export const freeName = (name: string, taken: readonly string[]): string => {
  if (!taken.includes(`${name}.md`)) return `${name}.md`
  let n = 2
  while (taken.includes(`${name}-${n}.md`)) n += 1

  return `${name}-${n}.md`
}

/** The newest handoff in a listing: by the date in its name (`MM-DD-YY-`), then by time written. */
export const newestOf = (entries: readonly { name: string; mtimeMs: number }[]): string | undefined => {
  const key = (name: string): string => {
    const m = /^(\d{2})-(\d{2})-(\d{2})-/.exec(name)

    return m === null ? '' : `${m[3]}${m[1]}${m[2]}`
  }

  return [...entries]
    .filter(e => e.name.endsWith('.md'))
    .sort((a, b) => key(b.name).localeCompare(key(a.name)) || b.mtimeMs - a.mtimeMs)[0]?.name
}

const cut = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max)} [... ${text.length - max} characters cut]`

const inputOf = (input: Record<string, unknown>): string => {
  const own = ['command', 'file_path', 'path', 'pattern', 'query', 'description', 'prompt', 'url']
  const picked = own.filter(key => typeof input[key] === 'string').map(key => `${key}: ${String(input[key])}`)

  return cut(picked.length > 0 ? picked.join(' · ') : JSON.stringify(input), 400)
}

/** The transcript as text blocks, one per message: what each side said, each tool call and its result cut to `perResult`. */
export const entriesOf = (messages: readonly SessionMessage[], perResult: number): string[] =>
  messages.flatMap(m => {
    const parts: string[] = []
    if (m.text.trim() !== '') parts.push(m.text.trim())
    for (const use of m.toolUses) {
      parts.push(`-> ${use.tool} ${inputOf(use.input)}`)
      if (use.text !== undefined) parts.push(`<- ${use.isError === true ? 'error: ' : ''}${cut(use.text.trim(), perResult)}`)
    }

    return parts.length === 0 ? [] : [`## ${m.role}\n${parts.join('\n')}`]
  })

/** Entries held to `budget` characters: the opening fifth and the latest rest, with a marker where the middle went. */
export const fit = (entries: readonly string[], budget: number): string => {
  const total = entries.reduce((n, e) => n + e.length + 2, 0)
  if (total <= budget) return entries.join('\n\n')
  const head: string[] = []
  let used = 0
  for (const e of entries) {
    if (used + e.length + 2 > budget / 5) break
    head.push(e)
    used += e.length + 2
  }
  const tail: string[] = []
  for (let i = entries.length - 1; i >= head.length; i--) {
    const e = entries[i] ?? ''
    if (used + e.length + 2 > budget) break
    tail.unshift(e)
    used += e.length + 2
  }
  const dropped = entries.length - head.length - tail.length

  return [...head, `[... ${dropped} messages from the middle left out]`, ...tail].join('\n\n')
}

export type Passage = { file: string; index: number; text: string; score: number }

const termsOf = (query: string): string[] => [
  ...new Set(
    query
      .toLowerCase()
      .split(/[^\p{L}\p{N}_./\\-]+/u)
      .filter(t => t.length >= 3),
  ),
]

/** The entries of saved compaction files that best match `query`: every term counted, all terms and the phrase weigh more. */
export const search = (files: readonly { file: string; text: string }[], query: string, limit: number, width = 1500): Passage[] => {
  const terms = termsOf(query)
  const phrase = query.trim().toLowerCase()
  if (terms.length === 0 && phrase === '') return []
  const found: Passage[] = []
  for (const { file, text } of files) {
    text.split(/\n(?=## (?:user|assistant)\n)/).forEach((entry, index) => {
      // The file's head is the summary, which the conversation already holds.
      if (entry.startsWith('# Compaction')) return
      const low = entry.toLowerCase()
      let score = 0
      let hits = 0
      let first = -1
      for (const t of terms) {
        let n = 0
        let at = low.indexOf(t)
        if (at >= 0 && (first < 0 || at < first)) first = at
        while (at >= 0 && n < 5) {
          n += 1
          at = low.indexOf(t, at + t.length)
        }
        if (n > 0) hits += 1
        score += n
      }
      if (hits === terms.length && terms.length > 1) score += 5
      const at = phrase.length >= 3 ? low.indexOf(phrase) : -1
      if (at >= 0) {
        score += 10
        first = at
      }
      if (score === 0) return
      const from = Math.max(0, Math.min(first - Math.floor(width / 4), entry.length - width))
      const slice = entry.slice(from, from + width)
      found.push({ file, index, score, text: `${from > 0 ? '... ' : ''}${slice}${from + width < entry.length ? ' ...' : ''}` })
    })
  }

  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .sort((a, b) => a.file.localeCompare(b.file) || a.index - b.index)
}

/** The file a compaction leaves: when and why, the summary, then the span it replaced (each tool result up to 8,000 characters). */
export const spanText = (o: { at: string; trigger: string; summary: string; messages: readonly SessionMessage[] }): string =>
  [`# Compaction ${o.at} (${o.trigger})`, '', '## summary', o.summary.slice(0, 20_000), '', fit(entriesOf(o.messages, 8000), 3_500_000), ''].join('\n')
