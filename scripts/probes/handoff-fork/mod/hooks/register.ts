// Check 3 (docs/ideas-10-23-26.md section 6): after the first main-thread turn of a resumed session, one
// $.model.fork writes the session's handoff. log.json (beside .claude-plugin/) holds the fork's usage;
// fork-handoff.md its text. prompt.txt in the plugin root overrides the prompt.
import type { Register } from 'claude-code'

const PROMPT = `Write this session's handoff now, as the Markdown file a fresh session will start from. Call no tools: reply with the file's content alone, no preamble.

Use this repo's handoff format, the one in docs/handoffs/ you have read this session:
- "# Handoff <MM-DD-YY>: <what this session was>"
- "## State": branch, commits (or that nothing is committed), versions, what is installed, which checks pass with their counts.
- What was built or changed, as a table where the earlier handoffs use one.
- What was checked live or by eye, and what was not checked.
- "## Learned": facts a later session would otherwise rediscover (API behaviour, gotchas, measured numbers).
- "## Open": numbered, what is left and why.
- The next session's resume prompt in a fenced block, under the heading the earlier handoffs use, self-contained the way theirs are.

Only facts from this conversation: exact file paths, commit hashes, test counts and numbers as they appeared. Where something was not verified, say so. Keep it as short as the earlier handoffs.`

export const register: Register = (on) => {
  let done = false
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId !== undefined || done) return r
    done = true
    const root = $.plugin.root
    let prompt = PROMPT
    try { prompt = String(await $.fs.read(`${root}/prompt.txt`)) } catch { /* default */ }
    const t0 = await $.clock.now()
    const f = await $.model.fork({ prompt })
    const ms = (await $.clock.now()) - t0
    await $.fs.write(`${root}/log.json`, JSON.stringify({ sessionId: await $.session.id(), turn: e.usage, ms, fork: { ...f, text: undefined } }, null, 2))
    if (f.isAnswered) await $.fs.write(`${root}/fork-handoff.md`, f.text)
    return r
  })
}
