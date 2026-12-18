// Windows only: a check whose program is a .cmd or .bat script (npx, npm, eslint) cannot be started without a shell.
// Node's spawn finds no `npx` (ENOENT) and refuses `npx.cmd` (EINVAL), so the runner starts `cmd /d /c <head> <args>`
// instead. cmd reads the command line, so every argument is made safe for it here, or refused. Pure: nothing here runs
// a program.
//
// The quoting is the process API's, not ours: Node (and Bun) wrap an argument in double quotes only when it holds a
// space or tab, escaping any inner quote as \", which cmd does not understand. So we add no quotes of our own:
//   - an argument with a space or tab arrives quoted, and inside quotes cmd takes & ^ ( ) | < > as plain text;
//   - any other argument arrives bare, so each of those characters is caret-escaped three times (^^^&): cmd reads the
//     line once, and a script's own %* reads what is left a second time, so one caret leaves the & live (checked live);
//   - % and ! expand even inside quotes and cannot be escaped there, so a spaced argument holding one is refused;
//   - a double quote, a line break or a NUL is refused everywhere, rather than guessed at.
// `/s` is not used: it would strip the quotes from a line that ends in a quoted file name.

/** Bare names that are scripts on Windows (npm's shims, the usual node_modules/.bin tools): no file system is asked. */
const SCRIPT_HEADS = new Set(['npx', 'npm', 'pnpm', 'yarn', 'tsc', 'eslint', 'prettier'])
const UNQUOTABLE = /["\r\n\0]/
const SPACED = /[ \t]/
const SPECIAL = /[\^&|<>()%!]/g

/** Does this program need cmd? A .cmd or .bat name always; a bare name from the list; a .exe or any other path never. */
export const needsCmd = (head: string): boolean => {
  if (/\.(?:cmd|bat)$/i.test(head)) return true
  if (/\.exe$/i.test(head) || /[\\/]/.test(head)) return false
  return SCRIPT_HEADS.has(head.toLowerCase())
}

/**
 * One argument as it must be handed to the process API so cmd reads it back as exactly that argument; undefined when
 * that cannot be promised (see the header). A spaced argument is left for the API to quote.
 */
export const cmdArg = (arg: string): string | undefined => {
  if (UNQUOTABLE.test(arg)) return undefined
  if (SPACED.test(arg)) return /[%!]/.test(arg) ? undefined : arg
  return arg.replace(SPECIAL, c => `^^^${c}`)
}

export type Launch = { argv: string[] } | { refused: string }

/** The argv to start: as written, or on Windows for a script head, `cmd /d /c` and the arguments made safe; or why not. */
export const launchArgv = (argv: readonly string[], windows: boolean): Launch => {
  const head = argv[0]
  if (!windows || head === undefined || !needsCmd(head)) return { argv: [...argv] }
  // A head that would be quoted starts the line with a quote, and cmd then strips the first and last quote of the line.
  if (SPACED.test(head) || UNQUOTABLE.test(head) || /[\^&|<>()%!]/.test(head)) return { refused: 'the program path has a space or a cmd character; cmd cannot start it safely' }
  const rest = argv.slice(1).map(cmdArg)
  if (rest.some(a => a === undefined)) return { refused: 'an argument has a double quote or line break (or spaces with a % or !); cmd cannot take it safely' }
  return { argv: ['cmd', '/d', '/c', head, ...(rest as string[])] }
}
