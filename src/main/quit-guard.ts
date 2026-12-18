/** Pergunta antes de fechar a janela quando ainda ha sessoes vivas. */

import { tPlural, type Locale } from '@shared/i18n'
import { getLocale } from './locale'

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

export function quitMessage(count: number, locale: Locale = getLocale()): string {
  return tPlural(locale, 'quit.confirm.one', 'quit.confirm.other', count, { app: 'feroz-ssh' })
}
