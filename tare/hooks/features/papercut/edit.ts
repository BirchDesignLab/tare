// Edit rescue: find the one place an Edit's old_string means when the file differs only in line endings or whitespace.

export type Relaxed = {
  /** What was ignored to make the match, for the note the model reads. */
  relaxed: 'line endings' | 'whitespace'
  oldString: string
  newString: string
  /** One line for the model: what differed and what was done to new_string. */
  note: string
}
export type Rescue = { found: true; fix: Relaxed } | { found: false; why: 'none' | 'many' | 'empty' | 'indent' }

/**
 * Files where indentation is syntax: there a whitespace-relaxed match is applied only when new_string can be moved by
 * one uniform shift (or the indentation already agrees), never kept as written at a guessed depth.
 */
const INDENT_SIGNIFICANT = /(\.(py|pyw|pyi|ya?ml|haml|pug|jade|coffee|sass|styl|slim|nim|mk)|(^|[\\/])(GNU)?[Mm]akefile)$/

export const indentSignificant = (path: string | undefined): boolean => path !== undefined && INDENT_SIGNIFICANT.test(path)

type Norm = { text: string; starts: number[]; ends: number[] }

const HSPACE = /[ \t]/

/** Text with CRLF folded to LF; with `spaces`, also trailing blanks dropped and every other blank run made one space. */
const normalize = (s: string, spaces: boolean): Norm => {
  const out: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  const eolAt = (i: number): number => (s[i] === '\n' ? 1 : s[i] === '\r' && s[i + 1] === '\n' ? 2 : 0)
  let i = 0
  while (i < s.length) {
    const eol = eolAt(i)
    if (eol > 0) {
      out.push('\n'), starts.push(i), ends.push(i + eol)
      i += eol
      continue
    }
    if (spaces && HSPACE.test(s[i] ?? '')) {
      let j = i
      while (j < s.length && HSPACE.test(s[j] ?? '')) j++
      if (j < s.length && eolAt(j) > 0) {
        i = j // trailing blanks: gone
        continue
      }
      out.push(' '), starts.push(i), ends.push(j)
      i = j
      continue
    }
    out.push(s[i] ?? ''), starts.push(i), ends.push(i + 1)
    i++
  }
  return { text: out.join(''), starts, ends }
}

const occurrences = (hay: string, needle: string): number[] => {
  const at: number[] = []
  for (let i = hay.indexOf(needle); i !== -1 && at.length < 2; i = hay.indexOf(needle, i + 1)) at.push(i)
  return at
}

const leadOf = (line: string): string => /^[ \t]*/.exec(line)?.[0] ?? ''

/** The file's line ending: CRLF when most of its breaks are. */
const eolOf = (file: string): '\r\n' | '\n' => {
  const crlf = file.split('\r\n').length - 1
  const lf = file.split('\n').length - 1 - crlf
  return crlf > lf ? '\r\n' : '\n'
}

const withEol = (s: string, eol: '\r\n' | '\n'): string => s.replace(/\r?\n/g, eol)

/** new_string in the file's indentation when the match differed by one uniform prefix on every line; else as written. */
const reindent = (oldS: string, actual: string, newS: string): { text: string; note: string; uniform: boolean } => {
  const o = oldS.split('\n')
  const a = actual.split('\n')
  const keep = { text: newS, note: 'new_string kept as written', uniform: false }
  if (o.length !== a.length) return keep
  let shift: string | undefined
  let first = true
  for (let k = 0; k < o.length; k++) {
    const ol = o[k] ?? ''
    const al = a[k] ?? ''
    if (ol.trim() === '' || al.trim() === '') continue
    const [ml, mal] = [leadOf(ol), leadOf(al)]
    if (k === 0 && ml === '' && mal === '') continue // starts mid-line: no indentation to compare
    const d = mal.startsWith(ml) ? `+${mal.slice(ml.length)}` : ml.startsWith(mal) ? `-${ml.slice(mal.length)}` : undefined
    if (d === undefined) return keep
    if (shift !== undefined && shift !== d) return keep
    shift = d
    first = false
  }
  // No indentation differs: new_string is already at the file's depth.
  if (first || shift === undefined || shift === '+') return { ...keep, uniform: true }
  const prefix = shift.slice(1)
  const lines = newS.split('\n')
  const moved: string[] = []
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k] ?? ''
    if (line.trim() === '' || (k === 0 && leadOf(o[0] ?? '') === '' && leadOf(a[0] ?? '') === '')) {
      moved.push(line)
    } else if (shift.startsWith('+')) {
      moved.push(prefix + line)
    } else if (line.startsWith(prefix)) {
      moved.push(line.slice(prefix.length))
    } else {
      return keep
    }
  }
  const what = shift.startsWith('+') ? `indented by ${prefix.length}` : `outdented by ${prefix.length}`
  return { text: moved.join('\n'), note: `new_string ${what} to match`, uniform: true }
}

/** One relaxed pass: the single place `oldString` matches in `file` once `spaces` is ignored, or why not. */
const pass = (file: string, oldString: string, spaces: boolean): { at: [number, number] } | { why: 'none' | 'many' } => {
  const f = normalize(file, spaces)
  const o = normalize(oldString, spaces)
  const hits = occurrences(f.text, o.text)
  if (hits.length === 0) return { why: 'none' }
  if (hits.length > 1) return { why: 'many' }
  const hit = hits[0] ?? 0
  return { at: [f.starts[hit] ?? 0, f.ends[hit + o.text.length - 1] ?? file.length] }
}

/**
 * The relaxed edit for an old_string the file does not hold verbatim: line endings first, then whitespace. With the
 * file's path, an indentation-significant file (Python, YAML, Makefile, ...) refuses a whitespace match whose
 * indentation does not shift uniformly.
 */
export const rescueEdit = (file: string, oldString: string, newString: string, path?: string): Rescue => {
  if (oldString.trim() === '') return { found: false, why: 'empty' }
  const eol = eolOf(file)
  for (const spaces of [false, true]) {
    const hit = pass(file, oldString, spaces)
    if ('why' in hit) {
      if (hit.why === 'many') return { found: false, why: 'many' }
      continue
    }
    const actual = file.slice(hit.at[0], hit.at[1])
    if (actual === oldString) return { found: false, why: 'none' } // the engine would have matched it
    const folded = withEol(newString, eol)
    if (!spaces) {
      return {
        found: true,
        fix: {
          relaxed: 'line endings',
          oldString: actual,
          newString: folded,
          note: `old_string differed from the file only in line endings; matched one place and applied it (new_string written with ${eol === '\r\n' ? 'CRLF' : 'LF'}).`,
        },
      }
    }
    const moved = reindent(withEol(oldString, '\n'), withEol(actual, '\n'), withEol(newString, '\n'))
    if (!moved.uniform && indentSignificant(path)) return { found: false, why: 'indent' }
    return {
      found: true,
      fix: {
        relaxed: 'whitespace',
        oldString: actual,
        newString: withEol(moved.text, eol),
        note: `old_string differed from the file in whitespace (trailing blanks, spacing or indentation); matched one place and applied it (${moved.note}).`,
      },
    }
  }
  return { found: false, why: 'none' }
}
