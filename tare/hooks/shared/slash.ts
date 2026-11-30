// Paths as the mods write them: forward slashes, no trailing slash. Windows takes both kinds.

/** `C:\Users\me\.claude\` to `C:/Users/me/.claude`. A bare root (`/`) stays as it is. */
export const slash = (path: string): string => {
  const forward = path.replace(/\\/g, '/')
  const trimmed = forward.replace(/\/+$/, '')
  return trimmed === '' && forward !== '' ? '/' : trimmed
}
