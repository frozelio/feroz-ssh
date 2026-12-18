/** Pergunta antes de fechar a janela quando ainda ha sessoes vivas. */

/** O minimo de uma janela do Electron que a pergunta usa. */
export interface CloseTarget {
  on(event: 'close', listener: (event: { preventDefault(): void }) => void): unknown
}

export function guardClose(
  win: CloseTarget,
  activeSessions: () => number,
  confirm: (count: number) => boolean,
): void {
  win.on('close', (event) => {
    const count = activeSessions()
    if (count > 0 && !confirm(count)) event.preventDefault()
  })
}

export function quitMessage(count: number): string {
  return count === 1
    ? 'Há 1 sessão aberta. Fechar o feroz-ssh?'
    : `Há ${count} sessões abertas. Fechar o feroz-ssh?`
}
