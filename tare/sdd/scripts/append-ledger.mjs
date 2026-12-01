// append-ledger.mjs: append the ledgerLines of an sdd-task or sdd-wave Workflow result to a ledger.
// The workflows compute the ledger lines and return them; the controller appends them (no agent
// writes the ledger). Node only, no dependencies.
//
// Usage (PowerShell or Git Bash):
//   node <kit>/scripts/append-ledger.mjs <workflow-output-file> <ledgerPath> [--create]
//
// <workflow-output-file> holds the result: a bare result object, or any text that contains the
// result JSON (a task output file, a fenced block, a JSON-escaped string). When several results are
// present the last one wins; inside one result the outermost ledgerLines wins (an sdd-wave result
// holds the whole wave's lines at the top). The ledger must exist unless --create is given. Lines
// are appended with the ledger's own line ending and a trailing newline. A line already in the
// ledger is skipped, so re-running with the same result, or appending a resumed run's result after
// its stop, writes only new lines. The workflows end each line with its run, "[<run label>@<base>]",
// so an equal line from another plan or a fresh run is a different line and is appended. Stop lines
// ("...: stopped at ...") are events, not facts: the same stop twice is ledgered twice. Input
// written as UTF-16 (PowerShell 5.1 Out-File or >) is decoded by its BOM; a UTF-16 ledger is refused.
// The read and the append run under <ledger>.lock, so two appenders at once lose no line.
// Exit codes: 0 appended or already appended, 2 usage or an unreadable file, 3 no ledgerLines.
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const isLines = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')

// Parses the JSON value that starts at text[start] ("[" or "{"), respecting strings and escapes.
// Returns the parsed value, or undefined when it does not parse.
function parseBalancedAt(text, start) {
  const open = text[start]
  const close = open === '[' ? ']' : '}'
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (ch === '\\') i++
      else if (ch === '"') inString = false
    } else if (ch === '"') inString = true
    else if (ch === open) depth++
    else if (ch === close && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1))
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

function collect(text, found, depth) {
  if (depth > 4 || !text.includes('ledgerLines')) return
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = undefined
  }
  if (parsed !== undefined) {
    walk(parsed, found, depth)
    return
  }
  // Not JSON as a whole: scan for "ledgerLines": [ ... ] and for JSON string literals that hold an
  // escaped result.
  const re = /"ledgerLines"\s*:\s*\[|"(?:[^"\\]|\\.)*ledgerLines(?:[^"\\]|\\.)*"/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].startsWith('"ledgerLines"')) {
      const v = parseBalancedAt(text, m.index + m[0].length - 1)
      if (isLines(v)) found.push(v)
    } else {
      let inner
      try {
        inner = JSON.parse(m[0])
      } catch {
        continue
      }
      collect(inner, found, depth + 1)
    }
  }
}

function walk(v, found, depth) {
  if (typeof v === 'string') collect(v, found, depth + 1)
  else if (Array.isArray(v)) for (const x of v) walk(x, found, depth)
  else if (v && typeof v === 'object') {
    // Children first, the object's own lines last: the outermost ledgerLines wins.
    for (const [k, x] of Object.entries(v)) if (k !== 'ledgerLines') walk(x, found, depth)
    if (isLines(v.ledgerLines)) found.push(v.ledgerLines)
  }
}

// Returns the ledgerLines of the last result found in text, or null.
export function findLedgerLines(text) {
  const found = []
  collect(String(text), found, 0)
  return found.length ? found[found.length - 1] : null
}

// Returns the lines not already in the ledger, each once. Stop lines are deduped only within one block.
const STOP_LINE = /: stopped at /
export function freshLines(existing, lines) {
  const seen = new Set(existing.split(/\r?\n/).filter((l) => !STOP_LINE.test(l)))
  const out = []
  for (const l of lines) {
    if (seen.has(l)) continue
    seen.add(l)
    out.push(l)
  }
  return out
}

