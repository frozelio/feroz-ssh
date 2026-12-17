/** Ctrl+Shift+C copia e Ctrl+Shift+V cola. Ctrl+C e Ctrl+V continuam indo para o servidor. */
export function clipboardShortcut(e: {
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}): 'copy' | 'paste' | null {
  if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return null
  if (e.code === 'KeyC') return 'copy'
  return e.code === 'KeyV' ? 'paste' : null
}
