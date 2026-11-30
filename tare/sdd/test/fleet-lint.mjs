// fleet-lint.mjs: the fleet rules for any Workflow script, sdd-kit's or not. Node only, no dependencies.
//
// Usage (PowerShell or Git Bash):
//   node <kit>/test/fleet-lint.mjs <script.js> [<script.js> ...] [--args <json | @file>] [--no-remote <regex>]
//
// Static checks (the file): LF only and no other character Workflow({ scriptPath }) refuses; starts
// with an `export const meta` literal; no default effort of xhigh or max (a literal effort: 'xhigh'
// or 'max' outside comments).
// Dynamic checks (a run): the script runs once with the given args (default {}) against stubbed
// agent(), parallel(), phase(), log() and workflow(). Every agent() call it makes must give a model
// (haiku, sonnet or opus), an effort unless the model is Haiku and none on Haiku, never xhigh or max
// (no role overrides are passed, so these are the defaults), and a prompt that carries the no-remote
// rule (default: a "never" or "do not" line that names git push). Each agent returns the minimal value
// its schema allows (empty strings and lists, first enum values), so the run reaches as far as empty
// answers take it; nested workflow() calls are recorded, not run. A script that throws is a note,
// not a failure: pass --args to reach its agents. sdd-kit's harness applies lintCall to every agent
// call of every scenario, which covers every path of the kit's own workflows.
// Exit codes: 0 clean, 1 a rule broken, 2 usage or an unreadable file.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const DEFAULT_NO_REMOTE = /\b(never|do not|don't)\b[^\n]*\bgit push\b/i
const MODELS = ['haiku', 'sonnet', 'opus']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const HOT = ['xhigh', 'max']
// Characters Workflow({ scriptPath }) refuses: CR and other C0 controls except tab and LF, DEL, bidi overrides.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/

// Problems with one agent() call; [] when it keeps the fleet rules. o: { noRemote, allowHot }.
export function lintCall(prompt, opts, o = {}) {
  const out = []
  const label = (opts && opts.label) || '(no label)'
  const model = opts && opts.model
  const effort = opts && opts.effort
  if (!MODELS.includes(model)) out.push(`agent ${label}: model ${JSON.stringify(model)} is not one of ${MODELS.join(', ')}`)
  else if (model === 'haiku') {
    if (effort !== undefined) out.push(`agent ${label}: effort ${JSON.stringify(effort)} on Haiku (the API rejects it)`)
  } else if (!EFFORTS.includes(effort)) out.push(`agent ${label}: ${model} without a valid effort (${JSON.stringify(effort)})`)
  else if (HOT.includes(effort) && !o.allowHot) out.push(`agent ${label}: effort ${effort} by default (no default may be xhigh or max)`)
  if (typeof prompt !== 'string' || !(o.noRemote || DEFAULT_NO_REMOTE).test(prompt)) out.push(`agent ${label}: the prompt lacks the no-remote rule`)
  return out
}

