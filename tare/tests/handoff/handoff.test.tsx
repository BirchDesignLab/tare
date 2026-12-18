// handoff's tests: tare with handoff on and every other feature off.

import type { ModelUsage, On, SessionMessage } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { readTzOffset } from '../../hooks/shared/tz'
import { dateOf, fit, freeName, newestOf, parseReply, resumePromptOf, search, spanText } from '../../hooks/features/handoff/text'
import { solo } from '../solo'

const MINUTE = 60_000
const RECALL_TOOL = 'mcp__tare__recall'
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const OCT_23 = Date.UTC(2026, 9, 23, 18, 0)
const ROOT = 'C:/git/demo'
const DIR = `${ROOT}/docs/handoffs`
const SPANS = 'C:/Users/dev/.claude/handoff/compactions/sess-1'
const WARM: ModelUsage = { input_tokens: 354, output_tokens: 4551, cache_read_input_tokens: 288_808, cache_creation_input_tokens: 13_261 }

const REPLY = [
  '<!-- file: 10-23-26-cache-pack -->',
  '# Handoff 10-23-26: the cache pack',
  '',
  '## State',
  '',
  '- Nothing committed.',
  '',
  '## Resume prompt',
  '',
  '```',
  'Continue the cache pack. Read {{HANDOFF}} first.',
  '```',
].join('\n')

describe('reply and file names', () => {
  test('the file line names the file; a fence and a short preamble go; the placeholder stays for the save', solo('handoff'), () => {
    expect(parseReply(REPLY).name).toBe('10-23-26-cache-pack')
    expect(parseReply(REPLY).body.startsWith('# Handoff 10-23-26')).toBe(true)
    const wrapped = parseReply(`\`\`\`markdown\nHere it is:\n# Handoff\n\nbody\n\`\`\``)
    expect(wrapped).toEqual({ body: '# Handoff\n\nbody\n' })
  })

  test('the resume prompt is the fenced block under the last Resume prompt heading', solo('handoff'), () => {
    expect(resumePromptOf(parseReply(REPLY).body)).toBe('Continue the cache pack. Read {{HANDOFF}} first.')
    expect(resumePromptOf('## P3-1 resume prompt\n\n```\nGo.\n```\n')).toBe('Go.')
    expect(resumePromptOf('# Handoff\n\n## Open\n')).toBeNull()
  })

  test('a taken name gets a number; the newest handoff goes by the date in its name', solo('handoff'), () => {
    expect(freeName('10-23-26-x', ['10-23-26-x.md', '10-23-26-x-2.md'])).toBe('10-23-26-x-3.md')
    expect(
      newestOf([
        { name: '10-22-26-discovery.md', mtimeMs: 9 },
        { name: '10-23-26-polish.md', mtimeMs: 2 },
        { name: '10-23-26-radar.md', mtimeMs: 5 },
        { name: 'notes.txt', mtimeMs: 99 },
      ]),
    ).toBe('10-23-26-radar.md')
    expect(dateOf(Date.UTC(2026, 9, 24, 3, 0), 300)).toBe('10-23-26')
  })

  test('a long transcript keeps its opening and its latest messages', solo('handoff'), () => {
    const entries = Array.from({ length: 100 }, (_, i) => `## user\nmessage ${i} ${'x'.repeat(80)}`)
    const text = fit(entries, 2000)
    expect(text.length).toBeLessThanOrEqual(2100)
    expect(text).toContain('message 0 ')
    expect(text).toContain('message 99 ')
    expect(text).toMatch(/\[\.\.\. \d+ messages from the middle left out\]/)
  })

  test('recall ranks the passage holding every term and the phrase first, and returns them oldest first', solo('handoff'), () => {
    const files = [
      { file: 'a.md', text: '## user\nthe keeper pings\n## assistant\nthe fork refresh check passed at 65 minutes\n## user\nfork it' },
      { file: 'b.md', text: '## assistant\nnothing here' },
    ]
    const found = search(files, 'fork refresh', 2)
    expect(found.map(p => p.index)).toEqual([1, 2])
    expect(found[0]?.text).toContain('fork refresh check')
    expect(search(files, 'zebra', 3)).toEqual([])
  })
})

