import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Client, utils, type ParsedKey } from 'ssh2'
import { describe, expect, it } from 'vitest'
import { buildAuthConfig } from '../src/main/ssh/auth'
import { convertPpk } from '../src/main/ssh/ppk'
import { TEST_USER, startTestServer } from './helpers/ssh-server'

// Chaves descartaveis, geradas so para estes testes com o puttygen 0.83.
const DIR = join(__dirname, 'fixtures', 'ppk')
const PASS = 'teste-ppk-123'
const names = readdirSync(DIR)
  .filter((f) => f.endsWith('.ppk'))
  .map((f) => f.slice(0, -4))

const load = (name: string) => readFileSync(join(DIR, `${name}.ppk`))
const passOf = (name: string) => (load(name).includes('Encryption: none') ? undefined : PASS)
/** A linha ".pub" que o proprio puttygen exportou para a mesma chave. */
const publicOf = (name: string) =>
  readFileSync(join(DIR, `${name}.pub`), 'utf8').split(' ')[1] as string

const plan = (name: string, passphrase?: string) =>
  buildAuthConfig({
    method: 'key',
    keyPath: join(DIR, `${name}.ppk`),
    ...(passphrase ? { passphrase } : {}),
  })

describe('chaves .ppk do PuTTY', () => {
  it.each(names)('%s: autentica no servidor de teste', async (name) => {
    const r = await plan(name, passOf(name))
    expect(r.ok).toBe(true)
    if (!r.ok || !r.config.privateKey) return

    const parsed = utils.parseKey(r.config.privateKey, r.config.passphrase) as
      ParsedKey | ParsedKey[]
    const key = Array.isArray(parsed) ? (parsed[0] as ParsedKey) : parsed
    expect(key.getPublicSSH().toString('base64')).toBe(publicOf(name))

    // O servidor confere a assinatura: prova que a parte privada saiu certa.
    const server = await startTestServer({
      authorizedKeys: [utils.parseKey(readFileSync(join(DIR, `${name}.pub`), 'utf8')) as ParsedKey],
    })
    const client = new Client()
    try {
      await new Promise<void>((resolve, reject) => {
        client.on('ready', resolve).on('error', reject)
        client.connect({
          host: '127.0.0.1',
          port: server.port,
          username: TEST_USER,
          ...r.config,
        })
      })
    } finally {
      client.end()
      await server.stop()
    }
  })

  it.each(names.filter((n) => passOf(n)))('%s: pede a senha e recusa a errada', async (name) => {
    expect(await plan(name)).toMatchObject({ ok: false, code: 'passphrase-required' })
    expect(await plan(name, 'errada')).toMatchObject({ ok: false, code: 'passphrase-wrong' })
  })

  it('aceita arquivo com fim de linha do Windows', async () => {
    const crlf = Buffer.from(load('v3-ed25519-enc').toString().replace(/\r?\n/g, '\r\n'))
    expect(await convertPpk(crlf, PASS)).toMatchObject({ ok: true })
  })

  it('arquivo adulterado e recusado', async () => {
    const changed = Buffer.from(load('v3-rsa').toString().replace('Comment: v3', 'Comment: x3'))
    expect(await convertPpk(changed)).toEqual({ ok: false, reason: 'invalid' })
  })

  it.each([
    ['Argon2-Memory: 8192', 'Argon2-Memory: 99999999'],
    ['Argon2-Passes: 21', 'Argon2-Passes: 99999999'],
    ['Key-Derivation: Argon2id', 'Key-Derivation: toString'],
    ['Private-Lines: 1', 'Private-Lines: 0'],
  ])('cabecalho fora do limite e recusado sem travar: %s', async (from, to) => {
    const text = load('v3-ed25519-enc').toString()
    expect(text).toContain(from)
    expect(await convertPpk(Buffer.from(text.replace(from, to)), PASS)).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })

  it('deixa com o ssh2 o que ele ja le (v2 RSA) e o que nao e .ppk', async () => {
    expect(await convertPpk(load('v2-rsa-enc'), PASS)).toBeNull()
    expect(await convertPpk(Buffer.from('isto nao e uma chave'))).toBeNull()
  })
})