// Problems with a script's text.
export function lintText(src) {
  const out = []
  if (src.includes('\r')) out.push('holds a CR (Workflow({ scriptPath }) refuses CRLF; pin LF)')
  const bad = HIDDEN.exec(src.replace(/\r/g, ''))
  if (bad) out.push(`holds a hidden control character U+${bad[0].charCodeAt(0).toString(16).padStart(4, '0')}`)
  if (metaAt(src) < 0) out.push('its first statement is not an `export const meta` literal')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const m of code.matchAll(/\beffort\s*:\s*['"`](xhigh|max)['"`]/g)) out.push(`default effort ${m[1]} in the source: ${m[0]}`)
  return out
}

// The minimal value a schema allows.
export function mock(s) {
  if (!s || typeof s !== 'object') return null
  if (s.enum) return s.enum[0]
  if (s.type === 'object') return Object.fromEntries(Object.entries(s.properties || {}).map(([k, v]) => [k, mock(v)]))
  if (s.type === 'array') return []
  if (s.type === 'string') return ''
  if (s.type === 'boolean') return false
  if (s.type === 'integer' || s.type === 'number') return 0
  return null
}

// Where the `export const meta` literal starts when it is the first statement (only comments and
// blank space before it), else -1.
export function metaAt(src) {
  const m = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/.exec(src)
  return src.startsWith('export const meta', m[0].length) ? m[0].length : -1
}

// Wraps a workflow body in an async function so it can be imported; the meta literal stays as is.
export function wrapScript(src) {
  const text = src.replace(/\r\n?/g, '\n')
  const at = metaAt(text)
  const close = at < 0 ? -1 : text.indexOf('\n}\n', at)
  if (close < 0) throw new Error('the script must open with an export const meta literal closed by a brace on its own line')
  const end = close + 3
  return `${text.slice(0, end)}export default async function __wf__(agent, parallel, phase, log, args, workflow) {\n${text.slice(end)}\n}\n`
}

// Runs a script once against stubs. Returns { calls, problems, threw, nested, logs }.
export async function lintRun(src, args = {}, o = {}) {
  const mod = await import(`data:text/javascript;base64,${Buffer.from(wrapScript(src)).toString('base64')}`)
  const calls = [], problems = [], nested = [], logs = []
  const agent = async (prompt, opts) => {
    calls.push(opts && opts.label)
    problems.push(...lintCall(prompt, opts, o))
    if (calls.length > 200) throw new Error('fleet-lint: more than 200 agent calls; stopping the run')
    return mock(opts && opts.schema)
  }
  const parallel = async (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)))
  const workflow = async (ref, a) => {
    nested.push(ref && (ref.scriptPath || ref.name))
    return null
  }
  let threw = null
  try {
    await mod.default(agent, parallel, () => {}, (m) => logs.push(m), args, workflow)
  } catch (e) {
    threw = String((e && e.message) || e)
  }
  return { calls, problems, threw, nested, logs }
}

function parse(argv) {
  const o = { files: [], args: {} }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--args') {
      const v = argv[++i]
      if (v === undefined) throw new Error('--args needs a value')
      o.args = JSON.parse(v.startsWith('@') ? fs.readFileSync(path.resolve(v.slice(1)), 'utf8') : v)
    } else if (a === '--no-remote') {
      const v = argv[++i]
      if (v === undefined) throw new Error('--no-remote needs a value')
      o.noRemote = new RegExp(v, 'i')
    } else if (a.startsWith('--')) throw new Error(`unknown option ${a}`)
    else o.files.push(a)
  }
  if (!o.files.length) throw new Error('usage: node fleet-lint.mjs <script.js> [...] [--args <json | @file>] [--no-remote <regex>]')
  return o
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let o
  try {
    o = parse(process.argv.slice(2))
  } catch (e) {
    console.error(`fleet-lint: ${e.message}`)
    process.exit(2)
  }
  let broken = 0
  for (const f of o.files) {
    let src
    try {
      src = fs.readFileSync(f, 'utf8')
    } catch (e) {
      console.error(`fleet-lint: cannot read ${f}: ${e.message}`)
      process.exit(2)
    }
    const problems = lintText(src)
    let r = null
    if (metaAt(src) >= 0) {
      try {
        r = await lintRun(src, o.args, o)
        problems.push(...r.problems)
      } catch (e) {
        problems.push(`does not load: ${e.message}`)
      }
    }
    broken += problems.length
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${f}${r ? `: ${r.calls.length} agent call(s) checked${r.nested.length ? `, ${r.nested.length} nested workflow call(s)` : ''}` : ''}`)
    for (const p of problems) console.log(`     ${p}`)
    if (r && r.threw) console.log(`     note: the run threw after ${r.calls.length} agent call(s): ${r.threw.slice(0, 200)}${r.calls.length ? '' : ' (pass --args to reach its agents)'}`)
  }
  process.exit(broken ? 1 : 0)
}
