import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHostKeyPolicy } from '../src/main/ssh/host-key-policy'
import { KnownHosts } from '../src/main/ssh/known-hosts'
import type { Prompter } from '../src/main/ssh/prompter'
import { fingerprintOf } from '../src/main/ssh/ssh-session'

const FP_A = fingerprintOf(Buffer.from('chave-a'))
const FP_B = fingerprintOf(Buffer.from('chave-b'))
const ctx = { host: 'srv.exemplo.com', port: 22, keyType: 'ssh-ed25519' }

let dir: string
let file: string
let knownHosts: KnownHosts

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'feroz-pol-'))
  file = join(dir, 'known_hosts.json')
  knownHosts = new KnownHosts(file)
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function fakePrompter(answer: boolean) {
  const askHostKey = vi.fn().mockResolvedValue(answer)
  return { prompter: { askHostKey } as unknown as Prompter, askHostKey }
}

describe('politica da chave do servidor', () => {
  it('servidor novo: pergunta, e se o usuario confia, guarda e segue', async () => {
    const { prompter, askHostKey } = fakePrompter(true)
    const policy = createHostKeyPolicy(knownHosts, prompter)

    expect(await policy(FP_A, ctx)).toBe(true)
    expect(askHostKey).toHaveBeenCalledWith({
      host: ctx.host,
      port: 22,
      keyType: 'ssh-ed25519',
      fingerprint: FP_A,
    })
    expect(new KnownHosts(file).check(ctx.host, 22, FP_A).status).toBe('trusted')
  })

  it('na segunda vez a chave ja e conhecida e nao pergunta de novo', async () => {
    const { prompter, askHostKey } = fakePrompter(true)
    const policy = createHostKeyPolicy(knownHosts, prompter)
    await policy(FP_A, ctx)
    askHostKey.mockClear()

    expect(await policy(FP_A, ctx)).toBe(true)
    expect(askHostKey).not.toHaveBeenCalled()
  })

  it('servidor novo e o usuario nao confia: recusa e NAO guarda', async () => {
    const { prompter } = fakePrompter(false)
    const policy = createHostKeyPolicy(knownHosts, prompter)

    const decision = await policy(FP_A, ctx)
    expect(decision).toMatchObject({ accept: false, code: 'host-key-rejected' })
    expect(knownHosts.check(ctx.host, 22, FP_A).status).toBe('unknown')
  })

  it('chave mudou: BLOQUEIA sem perguntar, com as duas impressoes digitais para comparar', async () => {
    const { prompter, askHostKey } = fakePrompter(true) // mesmo que o usuario "aceitasse", nao e perguntado
    const policy = createHostKeyPolicy(knownHosts, prompter)
    knownHosts.trust(ctx.host, 22, FP_A, 'ssh-ed25519')

    const decision = await policy(FP_B, ctx)
    expect(decision).toMatchObject({
      accept: false,
      code: 'host-key-changed',
      hostKeyChange: { stored: FP_A, received: FP_B, keyType: 'ssh-ed25519' },
    })
    expect((decision as { message: string }).message).toContain('ATENÇÃO')
    expect(askHostKey).not.toHaveBeenCalled()
    // e a chave guardada continua sendo a antiga
    expect(knownHosts.check(ctx.host, 22, FP_A).status).toBe('trusted')
    expect(knownHosts.check(ctx.host, 22, FP_B).status).toBe('changed')
  })

  it('depois de esquecer a chave antiga, a nova passa a ser perguntada como servidor novo', async () => {
    const { prompter, askHostKey } = fakePrompter(true)
    const policy = createHostKeyPolicy(knownHosts, prompter)
    knownHosts.trust(ctx.host, 22, FP_A, 'ssh-ed25519')
    knownHosts.forget(ctx.host, 22)

    expect(await policy(FP_B, ctx)).toBe(true)
    expect(askHostKey).toHaveBeenCalledTimes(1)
  })

  it('se nao der para gravar, a conexao que o usuario aprovou segue (e sera perguntada de novo)', async () => {
    const arquivo = join(dir, 'e-um-arquivo')
    writeFileSync(arquivo, 'x')
    const semGravar = new KnownHosts(join(arquivo, 'known_hosts.json')) // "pasta" que e um arquivo
    const { prompter } = fakePrompter(true)
    const policy = createHostKeyPolicy(semGravar, prompter)

    expect(await policy(FP_A, ctx)).toBe(true)
  })
})
