#!/usr/bin/env node
// Lookup turns over Claude Code main-thread transcripts (~/.claude/projects): how much main-thread spend goes to
// turns that only looked things up, which a cheaper main model might have done. The number behind usage-meter's
// fit line (plan item 17): under 10% of main spend, nothing is built in the plugin.
//
// A turn runs from a prompt the person typed to the next one. Its kind:
//   lookup  every tool call only reads (Read, Grep, Glob, read-only shell commands, web fetch and search,
//           listing tools); no edit, no file written, no write-capable shell command, no agent dispatched
//   talk    no tool call at all
//   work    anything else
// Each kind gets its turns, calls and tokens, the cost on the model actually used, and what the same usage
// would cost on Sonnet and on Haiku (the `sonnet` and `haiku` aliases in prices.json), with shares of total main
// spend. Same tokens is an upper bound on a saving: a cheaper model may take more calls or get it wrong.
//
// Usage:
//   node scripts/analysis/lookup-turns.mjs [--root <projectsDir>] [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--detail]
//   --root    transcripts dir (default: <os.homedir()>/.claude/projects)
//   --since   keep only rows whose own timestamp is >= this date (UTC midnight, inclusive)
//   --until   keep only rows whose own timestamp is <  this date (UTC midnight, exclusive)
//   --detail  also list the most common shell command heads judged read-only and write-capable
// Main threads only (sidechains and subagents/ skipped). Reads local files only; nothing is sent anywhere.
// Prices: scripts/pricing/load.mjs.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

import { costOf, ctxOf } from '../pricing/load.mjs'

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt }
const ROOT = opt('--root', path.join(os.homedir(), '.claude', 'projects'))
const DETAIL = argv.includes('--detail')
const parseDay = (name, v) => {
  if (!v) return null
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN
  if (Number.isNaN(t)) { console.error(`${name} needs YYYY-MM-DD, got "${v}"`); process.exit(2) }
  return t
}
const SINCE = parseDay('--since', opt('--since', '')), UNTIL = parseDay('--until', opt('--until', ''))
const WINDOWED = SINCE !== null || UNTIL !== null
const inWindow = (ts) => !WINDOWED || (Number.isFinite(ts) && (SINCE === null || ts >= SINCE) && (UNTIL === null || ts < UNTIL))

// The models to reprice at: the aliases in the price table (names only; prices come through load.mjs).
const aliases = JSON.parse(fs.readFileSync(new URL('../pricing/prices.json', import.meta.url), 'utf8')).aliases || {}
const SONNET = aliases.sonnet || 'claude-sonnet', HAIKU = aliases.haiku || 'claude-haiku'

// ---- classification -------------------------------------------------------------------------------------------

// Tools that only read, or only keep the turn's own bookkeeping (a plan list, a question back to the person).
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'Skill', 'NotebookRead',
  'TodoRead', 'TodoWrite', 'TaskList', 'TaskGet', 'TaskOutput', 'AskUserQuestion', 'ListMcpResourcesTool', 'ReadMcpResourceTool',
  'BashOutput', 'ListPlugins', 'ListSkills', 'SearchSkills', 'SearchPlugins', 'ExitPlanMode'])
// An MCP tool is a read when its own name (after the server) says so.
const MCP_READ = /^(get|list|read|search|find|query|view|fetch|describe|show|status|lookup|inspect|tabs_context|read_|get_|list_|search_|find)|_(get|list|read|search|status|context|logs|messages|requests|text|page)$/i
const SHELL = new Set(['Bash', 'PowerShell'])

// Shell commands that only read, by first word; git and gh by subcommand.
const READ_CMDS = new Set(['ls', 'dir', 'cat', 'type', 'head', 'tail', 'grep', 'egrep', 'rg', 'wc', 'pwd', 'which', 'where', 'echo', 'printf',
  'stat', 'file', 'du', 'df', 'tree', 'sort', 'uniq', 'cut', 'tr', 'jq', 'less', 'more', 'diff', 'cmp', 'date', 'whoami', 'hostname', 'env',
  'printenv', 'realpath', 'dirname', 'basename', 'true', 'test', '[', 'column', 'nl', 'od', 'xxd', 'sha256sum', 'md5sum', 'cd', 'Set-Location',
  'Get-Content', 'gc', 'Get-ChildItem', 'gci', 'Get-Item', 'gi', 'Get-ItemProperty', 'Select-String', 'sls', 'Test-Path', 'Resolve-Path',
  'Get-Location', 'Get-Command', 'Get-Process', 'Get-Date', 'Get-FileHash', 'Get-Acl', 'Select-Object', 'select', 'Where-Object', 'where',
  'ForEach-Object', '%', 'Sort-Object', 'Measure-Object', 'Format-Table', 'ft', 'Format-List', 'fl', 'Out-String', 'ConvertFrom-Json',
  'ConvertTo-Json', 'Write-Output', 'Write-Host', 'Group-Object', 'Join-Path', 'Split-Path'])
