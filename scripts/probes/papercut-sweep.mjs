// Replays papercut's rules over our own transcripts: how many Bash/PowerShell commands each rule would have refused,
// and how many of those really failed. False alarms (refused, but the command ran fine) are listed.
// Usage: node scripts/probes/papercut-sweep.mjs [--root <projectsDir>] [--show N]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { gitNeedingRepo, hasBypass, powershell7Syntax, scanBash } from '../../tare/hooks/features/papercut/shell.ts'

const args = process.argv.slice(2)
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const ROOT = opt('--root', path.join(os.homedir(), '.claude', 'projects'))
const SHOW = Number(opt('--show', '8'))

const files = []
const walk = dir => {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) walk(p)
    else if (ent.name.endsWith('.jsonl')) files.push(p)
  }
}
walk(ROOT)

const text = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => b?.text ?? '').join('\n') : '')
const stats = {}
const bump = (rule, key) => {
  stats[rule] ??= { refused: 0, failed: 0, ran: 0, total: 0, falseAlarms: [] }
  stats[rule][key]++
}
let commands = 0

for (const file of files) {
  const uses = new Map()
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  for (const line of lines) {
    if (!line.trim()) continue
    let row
    try { row = JSON.parse(line) } catch { continue }
    const content = row?.message?.content
    if (!Array.isArray(content)) continue
    for (const b of content) {
      if (b?.type === 'tool_use' && (b.name === 'Bash' || b.name === 'PowerShell') && typeof b.input?.command === 'string') {
        uses.set(b.id, { tool: b.name, command: b.input.command })
      } else if (b?.type === 'tool_result' && uses.has(b.tool_use_id)) {
        const { tool, command } = uses.get(b.tool_use_id)
        uses.delete(b.tool_use_id)
        commands++
        const out = text(b.content)
        const failed = b.is_error === true
        const verdicts = []
        if (!hasBypass(command)) {
          if (tool === 'Bash') {
            const scan = scanBash(command)
            if (command.length > 7500) verdicts.push(['length over 7,500 (any failure counts)', failed])
            if (scan.kind === 'open') verdicts.push(['quotes (any failure counts)', failed])
            if (/unexpected EOF while looking for matching/.test(out)) {
              bump('quote errors in history', 'total')
              if (scan.kind === 'open') bump('quote errors in history', 'failed')
              else stats['quote errors in history'].falseAlarms.push(`${scan.kind}: ${command.slice(0, 160).replace(/\n/g, '\\n')}`)
            }
            if (gitNeedingRepo(scan.code) !== undefined) verdicts.push(['git (needs a repo; the cwd is unknown here)', /not a git repository/i.test(out)])
          } else {
            const slip = powershell7Syntax(command)
            if (slip) verdicts.push([`powershell ${slip.op}`, failed])
          }
        }
        for (const [rule, realFailure] of verdicts) {
          bump(rule, 'total')
          bump(rule, 'refused')
          if (realFailure) bump(rule, 'failed')
          else { bump(rule, 'ran'); stats[rule].falseAlarms.push(command.slice(0, 200).replace(/\n/g, '\\n')) }
        }
      }
    }
  }
}

console.log(`${files.length} transcripts, ${commands} shell commands with results`)
for (const [rule, s] of Object.entries(stats)) {
  const missed = rule === 'quote errors in history'
  console.log(
    missed
      ? `\n${rule}: ${s.total} commands failed with "unexpected EOF"; the scan caught ${s.failed}`
      : `\n${rule}: would refuse ${s.refused}; of those the command really failed ${s.failed}, ran fine ${s.ran}`,
  )
  for (const c of s.falseAlarms.slice(0, SHOW)) console.log(`   ${missed ? 'missed' : 'ran fine'}: ${c}`)
}
