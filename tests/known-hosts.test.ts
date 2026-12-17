import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KnownHosts, hostId } from '../src/main/ssh/known-hosts'
import { fingerprintOf } from '../src/main/ssh/ssh-session'

const FP_A = fingerprintOf(Buffer.from('chave-a'))
const FP_B = fingerprintOf(Buffer.from('chave-b'))

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'feroz-kh-'))
  file = join(dir, 'known_hosts.json')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('KnownHosts', () => {
  it('servidor nunca visto e desconhecido', () => {
    expect(new KnownHosts(file).check('srv', 22, FP_A)).toEqual({ status: 'unknown' })
  })

  it('depois de confiar, a mesma chave passa e e lembrada em outra execucao', () => {
    new KnownHosts(file).trust('srv', 22, FP_A, 'ssh-ed25519')
    expect(new KnownHosts(file).check('srv', 22, FP_A)).toEqual({ status: 'trusted' })
  })

  it('chave diferente da guardada e "changed", com a guardada para comparar', () => {
    const kh = new KnownHosts(file)
    kh.trust('srv', 22, FP_A, 'ssh-ed25519')
    expect(kh.check('srv', 22, FP_B)).toEqual({
      status: 'changed',
      stored: FP_A,
      storedType: 'ssh-ed25519',
    })
  })

  it('o endereco nao diferencia maiusculas, mas a porta diferencia o servidor', () => {
    const kh = new KnownHosts(file)
    kh.trust('Srv.Exemplo.COM', 22, FP_A, 'ssh-ed25519')
    expect(kh.check('srv.exemplo.com', 22, FP_A).status).toBe('trusted')
    expect(kh.check('srv.exemplo.com', 2222, FP_A).status).toBe('unknown')
    expect(hostId(' SRV ', 22)).toBe('srv:22')
  })

  it('esquecer remove so aquele servidor e informa se havia algo', () => {
    const kh = new KnownHosts(file)
    kh.trust('a', 22, FP_A, 'ssh-ed25519')
    kh.trust('b', 22, FP_B, 'ssh-ed25519')
    expect(kh.forget('a', 22)).toBe(true)
    expect(kh.forget('a', 22)).toBe(false)
    const depois = new KnownHosts(file)
    expect(depois.check('a', 22, FP_A).status).toBe('unknown')
    expect(depois.check('b', 22, FP_B).status).toBe('trusted')
  })

  it('um servidor chamado "__proto__" nao quebra nem contamina nada', () => {
    const kh = new KnownHosts(file)
    kh.trust('__proto__', 22, FP_A, 'ssh-ed25519')
    expect(kh.check('__proto__', 22, FP_A).status).toBe('trusted')
    expect(({} as Record<string, unknown>)['fingerprint']).toBeUndefined()
    expect(new KnownHosts(file).check('__proto__', 22, FP_A).status).toBe('trusted')
  })

  it('recusa impressao digital mal formada', () => {
    expect(() => new KnownHosts(file).trust('srv', 22, 'qualquer-coisa', 'ssh-ed25519')).toThrow()
  })

  it('o arquivo guarda so dados publicos (nenhum segredo)', () => {
    new KnownHosts(file).trust('srv', 22, FP_A, 'ssh-ed25519')
    const texto = readFileSync(file, 'utf8')
    expect(texto).toContain(FP_A)
    expect(JSON.parse(texto).version).toBe(1)
  })

  it('arquivo corrompido vai para o lado e recomeca vazio: pergunta de novo, nunca aceita em silencio', () => {
    writeFileSync(file, '{ isto nao e json')
    const kh = new KnownHosts(file)
    expect(kh.check('srv', 22, FP_A).status).toBe('unknown')
    expect(kh.recoveredFrom).not.toBeNull()
    expect(existsSync(file)).toBe(false)
    expect(readdirSync(dir).some((n) => n.includes('ilegivel'))).toBe(true)
    // e volta a funcionar normalmente
    kh.trust('srv', 22, FP_A, 'ssh-ed25519')
    expect(new KnownHosts(file).check('srv', 22, FP_A).status).toBe('trusted')
  })

  it('arquivo com entrada invalida tambem e tratado como ilegivel', () => {
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        hosts: [{ id: 'srv:22', fingerprint: 'nao-e-sha256', keyType: 'x', addedAt: 'hoje' }],
      }),
    )
    const kh = new KnownHosts(file)
    expect(kh.check('srv', 22, FP_A).status).toBe('unknown')
    expect(kh.recoveredFrom).not.toBeNull()
  })

  it('versao desconhecida do arquivo nao e interpretada as cegas', () => {
    writeFileSync(file, JSON.stringify({ version: 99, hosts: [] }))
    const kh = new KnownHosts(file)
    expect(kh.check('srv', 22, FP_A).status).toBe('unknown')
    expect(kh.recoveredFrom).not.toBeNull()
  })
})
