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

/** Ctrl+Shift+F abre a busca no terminal. Ctrl+F continua indo para o servidor. */
export function isSearchShortcut(e: Parameters<typeof clipboardShortcut>[0]): boolean {
  return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyF'
}
