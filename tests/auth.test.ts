import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BaseAgent, utils, type ParsedKey } from 'ssh2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CombinedAgent } from '../src/main/ssh/agent'
import { MAX_KEY_BYTES, buildAuthConfig, expandHome } from '../src/main/ssh/auth'
import { generateReadableKeyPair } from './helpers/ssh-server'

let dir: string
const files = {
  plain: '',
  encrypted: '',
  pkcs8Encrypted: '',
  pub: '',
  junk: '',
  huge: '',
}
const PASS = 'segredo-da-chave-42'

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'feroz-auth-'))
  const w = (nome: string, conteudo: string | Buffer) => {
    const p = join(dir, nome)
    writeFileSync(p, conteudo)
    return p
  }
  const plain = generateReadableKeyPair()
  files.plain = w('id_plain', plain.private)
  files.pub = w('id_plain.pub', plain.public)
  files.encrypted = w('id_enc', generateReadableKeyPair(PASS).private)
  files.pkcs8Encrypted = w(
    'id_rsa_pkcs8',
    generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: PASS },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    }).privateKey,
  )
  files.junk = w('lixo', 'isto nao e uma chave')
  files.huge = w('enorme', Buffer.alloc(MAX_KEY_BYTES + 1, 65))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const key = (keyPath: string, passphrase?: string) =>
  ({ method: 'key', keyPath, ...(passphrase ? { passphrase } : {}) }) as const

describe('buildAuthConfig: senha', () => {
  it('so repassa a senha', async () => {
    expect(await buildAuthConfig({ method: 'password', password: 'x' })).toEqual({
      ok: true,
      config: { password: 'x' },
    })
  })
})

describe('buildAuthConfig: chave privada', () => {
  it('chave sem senha: entrega os bytes do arquivo', async () => {
    const r = await buildAuthConfig(key(files.plain))
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(Buffer.isBuffer(r.config.privateKey)).toBe(true)
      expect(r.config.passphrase).toBeUndefined()
    }
  })

  it('chave OpenSSH com senha: pede a senha, recusa a errada e aceita a certa', async () => {
    expect(await buildAuthConfig(key(files.encrypted))).toMatchObject({
      ok: false,
      code: 'passphrase-required',
    })
    expect(await buildAuthConfig(key(files.encrypted, 'errada'))).toMatchObject({
      ok: false,
      code: 'passphrase-wrong',
    })
    const certa = await buildAuthConfig(key(files.encrypted, PASS))
    expect(certa).toMatchObject({ ok: true, config: { passphrase: PASS } })
  })

  it('chave PEM (PKCS#8) cifrada: o cabecalho revela a cifra, mesmo o ssh2 so dizendo "formato nao suportado"', async () => {
    expect(await buildAuthConfig(key(files.pkcs8Encrypted))).toMatchObject({
      ok: false,
      code: 'passphrase-required',
    })
    expect(await buildAuthConfig(key(files.pkcs8Encrypted, 'errada'))).toMatchObject({
      ok: false,
      code: 'passphrase-wrong',
    })
  })

  it('arquivo que nao e chave', async () => {
    expect(await buildAuthConfig(key(files.junk))).toMatchObject({ ok: false, code: 'key-invalid' })
  })

  it('chave PUBLICA selecionada por engano', async () => {
    const r = await buildAuthConfig(key(files.pub))
    expect(r).toMatchObject({ ok: false, code: 'key-invalid' })
    if (!r.ok) expect(r.error).toContain('pública')
  })

  it('arquivo inexistente, pasta e arquivo grande demais tem mensagens proprias', async () => {
    const falta = await buildAuthConfig(key(join(dir, 'nao-existe')))
    const pasta = await buildAuthConfig(key(dir))
    const grande = await buildAuthConfig(key(files.huge))
    expect(falta).toMatchObject({ ok: false, code: 'key-invalid' })
    expect(!falta.ok && falta.error).toContain('não encontrado')
    expect(!pasta.ok && pasta.error).toContain('não é um arquivo')
    expect(!grande.ok && grande.error).toContain('grande demais')
  })

  it('aceita ~ no caminho', async () => {
    mkdirSync(join(dir, '.ssh'), { recursive: true })
    writeFileSync(join(dir, '.ssh', 'id'), generateReadableKeyPair().private)
    const r = await buildAuthConfig(key('~/.ssh/id'), { home: () => dir })
    expect(r.ok).toBe(true)
    expect(expandHome('~', 'C:\\Users\\a')).toBe('C:\\Users\\a')
    expect(expandHome('~x/y', '/h')).toBe('~x/y') // so "~/" e "~\" sao do usuario atual
  })

  it('nenhuma mensagem de erro repete a senha da chave', async () => {
    const resultados = await Promise.all([
      buildAuthConfig(key(files.encrypted, PASS + '-errada')),
      buildAuthConfig(key(files.junk, PASS)),
      buildAuthConfig(key(join(dir, 'x'), PASS)),
    ])
    for (const r of resultados) expect(JSON.stringify(r)).not.toContain(PASS)
  })
})

class FakeAgent extends BaseAgent {
  constructor(
    private readonly result: { error?: Error; keys?: ParsedKey[] },
    readonly signed: ParsedKey[] = [],
  ) {
    super()
  }
  getIdentities(cb: Parameters<BaseAgent['getIdentities']>[0]): void {
    if (this.result.error) cb(this.result.error)
    else cb(null, (this.result.keys ?? []) as never)
  }
  sign(pubKey: unknown, _data: Buffer, options: unknown, cb?: unknown): void {
    const done = (typeof options === 'function' ? options : cb) as (
      e: Error | null,
      s?: Buffer,
    ) => void
    this.signed.push(pubKey as ParsedKey)
    done(null, Buffer.from('assinatura'))
  }
}

const publicKey = (): ParsedKey => utils.parseKey(generateReadableKeyPair().public) as ParsedKey

describe('buildAuthConfig: agente', () => {
  it('sem nenhum agente instalado', async () => {
    expect(await buildAuthConfig({ method: 'agent' }, { agents: () => [] })).toMatchObject({
      ok: false,
      code: 'agent-unavailable',
    })
  })

  it.each([
    ['win32', 'Pageant'],
    ['linux', 'ssh-add'],
  ])('agente fechado em %s: a mensagem cita %s', async (platform, hint) => {
    const r = await buildAuthConfig(
      { method: 'agent' },
      { platform, agents: () => [new FakeAgent({ error: new Error('x') })] },
    )
    expect(r).toMatchObject({ ok: false, code: 'agent-unavailable' })
    if (!r.ok) expect(r.error).toContain(hint)
    if (!r.ok && platform !== 'win32') expect(r.error).not.toContain('Pageant')
  })

  it('agente aberto mas vazio: avisa que falta carregar a chave', async () => {
    const r = await buildAuthConfig(
      { method: 'agent' },
      { agents: () => [new FakeAgent({ keys: [] })] },
    )
    expect(r).toMatchObject({ ok: false, code: 'agent-unavailable' })
    if (!r.ok) expect(r.error).toContain('sem nenhuma chave')
  })

  it('agente com chave: devolve o agente combinado', async () => {
    const r = await buildAuthConfig(
      { method: 'agent' },
      { agents: () => [new FakeAgent({ keys: [publicKey()] })] },
    )
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.config.agent).toBeInstanceOf(CombinedAgent)
  })
})
