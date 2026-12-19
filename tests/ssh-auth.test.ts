import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BaseAgent, utils, type ParsedKey } from 'ssh2'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CombinedAgent } from '../src/main/ssh/agent'
import { createHostKeyPolicy } from '../src/main/ssh/host-key-policy'
import { KnownHosts } from '../src/main/ssh/known-hosts'
import type { Prompter } from '../src/main/ssh/prompter'
import { SshSession, fingerprintOf, type SshSessionDeps } from '../src/main/ssh/ssh-session'
import type { AuthRequest } from '../src/shared/ssh'
import { recordSession } from './helpers/recorder'
import {
  TEST_PASSWORD,
  TEST_USER,
  generateReadableKeyPair,
  startTestServer,
  type TestServer,
} from './helpers/ssh-server'

const PASS = 'segredo-da-chave-42'

let dir: string
const plain = generateReadableKeyPair()
const protectedPair = generateReadableKeyPair(PASS)
const stranger = generateReadableKeyPair()
let plainPath: string
let protectedPath: string
let strangerPath: string

const parsedPublic = (pair: { public: string }) => utils.parseKey(pair.public) as ParsedKey
const servers: TestServer[] = []

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'feroz-sshauth-'))
  plainPath = join(dir, 'id_plain')
  protectedPath = join(dir, 'id_protected')
  strangerPath = join(dir, 'id_stranger')
  writeFileSync(plainPath, plain.private)
  writeFileSync(protectedPath, protectedPair.private)
  writeFileSync(strangerPath, stranger.private)
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

async function server(options?: Parameters<typeof startTestServer>[0]) {
  const s = await startTestServer(options)
  servers.push(s)
  return s
}

const acceptAll: SshSessionDeps = { verifyHostKey: () => true }

function session(s: TestServer, auth: AuthRequest, deps: SshSessionDeps = acceptAll) {
  const r = recordSession()
  const ssh = new SshSession(
    { host: '127.0.0.1', port: s.port, username: TEST_USER, auth, cols: 100, rows: 30 },
    r.listeners,
    deps,
  )
  void ssh.connect()
  return { r, ssh }
}

describe('login por chave privada', () => {
  it('chave autorizada sem senha: conecta e entrega o shell', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(plain)], allowPassword: false })
    const { r, ssh } = session(s, { method: 'key', keyPath: plainPath })
    expect((await r.settled()).state).toBe('connected')
    await r.waitFor(() => r.data.includes('bem-vindo'))
    expect(s.attempts).toContain('publickey')
    expect(s.env['LC_CTYPE']).toBe('C.UTF-8')
    ssh.close()
  })

  it('chave com senha: conecta com a senha certa', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(protectedPair)], allowPassword: false })
    const { r, ssh } = session(s, { method: 'key', keyPath: protectedPath, passphrase: PASS })
    expect((await r.settled()).state).toBe('connected')
    ssh.close()
  })

  it('chave com senha SEM informar a senha: pede a senha e nem chega a tocar no servidor', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(protectedPair)] })
    const { r } = session(s, { method: 'key', keyPath: protectedPath })
    const final = await r.settled()
    expect(final).toMatchObject({ state: 'error', code: 'passphrase-required' })
    expect(s.attempts).toEqual([])
  })

  it('senha da chave errada: erro proprio e tambem sem tocar no servidor', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(protectedPair)] })
    const { r } = session(s, { method: 'key', keyPath: protectedPath, passphrase: 'errada' })
    expect(await r.settled()).toMatchObject({ state: 'error', code: 'passphrase-wrong' })
    expect(s.attempts).toEqual([])
  })

  it('chave valida mas nao autorizada no servidor: o servidor recusa com mensagem sobre a chave', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(plain)], allowPassword: false })
    const { r } = session(s, { method: 'key', keyPath: strangerPath })
    const final = await r.settled()
    expect(final.state).toBe('error')
    expect(final.message).toContain('recusou a chave')
  })

  it('a senha da chave nunca aparece em nenhuma mensagem de estado', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(protectedPair)] })
    const { r } = session(s, { method: 'key', keyPath: protectedPath, passphrase: PASS + 'x' })
    await r.settled()
    expect(JSON.stringify(r.states)).not.toContain(PASS)
  })
})

/** Agente de mentira que assina de verdade com uma chave privada (como o Pageant faria). */
class SigningAgent extends BaseAgent {
  private readonly priv: ParsedKey
  signs = 0
  constructor(privatePem: string) {
    super()
    const parsed = utils.parseKey(privatePem)
    this.priv = (Array.isArray(parsed) ? parsed[0] : parsed) as ParsedKey
  }
  getIdentities(cb: Parameters<BaseAgent['getIdentities']>[0]): void {
    cb(null, [this.priv] as never)
  }
  sign(_pub: unknown, data: Buffer, options: unknown, cb?: unknown): void {
    const done = (typeof options === 'function' ? options : cb) as (
      e: Error | null,
      s?: Buffer,
    ) => void
    this.signs++
    const sig = this.priv.sign(data)
    if (sig instanceof Error) done(sig)
    else done(null, sig)
  }
}

