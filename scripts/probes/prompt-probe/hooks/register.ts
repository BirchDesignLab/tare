import type { EngineInterface, Register } from 'claude-code'

// Records what one session's prompt is made of, with sizes, so lean-gate knows what each part costs.
// Run it through ../run-prompt-probe.ps1; it changes nothing it sees.

type Engine = EngineInterface

type Row = { kind: string; id: string; chars: number; note?: string; head?: string; full?: string }

// The listings lean-gate rewrites: kept whole so their format can be read.
const LISTINGS = ['skill_listing', 'deferred_tools_delta', 'mcp_instructions_delta', 'agent_listing_delta']

let rows: Row[] = []
let calls: unknown[] = []
let out = ''

const note = (row: Row): void => {
  rows.push(row)
}

const origin = (o: { plugin: string; tier: string }): string => `${o.plugin}/${o.tier}`

const save = async ($: Engine): Promise<void> => {
  if (out === '') {
    const own = await $.env.get('PROMPT_PROBE_OUT')
    const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
    out = own !== undefined && own !== '' ? own : `${home}/.claude/prompt-probe/${await $.session.id()}.json`
  }
  await $.fs.write(out, JSON.stringify({ v: 1, savedAt: await $.clock.now(), rows, calls }, null, 1))
}

const saveQuietly = async ($: Engine): Promise<void> => {
  try {
    await save($)
  } catch (err) {
    $.ui.log(`prompt-probe: ${String(err)}`, { to: 'debug' })
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    for (const t of await $.tool.list()) {
      note({ kind: 'tool-list', id: t.name, chars: t.description.length, ...(t.mcp ? { note: 'mcp' } : {}) })
    }
    for (const c of await $.command.list()) {
      note({ kind: 'command', id: c.name, chars: c.description.length, note: c.source + (c.plugin === undefined ? '' : ` ${c.plugin}`) })
    }

    return started
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    note({
      kind: 'compose',
      id: e.model,
      chars: 0,
      note: `traits ${e.traits.join(',')}; tools ${e.tools.length}; surfaces ${e.surfaces.join(',')}`,
    })
    for (const s of composed.sections) {
      note({ kind: 'section', id: s.id, chars: s.text.length, note: s.scope, head: s.text.slice(0, 120) })
    }

    return composed
  })

  on('prompt.context', async ($, e, next) => {
    const answered = await next(e)
    for (const b of answered.blocks) note({ kind: 'context', id: b.name, chars: b.text.length, head: b.text.slice(0, 120) })

    return answered
  })

  on('prompt.attachment', async ($, e, next) => {
    const answered = await next(e)
    note({
      kind: 'attachment',
      id: e.type,
      chars: answered.text?.length ?? 0,
      note: e.origin.kind + (e.agentId === undefined ? '' : ` agent ${e.agentId}`),
      head: e.text.slice(0, 160),
      ...(LISTINGS.includes(e.type) ? { full: e.text } : {}),
    })

    return answered
  })

  on('tool.describe', async ($, e, next) => {
    const d = await next(e)
    note({
      kind: 'tool',
      id: e.tool,
      chars: d.description.length,
      note: `${origin(e.provider)}${(d.isDeferred ?? e.isDeferred === true) ? ' deferred' : ''}`,
    })

    return d
  })

  on('agent.offer', async ($, e, next) => {
    const r = await next(e)
    note({
      kind: 'agent',
      id: e.agent,
      chars: e.description.length,
      note: `${e.source} ${origin(e.provider)}${r.isOffered ? '' : ' not offered'}`,
    })

    return r
  }).catch(($, e, next) => next(e)) // an observer: the offer stands whatever fails here

  on('plugin.register', async ($, e, next) => {
    const r = await next(e)
    note({ kind: 'plugin', id: e.provenance, chars: 0, note: `${e.tier}: ${e.uses.events.join(' ')}` })

    return r
  }).catch(($, e, next) => next(e)) // never refuses a module

  on('turn.step', async function* ($, e, next) {
    const response = yield* next(e)
    calls.push({ agentId: e.agentId ?? null, model: e.model, usage: response.usage })

    return response
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    await saveQuietly($)

    return done
  })

  on('session.end', async ($, e, next) => {
    await saveQuietly($)

    return next(e)
  })
}
