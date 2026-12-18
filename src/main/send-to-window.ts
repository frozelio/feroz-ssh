/** O minimo de uma janela do Electron que este envio usa. */
export interface SendTarget {
  isDestroyed(): boolean
  readonly webContents: { isDestroyed(): boolean; send(channel: string, payload: unknown): void }
}

/**
 * Envia ao renderer, se ainda houver para quem. Ao fechar o app, as sessoes avisam que
 * terminaram quando a janela ja foi destruida, e so ler `webContents` dela lanca erro.
 */
export function sendToWindow(win: SendTarget | null, channel: string, payload: unknown): void {
  if (!win || win.isDestroyed()) return
  const wc = win.webContents
  if (!wc.isDestroyed()) wc.send(channel, payload)
}