const GIT_READ = /^(status|log|diff|show|rev-parse|ls-files|ls-tree|ls-remote|blame|grep|describe|shortlog|cat-file|merge-base|reflog|whatchanged|name-rev|for-each-ref|show-ref|count-objects|var|help|version|--version)$/
const GH_READ = /^(pr|issue|run|release|repo|workflow|search|status|label|cache|ruleset|gist|secret|variable)\s+(view|list|checks|diff|status|ls)\b|^(search|status)\b/

// The words of one simple command after env prefixes (`A=b cmd`, `$env:A='b';` is its own segment).
const words = (seg) => seg.trim().replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s+)+/, '').split(/\s+/).filter(Boolean)

function readOnlySegment(seg) {
  const w = words(seg)
  if (!w.length) return true
  if (/^\$env:\w+\s*=/.test(seg.trim()) || /^\$\w+\s*=/.test(seg.trim())) return false
  const [cmd, ...rest] = w
  const args = rest.join(' ')
  if (cmd === 'git') {
    const sub = rest.filter((a, i) => !(a.startsWith('-') || rest[i - 1] === '-C' || rest[i - 1] === '-c'))[0] || ''
    if (GIT_READ.test(sub)) return true
    if (sub === 'branch') return !/\s-(d|D|m|M|c|C|f)\b|--(delete|move|copy|force|set-upstream)/.test(` ${args}`) && !rest.slice(rest.indexOf('branch') + 1).some((a) => !a.startsWith('-'))
    if (sub === 'remote' || sub === 'stash') return /^(-v|list|show|get-url)?$/.test(rest[rest.indexOf(sub) + 1] || '')
    if (sub === 'config') return /--get|--list|\s-l\b/.test(` ${args}`)
    return false
  }
  if (cmd === 'gh') {
    if (rest[0] === 'api') return !/(-X|--method)\s*(POST|PUT|PATCH|DELETE)|\s-(f|F)\s|--(field|raw-field|input)\b/i.test(` ${args} `)
    return GH_READ.test(args)
  }
  if (cmd === 'find') return !/-(delete|exec|execdir|ok|fprint)\b/.test(args)
  if (cmd === 'sed') return !/(^|\s)-i|--in-place/.test(args)
  if (cmd === 'awk') return !/system\(|>\s*"/.test(args)
  if (cmd === 'node' || cmd === 'python' || cmd === 'python3') return /^(--version|-v|-V)$/.test(args)
  return READ_CMDS.has(cmd)
}

/** True when a shell command only reads: every simple command in it reads, and nothing is redirected into a file. */
function readOnlyShell(command) {
  const c = String(command || '')
    .replace(/'[^']*'|"(\\.|[^"\\])*"/g, (q) => q.replace(/[|;&><]/g, ' ')) // separators inside quotes are not separators
  // A redirect into a file writes; into /dev/null, $null, NUL or another stream does not.
  const stripped = c.replace(/\d?>>?\s*(&\d|\/dev\/null|\$null|NUL\b)|\d?>&\d/g, ' ').replace(/<<-?\s*'?\w+'?/g, ' ')
  if (/>/.test(stripped)) return false
  if (/\b(Out-File|Set-Content|Add-Content|tee|Tee-Object)\b/i.test(stripped)) return false
  if (/\$\(|`/.test(stripped)) return false // command substitution: its insides are not checked
  return stripped.split(/&&|\|\||[;|&\n]/).every(readOnlySegment)
}

/** The kind of one tool call: 'read' or 'write'. Unknown tools count as write (a lookup share errs low). */
function toolKind(use) {
  const name = use?.name || ''
  if (READ_TOOLS.has(name)) return 'read'
  if (SHELL.has(name)) return readOnlyShell(use.input?.command) ? 'read' : 'write'
  if (name.startsWith('mcp__')) return MCP_READ.test(name.split('__').slice(2).join('__')) ? 'read' : 'write'
  return 'write'
}

// A prompt the person typed: a user row with text, not a tool result, a compaction summary, a meta row or an interrupt.
function isPrompt(o) {
  if (o.type !== 'user' || o.isMeta || o.isCompactSummary || o.toolUseResult !== undefined) return false
  const c = o.message?.content
  const typed = (t) => !/^\[Request interrupted/.test(t) && (!t.startsWith('<') || t.startsWith('<command-name>') || t.startsWith('<command-message>'))
  if (typeof c === 'string') return typed(c)
  return Array.isArray(c) && !c.some((b) => b?.type === 'tool_result') && c.some((b) => b?.type === 'text' && typed(b.text || ''))
}

// ---- reading --------------------------------------------------------------------------------------------------

const empty = () => ({ turns: 0, calls: 0, tokens: 0, used: 0, sonnet: 0, haiku: 0 })
const kinds = { lookup: empty(), talk: empty(), work: empty() }
const heads = { read: {}, write: {} }
let threads = 0

function closeTurn(turn) {
  if (!turn || !turn.calls.length) return
  const kind = turn.tools === 0 ? 'talk' : turn.writes === 0 ? 'lookup' : 'work'
  const k = kinds[kind]
  k.turns++
  for (const c of turn.calls) {
    k.calls++
    k.tokens += ctxOf(c.usage) + (c.usage.output_tokens || 0)
    k.used += costOf(c.model, c.usage)
    k.sonnet += costOf(SONNET, c.usage)
    k.haiku += costOf(HAIKU, c.usage)
  }
}

async function scan(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  const byId = new Map() // message id -> call, so streamed chunks of one response count once
  const toolIds = new Set()
  let turn = null, any = false
  for await (const line of rl) {
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.isSidechain || !inWindow(Date.parse(o.timestamp || ''))) continue
    if (isPrompt(o)) { closeTurn(turn); turn = { calls: [], tools: 0, writes: 0 }; continue }
    if (o.type !== 'assistant' || !o.message) continue
    turn ||= { calls: [], tools: 0, writes: 0 } // calls before the first typed prompt in the window
    const id = o.message.id || o.requestId || o.uuid
    let call = byId.get(id)
    if (!call && o.message.usage) {
      call = { model: o.message.model || '', usage: o.message.usage }
      byId.set(id, call)
      turn.calls.push(call)
      any = true
    }
    for (const b of o.message.content || []) {
      if (b?.type !== 'tool_use' || toolIds.has(b.id)) continue
      toolIds.add(b.id)
      const kind = toolKind(b)
      turn.tools++
      if (kind === 'write') turn.writes++
      if (DETAIL && SHELL.has(b.name)) {
        const head = words(String(b.input?.command || '').replace(/^\s*(cd\s+\S+\s*(&&|;)\s*)+/, '')).slice(0, 2).join(' ').slice(0, 40)
        heads[kind][head] = (heads[kind][head] || 0) + 1
      }
    }
  }
  closeTurn(turn)
  if (any) threads++
}

const files = []
const walk = (dir) => {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) { if (d.name !== 'subagents') walk(p) } else if (d.name.endsWith('.jsonl')) {
      if (SINCE === null || fs.statSync(p).mtimeMs >= SINCE) files.push(p) // mtime: cheap pre-filter only
    }
  }
}
walk(ROOT)
for (const f of files) await scan(f)

// ---- report ---------------------------------------------------------------------------------------------------

const total = Object.values(kinds).reduce((t, k) => { for (const key of Object.keys(t)) t[key] += k[key]; return t }, empty())
const $ = (n) => `$${n.toFixed(2)}`
const pct = (a) => `${((100 * a) / Math.max(total.used, 1e-9)).toFixed(1)}%`
const M = (n) => `${(n / 1e6).toFixed(1)}M`
const win = `${SINCE === null ? '' : `, since ${opt('--since')}`}${UNTIL === null ? '' : `, until ${opt('--until')}`}`
console.log(`${threads} main threads, ${total.turns} turns, ${total.calls} calls, ${$(total.used)} on the model used (root ${ROOT}${win})\n`)
console.log('kind     turns   calls    tokens    used $       share   sonnet $     share   haiku $      share')
for (const [name, k] of [...Object.entries(kinds), ['total', total]]) {
  console.log([name.padEnd(8), String(k.turns).padEnd(7), String(k.calls).padEnd(8), M(k.tokens).padEnd(9),
    $(k.used).padEnd(12), pct(k.used).padEnd(7), $(k.sonnet).padEnd(12), pct(k.sonnet).padEnd(7), $(k.haiku).padEnd(12), pct(k.haiku)].join(' '))
}
const share = (100 * kinds.lookup.used) / Math.max(total.used, 1e-9)
console.log(`\nlookup share of main spend: ${share.toFixed(1)}%; talk ${pct(kinds.talk.used)}. Gate (10%): ${share >= 10 ? 'met' : 'not met'}.`)
console.log(`lookup turns on Sonnet would cost ${$(kinds.lookup.sonnet)} (save at most ${$(kinds.lookup.used - kinds.lookup.sonnet)}), on Haiku ${$(kinds.lookup.haiku)} (save at most ${$(kinds.lookup.used - kinds.lookup.haiku)}).`)
console.log('Caveat: same tokens, but a cheaper model may take more calls or get it wrong, so this is an upper bound on a saving, not a saving.')
console.log('Shares of the Sonnet and Haiku columns are of main spend on the model used. Prices: scripts/pricing/prices.json.')

if (DETAIL) for (const kind of ['read', 'write']) {
  console.log(`\nshell heads judged ${kind}:`)
  for (const [h, n] of Object.entries(heads[kind]).sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${String(n).padEnd(6)} ${h}`)
}
