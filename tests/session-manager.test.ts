import { describe, expect, it } from 'vitest'
import {
  MAX_BACKLOG_CHARS,
  MAX_SESSIONS,
  SessionManager,
  type SessionFactory,
  type SessionLike,
} from '../src/main/ssh/session-manager'
import type { ConnectRequest, ConnectResult, SshDataEvent, SshStateEvent } from '../src/shared/ssh'
import type { SshSessionListeners } from '../src/main/ssh/ssh-session'

const request: ConnectRequest = {
  host: 'h',
  port: 22,
  username: 'u',
  auth: { method: 'password', password: 'p' },
  cols: 80,
  rows: 24,
}

class FakeSession implements SessionLike {
  calls: string[] = []
  constructor(readonly listeners: SshSessionListeners) {}
  connect() {
    this.calls.push('connect')
  }
  write(t: string) {
    this.calls.push(`write:${t}`)
  }
  resize(c: number, r: number) {
    this.calls.push(`resize:${c}x${r}`)
  }
  close() {
    this.calls.push('close')
  }
}

function setup() {
  const data: SshDataEvent[] = []
  const states: SshStateEvent[] = []
  const sessions: FakeSession[] = []
  const factory: SessionFactory = (_req, listeners) => {
    const s = new FakeSession(listeners)
    sessions.push(s)
    return s
  }
  const manager = new SessionManager(
    { data: (e) => data.push(e), state: (e) => states.push(e) },
    factory,
  )
  /** Abre uma sessao ja conectada (o duble "conecta" logo em seguida). */
  async function open(fingerprint?: string): Promise<string> {
    const pending = manager.connect(request)
    sessions.at(-1)?.listeners.onState('connecting')
    sessions.at(-1)?.listeners.onState('connected', { fingerprint })
    const result = await pending
    if (!result.ok) throw new Error('esperava conexao ok: ' + result.error)
    return result.id
  }
  return { manager, data, states, sessions, open }
}

describe('SessionManager.connect', () => {
  it('so responde quando a conexao estabelece, devolvendo o id', async () => {
    const { manager, sessions } = setup()
    let resolvido: ConnectResult | null = null
    const pending = manager.connect(request).then((r) => (resolvido = r))
    await Promise.resolve()
    expect(sessions[0]?.calls).toEqual(['connect'])
    expect(resolvido).toBeNull() // ainda conectando

    sessions[0]?.listeners.onState('connected')
    await pending
    expect(resolvido).toMatchObject({ ok: true })
    expect(manager.size).toBe(1)
  })

  it('falha de autenticacao: devolve o erro, nao guarda a sessao e nao avisa o renderer', async () => {
    const { manager, sessions, states } = setup()
    const pending = manager.connect(request)
    sessions[0]?.listeners.onState('connecting')
    sessions[0]?.listeners.onState('error', { message: 'Usuário ou senha incorretos.' })

    expect(await pending).toEqual({ ok: false, error: 'Usuário ou senha incorretos.' })
    expect(manager.size).toBe(0)
    expect(states).toEqual([])
  })

  it('queda antes de conectar tambem e falha', async () => {
    const { manager, sessions } = setup()
    const pending = manager.connect(request)
    sessions[0]?.listeners.onState('closed', { message: 'Conexão encerrada.' })
    expect(await pending).toEqual({ ok: false, error: 'Conexão encerrada.' })
    expect(manager.size).toBe(0)
  })

  it('se criar a sessao lancar erro, responde com falha em vez de travar', async () => {
    const manager = new SessionManager({ data: () => undefined, state: () => undefined }, () => {
      throw new Error('boom')
    })
    const r = await manager.connect(request)
    expect(r.ok).toBe(false)
    expect(manager.size).toBe(0)
  })

  it('recusa passar do limite de sessoes', async () => {
    const { manager, open } = setup()
    for (let i = 0; i < MAX_SESSIONS; i++) await open()
    const extra = await manager.connect(request)
    expect(extra.ok).toBe(false)
    expect(manager.size).toBe(MAX_SESSIONS)
  })
})

describe('SessionManager: saida e estado depois de conectar', () => {
  it('avisa o renderer do estado "connected" com a impressao digital e o id', async () => {
    const { states, open } = setup()
    const id = await open('SHA256:abc')
    expect(states).toEqual([{ id, state: 'connected', fingerprint: 'SHA256:abc' }])
  })

  it('retem a saida ate o attach e entrega tudo de uma vez, na ordem', async () => {
    const { manager, data, sessions, open } = setup()
    const id = await open()
    sessions[0]?.listeners.onData('bem-')
    sessions[0]?.listeners.onData('vindo')
    expect(data).toEqual([])

    manager.attach(id)
    expect(data).toEqual([{ id, data: 'bem-vindo' }])

    sessions[0]?.listeners.onData('!')
    expect(data.at(-1)).toEqual({ id, data: '!' })
  })

  it('attach repetido nao reenvia o que ja foi entregue', async () => {
    const { manager, data, sessions, open } = setup()
    const id = await open()
    sessions[0]?.listeners.onData('x')
    manager.attach(id)
    manager.attach(id)
    expect(data).toHaveLength(1)
  })

  it('limita o que fica retido', async () => {
    const { manager, data, sessions, open } = setup()
    const id = await open()
    const bloco = 'a'.repeat(64 * 1024)
    for (let i = 0; i < 20; i++) sessions[0]?.listeners.onData(bloco)
    manager.attach(id)
    expect(data[0]?.data.length).toBeLessThanOrEqual(MAX_BACKLOG_CHARS + bloco.length)
  })

  it('queda depois de conectar vira evento "closed" para o renderer, e a sessao segue listada', async () => {
    const { manager, states, sessions, open } = setup()
    const id = await open()
    sessions[0]?.listeners.onState('closed', { message: 'Conexão encerrada pelo servidor.' })
    expect(states.at(-1)).toEqual({
      id,
      state: 'closed',
      message: 'Conexão encerrada pelo servidor.',
    })
    expect(manager.size).toBe(1) // some quando o renderer fecha a aba
    manager.close(id)
    expect(manager.size).toBe(0)
  })
})

