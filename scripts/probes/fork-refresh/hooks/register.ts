// Fork-refresh check: does a $.model.fork ping keep the cache warm as a real call does?
// After the session's first main-thread turn: at FORK_AT a $.model.fork ping (arm "fork" only), at CALL_AT a real
// prompt. The log (log.json beside this folder's plugin.json) holds the fork's usage; the real call's usage is in
// the session transcript. mode.txt in the plugin root: "fork" or "control" (no ping). Minutes override: minutes.txt
// "<forkAt> <callAt>".
import type { Register } from 'claude-code'

export const register: Register = (on) => {
  let armed = false
  const rows: unknown[] = []

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId !== undefined) return r
    if (armed) {
      rows.push({ at: new Date(await $.clock.now()).toISOString(), event: 'turn', usage: e.usage })
      await $.fs.write(`${$.plugin.root}/log.json`, JSON.stringify(rows, null, 2))
      return r
    }
    armed = true
    const root = $.plugin.root
    const read = async (name: string, fallback: string) => {
      try { return String(await $.fs.read(`${root}/${name}`)).trim() } catch { return fallback }
    }
    const mode = await read('mode.txt', 'fork')
    const [forkAt = 50, callAt = 70] = (await read('minutes.txt', '50 70')).split(/\s+/).map(Number)
    const log = async (row: Record<string, unknown>) => {
      rows.push({ at: new Date(await $.clock.now()).toISOString(), ...row })
      await $.fs.write(`${root}/log.json`, JSON.stringify(rows, null, 2))
    }
    await log({ event: 'armed', mode, forkAt, callAt, sessionId: await $.session.id(), usage: e.usage })
    if (mode === 'fork') {
      $.clock.after(forkAt * 60_000, () => {
        void (async () => {
          const f = await $.model.fork({ prompt: 'Reply with the single word: ok' })
          await log({ event: 'fork', result: f })
        })()
      })
    }
    $.clock.after(callAt * 60_000, () => {
      void (async () => {
        await log({ event: 'submit' })
        await $.prompt.submit({ text: 'Reply with the single word: done' })
      })()
    })
    return r
  })

}
