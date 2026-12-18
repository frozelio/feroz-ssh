import { describe, expect, it, vi } from 'vitest'
import { guardClose, quitMessage } from '../src/main/quit-guard'

function close(count: number, answer: boolean) {
  let listener: (event: { preventDefault(): void }) => void = () => {}
  const confirm = vi.fn(() => answer)
  const preventDefault = vi.fn()
  guardClose({ on: (_event, l) => (listener = l) }, () => count, confirm)
  listener({ preventDefault })
  return { confirm, preventDefault }
}

describe('guardClose', () => {
  it('sem sessoes, fecha sem perguntar', () => {
    const { confirm, preventDefault } = close(0, false)
    expect(confirm).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('cancelar mantem a janela aberta', () => {
    expect(close(2, false).preventDefault).toHaveBeenCalledOnce()
  })

  it('confirmar deixa fechar', () => {
    const { confirm, preventDefault } = close(2, true)
    expect(confirm).toHaveBeenCalledWith(2)
    expect(preventDefault).not.toHaveBeenCalled()
  })
})

describe('quitMessage', () => {
  it('concorda no singular e no plural', () => {
    expect(quitMessage(1)).toBe('Há 1 sessão aberta. Fechar o feroz-ssh?')
    expect(quitMessage(3)).toBe('Há 3 sessões abertas. Fechar o feroz-ssh?')
  })
})