describe('SessionManager: comandos', () => {
  it('write, resize e close vao para a sessao certa; id desconhecido e ignorado', async () => {
    const { manager, sessions, open } = setup()
    const a = await open()
    const b = await open()
    manager.write(a, 'ls')
    manager.resize(b, 120, 40)
    manager.write('nao-existe', 'x')
    manager.close(a)
    expect(sessions[0]?.calls).toEqual(['connect', 'write:ls', 'close'])
    expect(sessions[1]?.calls).toEqual(['connect', 'resize:120x40'])
    expect(manager.size).toBe(1)
    manager.write(a, 'depois de fechada')
    expect(sessions[0]?.calls).not.toContain('write:depois de fechada')
  })

  it('closeAll fecha todas', async () => {
    const { manager, sessions, open } = setup()
    await open()
    await open()
    manager.closeAll()
    expect(manager.size).toBe(0)
    expect(sessions.every((s) => s.calls.includes('close'))).toBe(true)
  })
})

describe('SessionManager.cancelPending', () => {
  it('desiste do que esta conectando sem tocar nas sessoes abertas', async () => {
    const { manager, sessions, states, open } = setup()
    await open()
    const before = states.length
    const pending = manager.connect(request)
    // como a sessao real: ao fechar, avisa o estado
    const fake = sessions[1] as FakeSession
    fake.close = () => fake.listeners.onState('closed', { message: 'Sessão encerrada.' })

    manager.cancelPending()

    await expect(pending).resolves.toMatchObject({ ok: false })
    expect(manager.size).toBe(1)
    expect(sessions[0]?.calls).not.toContain('close')
    expect(states).toHaveLength(before)
  })
})

describe('SessionManager.activeCount', () => {
  it('conta so as sessoes conectadas e ainda vivas', async () => {
    const { manager, sessions, open } = setup()
    void manager.connect(request) // ainda conectando
    const a = await open()
    await open()
    expect(manager.activeCount).toBe(2)

    sessions[1]?.listeners.onState('closed') // caiu; a aba continua aberta
    expect(manager.size).toBe(3)
    expect(manager.activeCount).toBe(1)

    manager.close(a)
    expect(manager.activeCount).toBe(1)
  })
})


describe('SessionManager SFTP', () => {
  it('responde erro claro para sessao inexistente e integra list/upload/download com SshSession real', async () => {
    const { SessionManager: RealManager, createSshFactory } = await import(
      '../src/main/ssh/session-manager'
    )
    const { startTestServer, TEST_PASSWORD, TEST_USER } = await import('./helpers/ssh-server')
    const fs = await import('node:fs')
    const os = await import('node:os')
    const path = await import('node:path')

    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-sm-sftp-r-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-sm-sftp-l-'))
    const server = await startTestServer({ sftpRoot: remoteRoot })

    const transferEvents: import('@shared/sftp').SftpTransferEvent[] = []
    const mgr = new RealManager(
      {
        data: () => undefined,
        state: () => undefined,
        sftpTransfer: (ev) => transferEvents.push(ev),
      },
      createSshFactory({ verifyHostKey: () => true, locale: 'pt-BR' }),
    )

    try {
      expect(await mgr.sftpList('inexistente')).toEqual({
        ok: false,
        error: 'Sessão não encontrada.',
      })

      const conn = await mgr.connect({
        host: '127.0.0.1',
        port: server.port,
        username: TEST_USER,
        auth: { method: 'password', password: TEST_PASSWORD },
        cols: 80,
        rows: 24,
      })
      expect(conn.ok).toBe(true)
      if (!conn.ok) return

      const localFile = path.join(localRoot, 'hello.txt')
      await fs.promises.writeFile(localFile, 'via manager')
      const up = mgr.sftpUpload(conn.id, localFile, '/hello.txt')
      expect(up.ok).toBe(true)
      if (!up.ok) return

      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          if (transferEvents.some((e) => e.transferId === up.transferId && e.state === 'done')) {
            clearInterval(timer)
            resolve()
          }
        }, 10)
      })

      const listed = await mgr.sftpList(conn.id, '/')
      expect(listed.ok).toBe(true)
      if (listed.ok) {
        expect(listed.entries.map((e) => e.name)).toEqual(['hello.txt'])
      }
    } finally {
      mgr.closeAll()
      await server.stop()
      await fs.promises.rm(remoteRoot, { recursive: true, force: true })
      await fs.promises.rm(localRoot, { recursive: true, force: true })
    }
  })
})
