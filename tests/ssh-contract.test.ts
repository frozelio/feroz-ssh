import { describe, expect, it } from 'vitest'
import { friendlyError } from '../src/main/ssh/errors'
import {
  LIMITS,
  isValidId,
  parseConnectRequest,
  parseId,
  parseResize,
  parseWrite,
} from '../src/shared/ssh'

const ok = {
  host: 'srv.exemplo.com',
  port: 22,
  username: 'ana',
  auth: { method: 'password', password: 'x' },
  cols: 80,
  rows: 24,
}

describe('parseConnectRequest', () => {
  it('aceita um pedido valido e normaliza espacos', () => {
    const r = parseConnectRequest({ ...ok, host: '  srv.exemplo.com ', username: ' ana ' })
    expect(r).toEqual({ ok: true, value: ok })
  })

  it('usa porta 22 e terminal 80x24 quando omitidos', () => {
    const r = parseConnectRequest({
      host: 'h',
      username: 'u',
      auth: { method: 'password', password: '' },
    })
    expect(r).toEqual({
      ok: true,
      value: {
        host: 'h',
        port: 22,
        username: 'u',
        auth: { method: 'password', password: '' },
        cols: 80,
        rows: 24,
      },
    })
  })

  it.each([
    ['nao-objeto', 'texto'],
    ['nulo', null],
    ['lista', []],
    ['host vazio', { ...ok, host: '   ' }],
    ['host com espaco', { ...ok, host: 'a b' }],
    ['host enorme', { ...ok, host: 'a'.repeat(LIMITS.hostMax + 1) }],
    ['porta zero', { ...ok, port: 0 }],
    ['porta alta', { ...ok, port: 65536 }],
    ['porta fracionada', { ...ok, port: 22.5 }],
    ['porta em texto', { ...ok, port: '22' }],
    ['usuario vazio', { ...ok, username: '' }],
    ['senha nao-texto', { ...ok, auth: { method: 'password', password: 123 } }],
    [
      'senha enorme',
      { ...ok, auth: { method: 'password', password: 'x'.repeat(LIMITS.passwordMax + 1) } },
    ],
    ['sem metodo de autenticacao', { ...ok, auth: undefined }],
    ['metodo desconhecido', { ...ok, auth: { method: 'telepatia' } }],
    ['chave sem caminho', { ...ok, auth: { method: 'key', keyPath: '   ' } }],
    [
      'chave com caminho enorme',
      { ...ok, auth: { method: 'key', keyPath: 'a'.repeat(LIMITS.pathMax + 1) } },
    ],
    ['chave com byte nulo', { ...ok, auth: { method: 'key', keyPath: 'a\0b' } }],
    ['senha da chave nao-texto', { ...ok, auth: { method: 'key', keyPath: 'k', passphrase: 5 } }],
    ['a senha antiga solta no pedido nao vale', { host: 'h', username: 'u', password: 'x' }],
    ['colunas zero', { ...ok, cols: 0 }],
    ['linhas enormes', { ...ok, rows: LIMITS.rowsMax + 1 }],
  ])('recusa: %s', (_nome, entrada) => {
    expect(parseConnectRequest(entrada).ok).toBe(false)
  })

  it('a mensagem de erro nunca repete a senha', () => {
    const r = parseConnectRequest({
      ...ok,
      host: '',
      auth: { method: 'password', password: 'segredo-unico-42' },
    })
    expect(JSON.stringify(r)).not.toContain('segredo-unico-42')
  })
})

describe('parseWrite / parseResize / parseId', () => {
  it('validam ids e dados', () => {
    expect(isValidId('abc-123_X')).toBe(true)
    expect(isValidId('')).toBe(false)
    expect(isValidId('../x')).toBe(false)
    expect(isValidId(42)).toBe(false)

    expect(parseWrite({ id: 'a1', data: 'ls\r' }).ok).toBe(true)
    expect(parseWrite({ id: 'a1', data: 5 }).ok).toBe(false)
    expect(parseWrite({ id: 'a1', data: 'x'.repeat(LIMITS.writeMax + 1) }).ok).toBe(false)
    expect(parseWrite(null).ok).toBe(false)

    expect(parseResize({ id: 'a1', cols: 120, rows: 40 }).ok).toBe(true)
    expect(parseResize({ id: 'a1', cols: 0, rows: 40 }).ok).toBe(false)
    expect(parseResize({ id: 'a1', cols: 1.5, rows: 40 }).ok).toBe(false)

    expect(parseId({ id: 'a1' }).ok).toBe(true)
    expect(parseId({ id: '' }).ok).toBe(false)
  })
})

describe('friendlyError', () => {
  it.each([
    [{ level: 'client-authentication', message: 'x' }, 'Usuário ou senha incorretos.'],
    [{ message: 'All configured authentication methods failed' }, 'Usuário ou senha incorretos.'],
    [{ code: 'ECONNREFUSED' }, /recusada/],
    [{ code: 'ENOTFOUND' }, /não encontrado/],
    [{ code: 'ETIMEDOUT' }, /Tempo esgotado/],
    [{ message: 'Timed out while waiting for handshake' }, /Tempo esgotado/],
    [{ code: 'EHOSTUNREACH' }, /VPN/],
    [{ code: 'ECONNRESET' }, /interrompida/],
    [{ message: 'algo inesperado com senha=abc' }, 'Não foi possível conectar ao servidor.'],
    [null, 'Não foi possível conectar ao servidor.'],
  ])('traduz %j', (erro, esperado) => {
    const msg = friendlyError(erro)
    if (typeof esperado === 'string') expect(msg).toBe(esperado)
    else expect(msg).toMatch(esperado)
  })

  it('nunca devolve o texto bruto do erro (pode conter dados sensiveis)', () => {
    expect(friendlyError({ message: 'falha com senha=segredo123' })).not.toContain('segredo123')
  })
})
