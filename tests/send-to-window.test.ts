import { describe, expect, it, vi } from 'vitest'
import { sendToWindow, type SendTarget } from '../src/main/send-to-window'

describe('envio para a janela', () => {
  it('nao toca numa janela ja destruida (erro ao fechar o app com sessao aberta)', () => {
    const win: SendTarget = {
      isDestroyed: () => true,
      get webContents(): never {
        throw new TypeError('Object has been destroyed')
      },
    }
    expect(() => sendToWindow(win, 'ssh:state', {})).not.toThrow()
    expect(() => sendToWindow(null, 'ssh:state', {})).not.toThrow()
  })

  it('envia quando a janela esta viva', () => {
    const send = vi.fn()
    sendToWindow(
      { isDestroyed: () => false, webContents: { isDestroyed: () => false, send } },
      'ssh:state',
      1,
    )
    expect(send).toHaveBeenCalledWith('ssh:state', 1)
  })
})