const world = (on: On, files: Map<string, string>, toasts: string[], messages: SessionMessage[] = [], ownTools = false, model = 'claude-opus-5-5') => {
  // tare's entry toasts a welcome once per feature: seeded as already welcomed, so the toasts are handoff's alone.
  mock.store(on, { welcomed: ['handoff'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.root', () => ({ value: 'C:\\git\\demo' }))
  on('session.model', () => ({ value: model }))
  on('session.messages', () => ({ value: messages }))
  on('settings.read', () => ({ value: {} }))
  // The engine hands the hooks Windows paths: the map keys them with forward slashes.
  const key = (path: string) => path.replace(/\\/g, '/')
  on('fs.read', (_, e) => {
    const text = files.get(key(e.path))

    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(key(e.path), e.text)

    return { value: undefined }
  })
  on('fs.list', (_, e) => {
    const dir = `${key(e.path)}/`
    const names = [...files.keys()].filter(p => p.startsWith(dir) && !p.slice(dir.length).includes('/'))

    return { value: names.map(p => ({ name: p.slice(dir.length), kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  if (!ownTools) on('tool.register', (_, e) => ({ value: { tool: `mcp__tare__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
}

const PANE = {
  plugin: 'tare',
  component: 'Pane',
  requestId: 'handoff',
  props: { title: 'Handoff', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const turn = ($: Engine, turnId: string) => $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId, reason: 'answer' })

test('a warm session hands off by fork: saved in the repo format, reviewed in the pane, Start fresh clears and fills the box', solo('handoff'), async ($, on) => {
  const files = new Map<string, string>([[`${DIR}/10-23-26-polish.md`, '# Handoff 10-23-26: polish\n\n## State\n']])
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_23 })
  world(on, files, toasts)
  const forks: string[] = []
  on('model.fork', (_, e) => {
    forks.push(e.prompt)

    return { value: { isAnswered: true, text: REPLY, usage: WARM } }
  })
  const ran: string[] = []
  on('command.run', { command: 'clear' }, () => {
    ran.push('clear')

    return { text: '' }
  })
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true }
  })
  on('classic.SessionStart', () => ({}))

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await turn($, 't1')
  await clock.advance(10 * MINUTE)
  const answer = await $.command.run({ command: 'handoff', args: '', ...CMD })
  expect(answer.text).toBe('writing the handoff from the cache (about a minute); it opens here for review.')
  await clock.advance(1)

  expect(forks).toHaveLength(1)
  expect(forks[0]).toContain('The newest, 10-23-26-polish.md, is below as a sample')
  expect(forks[0]).toContain('<!-- file: 10-23-26-<slug> -->')
  const saved = files.get(`${DIR}/10-23-26-cache-pack.md`) ?? ''
  expect(saved).toContain('Read docs/handoffs/10-23-26-cache-pack.md first.')
  expect(saved.startsWith('# Handoff 10-23-26: the cache pack')).toBe(true)
  expect(toasts).toContain('saved docs/handoffs/10-23-26-cache-pack.md: review it in the pane.')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /written from the cache/ }))?.text).toBe(
      'written from the cache (read 289k, wrote 13k) · 5k out · about $0.26 · 0 s · claude-opus-5-5',
    )
    expect(await ui.find({ key: 'fresh' })).toBeDefined()
    if (surface === 'desktop') await ui.press({ key: 'fresh' })
    await ui.unmount()
  }
  // Start fresh queues nothing: it puts /clear in the box, and the person's Enter runs it.
  expect(ran).toEqual([])
  expect(filled).toEqual(['/clear'])
  await $.classic.SessionStart({ source: 'clear' } as never)
  expect(filled).toEqual(['/clear', 'Continue the cache pack. Read docs/handoffs/10-23-26-cache-pack.md first.'])
})

// #79: a queued command runs with the next submit, whatever that is: Start fresh puts /clear in the box instead.
test('Start fresh fills the box with /clear, never runs it, and fills the resume prompt only after a clear has started the session', solo('handoff'), async ($, on) => {
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_23 })
  world(on, new Map(), toasts)
  on('model.fork', () => ({ value: { isAnswered: true, text: REPLY, usage: WARM } }))
  const ran: string[] = []
  on('command.run', { command: 'clear' }, () => {
    ran.push('clear')

    return new Promise<never>(() => undefined)
  })
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true }
  })
  on('classic.SessionStart', () => ({}))

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await turn($, 't1')
  await clock.advance(10 * MINUTE)
  await $.command.run({ command: 'handoff', args: '', ...CMD })
  await clock.advance(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'fresh' })
  await ui.unmount()
  await clock.advance(1)
  expect(ran).toEqual([])
  expect(filled).toEqual(['/clear'])
  expect(toasts).toContain('Press Enter to clear; the handoff prompt fills after.')
  // no fill without a clear: a resume does not count
  await $.classic.SessionStart({ source: 'resume' } as never)
  expect(filled).toEqual(['/clear'])
  await $.classic.SessionStart({ source: 'clear' } as never)
  expect(filled).toEqual(['/clear', 'Continue the cache pack. Read docs/handoffs/10-23-26-cache-pack.md first.'])
  // once only
  await $.classic.SessionStart({ source: 'clear' } as never)
  expect(filled).toHaveLength(2)
})

test('where the box cannot be filled Start fresh says to type /clear, and keeps the wait', solo('handoff'), async ($, on) => {
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_23 })
  world(on, new Map(), toasts)
  on('model.fork', () => ({ value: { isAnswered: true, text: REPLY, usage: WARM } }))
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: e.text !== '/clear' }
  })
  on('classic.SessionStart', () => ({}))

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await turn($, 't1')
  await clock.advance(10 * MINUTE)
  await $.command.run({ command: 'handoff', args: '', ...CMD })
  await clock.advance(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'fresh' })
  await ui.unmount()
  await clock.advance(1)
  expect(toasts).toContain('Type /clear; the handoff prompt fills after.')
  await $.classic.SessionStart({ source: 'clear' } as never)
  expect(filled).toEqual(['/clear', 'Continue the cache pack. Read docs/handoffs/10-23-26-cache-pack.md first.'])
})

test('a wait no clear answers within ten minutes is dropped: a later /clear fills nothing', solo('handoff'), async ($, on) => {
  const clock = mock.clock(on, { now: OCT_23 })
  world(on, new Map(), [])
  on('model.fork', () => ({ value: { isAnswered: true, text: REPLY, usage: WARM } }))
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true }
  })
  on('classic.SessionStart', () => ({}))

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await turn($, 't1')
  await clock.advance(10 * MINUTE)
  await $.command.run({ command: 'handoff', args: '', ...CMD })
  await clock.advance(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'fresh' })
  await ui.unmount()
  await clock.advance(11 * MINUTE)
  await $.classic.SessionStart({ source: 'clear' } as never)
  expect(filled).toEqual(['/clear'])
})

test('a cold cache hands off from the condensed transcript with one completion, never a fork', solo('handoff'), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_23 })
  const messages: SessionMessage[] = [
    { role: 'user', text: 'Build the radar feature.', toolUses: [] },
    {
      role: 'assistant',
      text: 'Running the tests.',
      toolUses: [{ tool_use_id: 'tu1', tool: 'Bash', input: { command: 'claude plugin test tare' }, text: '12 pass' }],
    },
  ]
  world(on, files, [], messages)
  let forks = 0
  on('model.fork', () => {
    forks += 1

    return { value: { isAnswered: true, text: REPLY, usage: WARM } }
  })
  const asked: { model: string; prompt: string }[] = []
  on('model.complete', (_, e) => {
    asked.push({ model: e.model, prompt: e.prompt })

    return { value: { isAnswered: true, text: REPLY.replace('cache-pack', 'radar'), usage: { input_tokens: 2000, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await turn($, 't1')
  await clock.advance(61 * MINUTE)
  const answer = await $.command.run({ command: 'handoff', args: '', ...CMD })
  expect(answer.text).toContain('from the transcript')
  await clock.advance(1)

  expect(forks).toBe(0)
  expect(asked).toHaveLength(1)
  expect(asked[0]?.model).toBe('claude-opus-5-5')
  expect(asked[0]?.prompt).toContain('-> Bash command: claude plugin test tare\n<- 12 pass')
  expect(asked[0]?.prompt).toContain('The format (docs/handoffs/ holds no handoff yet):')
  expect(files.has(`${DIR}/10-23-26-radar.md`)).toBe(true)
})

test('a compaction leaves the summary and its span in a file; a resumed session registers recall, which finds a passage', solo('handoff'), async ($, on) => {
  const text = spanText({
    at: '2026-10-23T17:00:00.000Z',
    trigger: 'auto',
    summary: 'Summary: radar built.',
    messages: [
      { role: 'user', text: 'why did lean-gate fail closed', toolUses: [] },
      { role: 'assistant', text: 'lean-gate fails closed on MCP calls when its module does not load', toolUses: [] },
    ],
  })
  expect(text.startsWith('# Compaction 2026-10-23T17:00:00.000Z (auto)\n\n## summary\nSummary: radar built.')).toBe(true)

  const files = new Map<string, string>([[`${SPANS}/2026-10-23T17-00-00-000Z.md`, text]])
  mock.clock(on, { now: OCT_23 })
  world(on, files, [], [], true)
  const registered: string[] = []
  on('tool.register', (_, e) => {
    registered.push(`${e.name} ${e.isDeferred === true ? 'deferred' : 'in front'}`)

    return { value: { tool: `mcp__tare__${e.name}` } }
  })

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  // At session start the first request has no cache to lose: the tool goes in front.
  expect(registered).toEqual(['recall in front'])
  const results: string[] = []
  // The mod registers the tool at run time; the declared MCP tools the type-check reads do not name it.
  type CallInput = Parameters<typeof $.tool.call>[0]
  for (const query of ['fails closed', 'zebra']) {
    results.push(String((await $.tool.call({ tool: RECALL_TOOL, query, limit: 3 } as unknown as CallInput)).result))
  }
  expect(results[0]).toContain('lean-gate fails closed on MCP calls')
  expect(results[1]).toBe('No passage matches "zebra" in 1 saved compaction. Try other words.')
})

// A tool added in front mid-session changes the tool list, and the cached system and tools prefix is written again.
test('the first compaction of a session registers recall deferred, so the tool list in front stays as it was', solo('handoff'), async ($, on) => {
  const files = new Map<string, string>()
  mock.clock(on, { now: OCT_23 })
  world(on, files, [], [], true)
  const registered: string[] = []
  on('tool.register', (_, e) => {
    registered.push(`${e.name} ${e.isDeferred === true ? 'deferred' : 'in front'}`)

    return { value: { tool: `mcp__tare__${e.name}` } }
  })
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'Summary: radar built.', toolUses: [] }] }) as never)

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  expect(registered).toEqual([])
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'build radar', toolUses: [] }] } as never)
  expect(registered).toEqual(['recall deferred'])
  expect([...files.keys()].some(p => p.startsWith(`${SPANS}/`))).toBe(true)
})

test('a resume past the TTL on a big context says what the rebuild costs and offers /handoff', solo('handoff'), async ($, on) => {
  const toasts: string[] = []
  mock.clock(on, { now: OCT_23 })
  world(on, new Map(), toasts)
  on('classic.SessionStart', () => ({}))

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await $.classic.SessionStart({
    source: 'resume',
    prompt_cache_likely_expired: true,
    context_tokens: 300_000,
    estimated_cache_write_usd: 2.4,
    model: 'claude-opus-5-5',
  })
  expect(toasts).toEqual([
    'resumed cold at 300k: the first prompt writes it again, about $2.40. /handoff writes a handoff from the transcript instead, no rebuild, and starts fresh from it.',
  ])
})

test('a model with no list price is priced as Opus 5.5 and says est., in the pane and the cold toast', solo('handoff'), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_23 })
  world(on, files, toasts, [], false, 'claude-newmodel-9')
  on('model.fork', () => ({ value: { isAnswered: true, text: REPLY, usage: WARM } }))
  on('classic.SessionStart', () => ({}))

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await $.classic.SessionStart({ source: 'resume', prompt_cache_likely_expired: true, context_tokens: 300_000, model: 'claude-newmodel-9' })
  await $.classic.SessionStart({ source: 'resume', prompt_cache_likely_expired: true, context_tokens: 300_000, model: 'claude-opus-5-5' })
  expect(toasts[0]).toContain('about $2.40 est. (priced as Opus 5.5). /handoff')
  expect(toasts[1]).toContain('about $2.40. /handoff')

  await turn($, 't1')
  await clock.advance(10 * MINUTE)
  await $.command.run({ command: 'handoff', args: '', ...CMD })
  await clock.advance(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /written from the cache/ }))?.text).toBe(
    'written from the cache (read 289k, wrote 13k) · 5k out · about $0.26 est. (priced as Opus 5.5) · 0 s · claude-newmodel-9',
  )
  await ui.unmount()
})

test("the file's date is the engine's local day: with no time zone in the module, the offset is asked of the machine and kept", solo('handoff'), async ($, on) => {
  const files = new Map<string, string>()
  // 03:00 UTC on Oct 24 is still Oct 23 at UTC-5.
  const clock = mock.clock(on, { now: Date.UTC(2026, 9, 24, 3, 0) })
  world(on, files, [])
  const asked: string[] = []
  on('process.run', (_, e) => {
    asked.push(e.argv[0] ?? '')

    return { value: { exitCode: 0, stdout: '300', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const forks: string[] = []
  on('model.fork', (_, e) => {
    forks.push(e.prompt)

    return { value: { isAnswered: true, text: REPLY, usage: WARM } }
  })

  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await turn($, 't1')
  await clock.advance(MINUTE)
  await $.command.run({ command: 'handoff', args: '', ...CMD })
  await clock.advance(1)
  // Whatever zone the test runs in, the prompt's date is the local day the offset gives.
  expect(forks[0]).toContain(`<!-- file: ${dateOf(Date.UTC(2026, 9, 24, 3, 0), new Date().getTimezoneOffset() || 300)}-<slug> -->`)

  // The module's environment as the engine may run it: no zone of its own (0). The machine is asked, once.
  const store = new Map<string, unknown>()
  const ran: string[] = []
  const engine = {
    store: { get: async (key: string) => store.get(key), set: async (key: string, value: unknown) => void store.set(key, value) },
    process: {
      run: async (argv: string[]) => {
        ran.push(argv[0] ?? '')
        if (argv[0] === 'node') throw new Error('node not installed')

        return { exitCode: 0, stdout: '-300', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
      },
    },
  } as unknown as Parameters<typeof readTzOffset>[0]
  const now = Date.UTC(2026, 9, 24, 3, 0)
  // PowerShell answers in minutes east of UTC; the offset is minutes west, as Date gives it.
  expect(await readTzOffset(engine, now, 0)).toBe(300)
  expect(ran).toEqual(['node', 'powershell'])
  expect(store.get('tz')).toEqual({ offset: 300, at: now })
  expect(await readTzOffset(engine, now + 60 * MINUTE, 0)).toBe(300)
  expect(ran).toEqual(['node', 'powershell'])
  expect(await readTzOffset(engine, now, 360)).toBe(360)
  expect(dateOf(now, 300)).toBe('10-23-26')
})

describe('demo', () => {
  const setup = async ($: Engine, on: On) => {
    const files = new Map<string, string>()
    const toasts: string[] = []
    mock.clock(on, { now: OCT_23 })
    world(on, files, toasts)
    let forks = 0
    let completes = 0
    on('model.fork', () => {
      forks += 1

      return { value: { isAnswered: true, text: REPLY, usage: WARM } }
    })
    on('model.complete', () => {
      completes += 1

      return { value: { isAnswered: true, text: REPLY, usage: WARM } }
    })
    const ran: string[] = []
    on('command.run', { command: 'clear' }, () => {
      ran.push('clear')

      return { text: '' }
    })
    const filled: string[] = []
    on('prompt.fill', (_, e) => {
      filled.push(e.text)

      return { isFilled: true }
    })
    await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

    return { files, toasts, ran, filled, calls: () => forks + completes }
  }
  const demo = ($: Engine, id: string) => $.command.run({ command: 'handoff', args: id === '' ? 'demo' : `demo ${id}`, ...CMD })

  test('demo alone or an unknown id answers the ids', solo('handoff'), async ($, on) => {
    await setup($, on)
    expect((await demo($, '')).text).toBe('demo ids: pane, toast-saved, toast-cold, off')
    expect((await demo($, 'zebra')).text).toBe('demo ids: pane, toast-saved, toast-cold, off')
  })

  test('toast-saved and toast-cold fire the real toasts, labelled demo', solo('handoff'), async ($, on) => {
    const w = await setup($, on)
    expect((await demo($, 'toast-saved')).text).toBe('demo toast-saved: the saved toast is up.')
    expect((await demo($, 'toast-cold')).text).toBe('demo toast-cold: the cold-resume toast is up.')
    expect(w.toasts).toEqual([
      'saved docs/handoffs/10-23-26-demo.md: review it in the pane. (demo)',
      'resumed cold at 300k: the first prompt writes it again, about $2.40. /handoff writes a handoff from the transcript instead, no rebuild, and starts fresh from it. (demo)',
    ])
  })

  test('pane shows the sample; Write again only toasts; Start fresh fills the box, skips /clear, and clears the demo; nothing is written', solo('handoff'), async ($, on) => {
    const w = await setup($, on)
    expect((await demo($, 'pane')).text).toContain('demo pane')

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await ui.find({ type: 'Text', text: /\(demo\)/ }))?.text).toBe('docs/handoffs/10-23-26-demo.md (demo)')
    expect((await ui.find({ type: 'Text', text: /written from the cache/ }))?.text).toBe(
      'written from the cache (read 289k, wrote 13k) · 5k out · about $0.26 · 41 s · claude-opus-5-5',
    )
    expect(await ui.find({ key: 'close' })).toBeDefined()
    await ui.press({ key: 'again' })
    expect(w.toasts).toEqual(['demo: Write again would rewrite the same file from the cache.'])
    await ui.press({ key: 'fresh' })
    await ui.unmount()

    expect(w.filled).toEqual(['Continue the demo. Read docs/handoffs/10-23-26-demo.md first.'])
    expect(w.ran).toEqual([])
    expect(w.toasts.at(-1)).toBe('demo: Start fresh would run /clear (skipped) and put the resume prompt in the box (done).')
    expect(w.files.size).toBe(0)
    expect(w.calls()).toBe(0)

    // The demo is cleared: the pane is the real, empty one again.
    const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await after.find({ type: 'Text', text: /No handoff yet/ })).toBeDefined()
    await after.unmount()
  })

  test('Close and demo off clear the sample', solo('handoff'), async ($, on) => {
    const w = await setup($, on)
    await demo($, 'pane')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'close' })
    await ui.unmount()
    const closed = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await closed.find({ type: 'Text', text: /No handoff yet/ })).toBeDefined()
    await closed.unmount()

    expect((await demo($, 'off')).text).toBe('demo off: nothing to clear.')
    await demo($, 'pane')
    expect((await demo($, 'off')).text).toBe('demo off: the sample handoff is cleared.')
    const off = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await off.find({ type: 'Text', text: /No handoff yet/ })).toBeDefined()
    await off.unmount()
    expect(w.files.size).toBe(0)
  })
})