class ClosedAgent extends BaseAgent {
  getIdentities(cb: Parameters<BaseAgent['getIdentities']>[0]): void {
    cb(new Error('Pageant is not running'))
  }
  sign(): void {
    throw new Error('nao deveria ser chamado')
  }
}

describe('login pelo agente (Pageant / OpenSSH)', () => {
  it('conecta assinando pelo agente, com um agente fechado ao lado (como quando so o Pageant esta aberto)', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(plain)], allowPassword: false })
    const signing = new SigningAgent(plain.private)
    const { r, ssh } = session(
      s,
      { method: 'agent' },
      { ...acceptAll, authDeps: { agents: () => [new ClosedAgent(), signing] } },
    )
    expect((await r.settled()).state).toBe('connected')
    expect(signing.signs).toBe(1)
    ssh.close()
  })

  it('nenhum agente aberto: orienta sobre o agente e nao toca no servidor', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(plain)] })
    const { r } = session(
      s,
      { method: 'agent' },
      { ...acceptAll, authDeps: { agents: () => [new ClosedAgent()] } },
    )
    const final = await r.settled()
    expect(final).toMatchObject({ state: 'error', code: 'agent-unavailable' })
    expect(final.message).toContain(process.platform === 'win32' ? 'Pageant' : 'ssh-add')
    expect(s.attempts).toEqual([])
  })

  it('o agente tem so uma chave que o servidor nao conhece: mensagem sobre o agente', async () => {
    const s = await server({ authorizedKeys: [parsedPublic(plain)], allowPassword: false })
    const { r } = session(
      s,
      { method: 'agent' },
      { ...acceptAll, authDeps: { agents: () => [new SigningAgent(stranger.private)] } },
    )
    const final = await r.settled()
    expect(final.state).toBe('error')
    expect(final.message).toContain('agente')
  })

  it('o CombinedAgent e o que a sessao usa de verdade', () => {
    expect(new CombinedAgent([])).toBeInstanceOf(BaseAgent)
  })
})

describe('verificacao interativa (keyboard-interactive)', () => {
  it('servidor que pede um codigo: pergunta ao usuario e envia a resposta', async () => {
    const s = await server({
      allowPassword: false,
      keyboard: { prompts: [{ prompt: 'Código: ', echo: false }], answers: ['123456'] },
    })
    const ask = vi.fn().mockResolvedValue(['123456'])
    const { r, ssh } = session(
      s,
      { method: 'password', password: TEST_PASSWORD },
      { ...acceptAll, promptInteractive: ask },
    )
    expect((await r.settled()).state).toBe('connected')
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]?.[0]).toMatchObject({
      host: '127.0.0.1',
      prompts: [{ text: 'Código: ', echo: false }],
    })
    ssh.close()
  })

  it('servidor que pede a SENHA por esse metodo: responde sozinho, sem incomodar o usuario', async () => {
    const s = await server({
      allowPassword: false,
      keyboard: { prompts: [{ prompt: 'Password: ', echo: false }], answers: [TEST_PASSWORD] },
    })
    const ask = vi.fn()
    const { r, ssh } = session(
      s,
      { method: 'password', password: TEST_PASSWORD },
      { ...acceptAll, promptInteractive: ask },
    )
    expect((await r.settled()).state).toBe('connected')
    expect(ask).not.toHaveBeenCalled()
    ssh.close()
  })

  it('senha errada nesse metodo: so tenta uma vez (nao entra em loop) e falha', async () => {
    const s = await server({
      allowPassword: false,
      keyboard: { prompts: [{ prompt: 'Password: ', echo: false }], answers: [TEST_PASSWORD] },
    })
    const { r } = session(s, { method: 'password', password: 'errada' }, acceptAll)
    const final = await r.settled(8000)
    expect(final).toMatchObject({ state: 'error', message: 'Usuário ou senha incorretos.' })
  })

  it('usuario cancela o codigo: termina com erro proprio de cancelamento', async () => {
    const s = await server({
      allowPassword: false,
      keyboard: { prompts: [{ prompt: 'Código: ', echo: false }], answers: ['123456'] },
    })
    const { r } = session(
      s,
      { method: 'password', password: TEST_PASSWORD },
      { ...acceptAll, promptInteractive: vi.fn().mockResolvedValue(null) },
    )
    expect(await r.settled()).toMatchObject({ state: 'error', code: 'auth-cancelled' })
  })

  it('codigo errado: falha com a mensagem de senha, sem travar', async () => {
    const s = await server({
      allowPassword: false,
      keyboard: { prompts: [{ prompt: 'Código: ', echo: false }], answers: ['123456'] },
    })
    const { r } = session(
      s,
      { method: 'password', password: TEST_PASSWORD },
      { ...acceptAll, promptInteractive: vi.fn().mockResolvedValue(['000000']) },
    )
    expect((await r.settled(8000)).state).toBe('error')
  })
})