// Returns the text to append to a ledger whose content is existing, or null when every line is there.
export function appendText(existing, lines) {
  const fresh = freshLines(existing, lines)
  if (!fresh.length) return null
  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const lead = existing.length && !existing.endsWith('\n') ? eol : ''
  return `${lead}${fresh.join(eol)}${eol}`
}

// Decodes a file's bytes: UTF-16LE or UTF-16BE with a BOM, otherwise UTF-8 with any BOM stripped.
export function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le')
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1))).swap16().toString('utf16le')
  const text = buf.toString('utf8')
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

export function main(argv) {
  const create = argv.includes('--create')
  const rest = argv.filter((a) => a !== '--create')
  if (rest.length !== 2 || rest.some((a) => a.startsWith('--'))) {
    console.error('usage: node append-ledger.mjs <workflow-output-file> <ledgerPath> [--create]')
    return 2
  }
  const [input, ledger] = rest
  let text
  try {
    text = decodeText(fs.readFileSync(input))
  } catch (e) {
    console.error(`append-ledger: cannot read ${input}: ${e.message}`)
    return 2
  }
  const lines = findLedgerLines(text)
  if (!lines || !lines.length) {
    console.error(`append-ledger: no ledgerLines found in ${input}`)
    return 3
  }
  let lock
  try {
    lock = acquireLock(ledger)
  } catch (e) {
    console.error(`append-ledger: ${e.message}`)
    return 2
  }
  try {
    return appendLocked(ledger, lines, create)
  } finally {
    releaseLock(lock)
  }
}

// The read and the append happen under the lock, so a second appender reads what the first wrote.
function appendLocked(ledger, lines, create) {
  let raw
  if (create && !fs.existsSync(ledger)) raw = Buffer.alloc(0)
  else {
    try {
      raw = fs.readFileSync(ledger)
    } catch (e) {
      console.error(`append-ledger: cannot read the ledger ${ledger}: ${e.message} (pass --create to start one)`)
      return 2
    }
  }
  if (raw.length >= 2 && ((raw[0] === 0xff && raw[1] === 0xfe) || (raw[0] === 0xfe && raw[1] === 0xff))) {
    console.error(`append-ledger: the ledger ${ledger} is UTF-16; convert it to UTF-8 first (appending UTF-8 would corrupt it)`)
    return 2
  }
  const existing = decodeText(raw)
  const fresh = freshLines(existing, lines)
  const add = appendText(existing, lines)
  if (add === null) {
    console.log(`append-ledger: already appended (all ${lines.length} line(s) are in ${ledger}); nothing written`)
    return 0
  }
  fs.appendFileSync(ledger, add, 'utf8')
  const skipped = lines.length - fresh.length
  console.log(`append-ledger: appended ${fresh.length} line(s) to ${ledger}${skipped ? ` (${skipped} already present, skipped)` : ''}`)
  return 0
}

// One appender at a time: <ledger>.lock, created exclusively (no dependency). A held lock is waited
// for up to LOCK_WAIT_MS; one older than LOCK_STALE_MS is a crashed appender's and is removed.
const LOCK_WAIT_MS = 15000
const LOCK_STALE_MS = 60000
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
export function acquireLock(ledger) {
  const file = `${ledger}.lock`
  const until = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      const fd = fs.openSync(file, 'wx')
      fs.writeSync(fd, `${process.pid}\n`)
      return { file, fd }
    } catch (e) {
      if (e.code !== 'EEXIST') throw new Error(`cannot create the lock ${file}: ${e.message}`)
    }
    let age = 0
    try {
      age = Date.now() - fs.statSync(file).mtimeMs
    } catch {
      continue // released between the two calls
    }
    if (age > LOCK_STALE_MS) {
      fs.rmSync(file, { force: true })
      continue
    }
    if (Date.now() > until) throw new Error(`the ledger is locked by ${file} (another append-ledger is running); delete that file if none is`)
    pause(50)
  }
}
function releaseLock(lock) {
  fs.closeSync(lock.fd)
  fs.rmSync(lock.file, { force: true })
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exit(main(process.argv.slice(2)))
