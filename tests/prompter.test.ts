import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Prompter } from '../src/main/ssh/prompter'
import { LIMITS, type PromptEvent } from '../src/shared/ssh'

let sent: PromptEvent[]
let prompter: Prompter

const hostKey = { host: 'srv', port: 22, keyType: 'ssh-ed25519', fingerprint: 'SHA256:x' }
const interactive = {
  host: 'srv',
  name: 'Verificação',
  instructions: 'Informe o código.',
  prompts: [
    { text: 'Código: ', echo: false },
    { text: 'Apelido: ', echo: true },
  ],
}

beforeEach(() => {
  vi.useFakeTimers()
  sent = []
  prompter = new Prompter((e) => sent.push(e), 1000)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Prompter: chave do servidor', () => {
  it('envia a pergunta com um id proprio e resolve com a resposta', async () => {
    const p = prompter.askHostKey(hostKey)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ kind: 'host-key', ...hostKey })
    expect(typeof sent[0]?.requestId).toBe('string')
    expect(prompter.answer(sent[0]?.requestId as string, true)).toBe(true)
    await expect(p).resolves.toBe(true)
    expect(prompter.size).toBe(0)
  })

  it('"nao" resolve falso', async () => {
    const p = prompter.askHostKey(hostKey)
    prompter.answer(sent[0]?.requestId as string, false)
    await expect(p).resolves.toBe(false)
  })

  it('resposta de tipo errado e ignorada e a pergunta continua valendo', async () => {
    const p = prompter.askHostKey(hostKey)
    const id = sent[0]?.requestId as string
    expect(prompter.answer(id, 'sim')).toBe(false)
    expect(prompter.answer(id, 1)).toBe(false)
    expect(prompter.answer(id, ['x'])).toBe(false)
    expect(prompter.size).toBe(1)
    prompter.answer(id, true)
    await expect(p).resolves.toBe(true)
  })

  it('id desconhecido ou repetido nao faz nada', async () => {
    const p = prompter.askHostKey(hostKey)
    const id = sent[0]?.requestId as string
    expect(prompter.answer('inventado', true)).toBe(false)
    prompter.answer(id, false)
    expect(prompter.answer(id, true)).toBe(false) // ja respondida: nao vira "sim" depois
    await expect(p).resolves.toBe(false)
  })

  it('sem resposta no prazo vale "nao"', async () => {
    const p = prompter.askHostKey(hostKey)
    vi.advanceTimersByTime(1001)
    await expect(p).resolves.toBe(false)
    expect(prompter.size).toBe(0)
  })
})

describe('Prompter: verificacao interativa', () => {
  it('resolve com as respostas, na ordem', async () => {
    const p = prompter.askInteractive(interactive)
    expect(sent[0]).toMatchObject({ kind: 'interactive', prompts: interactive.prompts })
    expect(prompter.answer(sent[0]?.requestId as string, ['123456', 'ana'])).toBe(true)
    await expect(p).resolves.toEqual(['123456', 'ana'])
  })

  it('cancelar (null) resolve nulo', async () => {
    const p = prompter.askInteractive(interactive)
    expect(prompter.answer(sent[0]?.requestId as string, null)).toBe(true)
    await expect(p).resolves.toBeNull()
  })

  it.each([
    ['quantidade errada', ['so-uma']],
    ['quantidade a mais', ['a', 'b', 'c']],
    ['item que nao e texto', ['a', 5]],
    ['resposta enorme', ['a', 'x'.repeat(LIMITS.promptAnswerMax + 1)]],
    ['booleano', true],
    ['texto solto', '123456'],
  ])('ignora resposta invalida: %s', async (_nome, valor) => {
    const p = prompter.askInteractive(interactive)
    const id = sent[0]?.requestId as string
    expect(prompter.answer(id, valor)).toBe(false)
    expect(prompter.size).toBe(1)
    prompter.answer(id, ['1', '2'])
    await expect(p).resolves.toEqual(['1', '2'])
  })

  it('sem resposta no prazo vale cancelado', async () => {
    const p = prompter.askInteractive(interactive)
    vi.advanceTimersByTime(1001)
    await expect(p).resolves.toBeNull()
  })
})

describe('Prompter: encerrando', () => {
  it('cancelAll responde "nao" para tudo o que estava esperando', async () => {
    const a = prompter.askHostKey(hostKey)
    const b = prompter.askInteractive(interactive)
    prompter.cancelAll()
    await expect(a).resolves.toBe(false)
    await expect(b).resolves.toBeNull()
    expect(prompter.size).toBe(0)
  })

  it('cada pergunta tem um id diferente', () => {
    void prompter.askHostKey(hostKey)
    void prompter.askHostKey(hostKey)
    expect(sent[0]?.requestId).not.toBe(sent[1]?.requestId)
  })
})