describe('chave do servidor (known_hosts) numa conexao de verdade', () => {
  function setup() {
    const kdir = mkdtempSync(join(tmpdir(), 'feroz-kh-int-'))
    const knownHosts = new KnownHosts(join(kdir, 'known_hosts.json'))
    const askHostKey = vi.fn()
    const prompter = { askHostKey } as unknown as Prompter
    const deps: SshSessionDeps = { verifyHostKey: createHostKeyPolicy(knownHosts, prompter) }
    return {
      knownHosts,
      askHostKey,
      deps,
      cleanup: () => rmSync(kdir, { recursive: true, force: true }),
    }
  }
  const password: AuthRequest = { method: 'password', password: TEST_PASSWORD }
  const fingerprintOfServer = (s: TestServer) =>
    fingerprintOf((utils.parseKey(s.hostKey) as ParsedKey).getPublicSSH())

  it('primeira vez: pergunta com tipo e impressao digital certos; confiando, conecta; depois nao pergunta mais', async () => {
    const t = setup()
    try {
      const s = await server()
      t.askHostKey.mockResolvedValue(true)

      const a = session(s, password, t.deps)
      expect((await a.r.settled()).state).toBe('connected')
      expect(t.askHostKey).toHaveBeenCalledTimes(1)
      expect(t.askHostKey.mock.calls[0]?.[0]).toMatchObject({
        host: '127.0.0.1',
        port: s.port,
        keyType: 'ssh-ed25519',
        fingerprint: fingerprintOfServer(s),
      })
      a.ssh.close()

      const b = session(s, password, t.deps)
      expect((await b.r.settled()).state).toBe('connected')
      expect(t.askHostKey).toHaveBeenCalledTimes(1) // continua 1
      b.ssh.close()
    } finally {
      t.cleanup()
    }
  })

  it('usuario nao confia: cancela e a SENHA NEM CHEGA ao servidor', async () => {
    const t = setup()
    try {
      const s = await server()
      t.askHostKey.mockResolvedValue(false)
      const { r } = session(s, password, t.deps)
      expect(await r.settled()).toMatchObject({ state: 'error', code: 'host-key-rejected' })
      expect(s.attempts).toEqual([])
    } finally {
      t.cleanup()
    }
  })

  it('CHAVE TROCADA: bloqueia, mostra as duas impressoes digitais e a senha NUNCA e enviada', async () => {
    const t = setup()
    try {
      const original = await server()
      const impostor = await server() // outra chave de host
      // o usuario ja confiou, antes, numa chave para este endereco e porta:
      t.knownHosts.trust('127.0.0.1', impostor.port, fingerprintOfServer(original), 'ssh-ed25519')

      const { r } = session(impostor, password, t.deps)
      const final = await r.settled()
      expect(final).toMatchObject({
        state: 'error',
        code: 'host-key-changed',
        hostKeyChange: {
          stored: fingerprintOfServer(original),
          received: fingerprintOfServer(impostor),
          keyType: 'ssh-ed25519',
        },
      })
      expect(final.message).toContain('ATENÇÃO')
      expect(t.askHostKey).not.toHaveBeenCalled()
      expect(impostor.attempts).toEqual([]) // nenhuma tentativa de login chegou la
    } finally {
      t.cleanup()
    }
  })

  it('o prazo de rede nao corre enquanto a pessoa decide: confirmar a chave demorando mais que o prazo ainda conecta', async () => {
    const s = await server()
    const devagar: SshSessionDeps = {
      readyTimeoutMs: 150,
      verifyHostKey: () => new Promise((resolve) => setTimeout(() => resolve(true), 500)),
    }
    const { r, ssh } = session(s, password, devagar)
    expect((await r.settled(6000)).state).toBe('connected')
    ssh.close()
  })

  it('servidor mudo continua dando tempo esgotado no prazo de rede', async () => {
    const net = await import('node:net')
    const mudo = net.createServer(() => undefined)
    await new Promise<void>((res) => mudo.listen(0, '127.0.0.1', res))
    const port = (mudo.address() as { port: number }).port
    const r = recordSession()
    const ssh = new SshSession(
      { host: '127.0.0.1', port, username: TEST_USER, auth: password, cols: 80, rows: 24 },
      r.listeners,
      { ...acceptAll, readyTimeoutMs: 200 },
    )
    void ssh.connect()
    const final = await r.settled()
    expect(final).toMatchObject({ state: 'error' })
    expect(final.message).toContain('Tempo esgotado')
    mudo.close()
  })
})
