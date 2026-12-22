import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SshSession, fingerprintOf, type SshSessionDeps } from '../src/main/ssh/ssh-session'
import type { SessionState } from '../src/shared/ssh'
import { TEST_PASSWORD, TEST_USER, startTestServer, type TestServer } from './helpers/ssh-server'

let server: TestServer

beforeAll(async () => {
  server = await startTestServer()
})

afterAll(async () => {
  await server.stop()
})

interface Recorder {
  data: string
  states: { state: SessionState; message?: string; fingerprint?: string }[]
  waitFor(predicate: () => boolean, ms?: number): Promise<void>
}

function record(): Recorder & {
  listeners: ConstructorParameters<typeof SshSession>[1]
} {
  const rec: Recorder = {
    data: '',
    states: [],
    waitFor: async (predicate, ms = 5000) => {
      const start = Date.now()
      while (!predicate()) {
        if (Date.now() - start > ms) throw new Error('tempo esgotado esperando a condicao')
        await new Promise((r) => setTimeout(r, 15))
      }
    },
  }
  return {
    ...rec,
    get data() {
      return rec.data
    },
    get states() {
      return rec.states
    },
    listeners: {
      onData: (t) => void (rec.data += t),
      onState: (state, info) => void rec.states.push({ state, ...info }),
    },
  } as Recorder & { listeners: ConstructorParameters<typeof SshSession>[1] }
}

const acceptAll: SshSessionDeps = { verifyHostKey: () => true }

function options(overrides: Partial<{ password: string; username: string; port: number }> = {}) {
  return {
    host: '127.0.0.1',
    port: overrides.port ?? server.port,
    username: overrides.username ?? TEST_USER,
    auth: { method: 'password' as const, password: overrides.password ?? TEST_PASSWORD },
    cols: 100,
    rows: 30,
  }
}

const last = (r: Recorder) => r.states[r.states.length - 1]

describe('SshSession: conexao e terminal', () => {
  it('conecta, recebe o banner, devolve o eco e informa o PTY pedido', async () => {
    const r = record()
    const s = new SshSession(options(), r.listeners, acceptAll)
    s.connect()
    await r.waitFor(() => r.data.includes('bem-vindo'))

    expect(r.states.map((x) => x.state)).toEqual(['connecting', 'connected'])
    expect(last(r)?.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(server.ptyInfo).toMatchObject({ cols: 100, rows: 30, term: 'xterm-256color' })

    s.write('ola mundo\n')
    await r.waitFor(() => r.data.includes('ola mundo'))
    s.close()
  })

  it('repassa o redimensionamento ao servidor', async () => {
    const r = record()
    const s = new SshSession(options(), r.listeners, acceptAll)
    s.connect()
    await r.waitFor(() => last(r)?.state === 'connected')

    s.resize(132, 40)
    await r.waitFor(() => server.resizes.some((w) => w.cols === 132 && w.rows === 40))
    s.close()
  })

  it('um resize feito antes do shell abrir nao se perde (vale como tamanho inicial)', async () => {
    const r = record()
    const s = new SshSession(options(), r.listeners, acceptAll)
    s.connect()
    s.resize(150, 45) // o shell ainda nao abriu
    await r.waitFor(() => last(r)?.state === 'connected')
    const noPty = server.ptyInfo?.cols === 150 && server.ptyInfo?.rows === 45
    const naJanela = server.resizes.some((w) => w.cols === 150 && w.rows === 45)
    expect(noPty || naJanela).toBe(true)
    s.close()
  })

  it('preserva acentos e caracteres multibyte (ida e volta)', async () => {
    const r = record()
    const s = new SshSession(options(), r.listeners, acceptAll)
    s.connect()
    await r.waitFor(() => last(r)?.state === 'connected')

    const texto = 'ação ✓ 日本語\n'
    s.write(texto)
    await r.waitFor(() => r.data.includes('日本語'))
    expect(r.data).toContain('ação ✓ 日本語')
    expect(r.data).not.toContain('�')
    s.close()
  })

  it('close() encerra uma vez so e ignora escritas depois', async () => {
    const r = record()
    const s = new SshSession(options(), r.listeners, acceptAll)
    s.connect()
    await r.waitFor(() => last(r)?.state === 'connected')

    s.close()
    s.close()
    s.write('nada')
    s.resize(10, 10)
    const finais = r.states.filter((x) => x.state === 'closed')
    expect(finais).toHaveLength(1)
  })

  it('avisa quando o servidor derruba a conexao', async () => {
    const r = record()
    const s = new SshSession(options(), r.listeners, acceptAll)
    s.connect()
    await r.waitFor(() => last(r)?.state === 'connected')

    server.dropClients()
    await r.waitFor(() => last(r)?.state === 'closed')
    expect(r.states.filter((x) => x.state === 'closed')).toHaveLength(1)
  })
})

describe('SshSession: falhas', () => {
  it('senha errada: erro claro, sem vazar a senha', async () => {
    const r = record()
    const s = new SshSession(options({ password: 'errada-secreta-999' }), r.listeners, acceptAll)
    s.connect()
    await r.waitFor(() => last(r)?.state === 'error')

    expect(last(r)?.message).toBe('Usuário ou senha incorretos.')
    expect(JSON.stringify(r.states)).not.toContain('errada-secreta-999')
  })

  it('usuario errado: mesma mensagem', async () => {
    const r = record()
    new SshSession(options({ username: 'outro' }), r.listeners, acceptAll).connect()
    await r.waitFor(() => last(r)?.state === 'error')
    expect(last(r)?.message).toBe('Usuário ou senha incorretos.')
  })

  it('porta fechada: conexao recusada', async () => {
    const r = record()
    new SshSession(options({ port: 1 }), r.listeners, acceptAll).connect()
    await r.waitFor(() => last(r)?.state === 'error')
    expect(last(r)?.message).toMatch(/recusada|inacessível|Tempo esgotado/)
  })
})

describe('SshSession: chave do servidor', () => {
  it('por padrao RECUSA (sem regra de verificacao nao conecta)', async () => {
    const r = record()
    new SshSession(options(), r.listeners).connect()
    await r.waitFor(() => last(r)?.state === 'error')
    expect(last(r)?.message).toBe('A chave do servidor não foi aceita.')
    expect(r.data).toBe('')
  })

  it('recusa quando a regra devolve falso ou lanca erro', async () => {
    for (const verifyHostKey of [() => false, () => Promise.reject(new Error('x'))]) {
      const r = record()
      new SshSession(options(), r.listeners, { verifyHostKey }).connect()
      await r.waitFor(() => last(r)?.state === 'error')
      expect(last(r)?.message).toBe('A chave do servidor não foi aceita.')
    }
  })

  it('a regra recebe a impressao digital e o destino', async () => {
    const r = record()
    let visto: { fp: string; host: string; port: number } | null = null
    const s = new SshSession(options(), r.listeners, {
      verifyHostKey: (fp, ctx) => {
        visto = { fp, ...ctx }
        return true
      },
    })
    s.connect()
    await r.waitFor(() => last(r)?.state === 'connected')
    expect(visto).toMatchObject({ host: '127.0.0.1', port: server.port })
    expect((visto as unknown as { fp: string }).fp).toBe(last(r)?.fingerprint)
    s.close()
  })
})

describe('fingerprintOf', () => {
  it('segue o formato do OpenSSH (SHA256, base64 sem padding)', () => {
    const fp = fingerprintOf(Buffer.from('chave-qualquer'))
    expect(fp).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(fp.endsWith('=')).toBe(false)
  })
})

describe('SshSession: keepalive', () => {
  async function connectTo(keepaliveReply: 'unimplemented' | 'silent') {
    const other = await startTestServer({ keepaliveReply })
    const r = record()
    const s = new SshSession(options({ port: other.port }), r.listeners, {
      ...acceptAll,
      keepaliveIntervalMs: 200,
    })
    s.connect()
    await r.waitFor(() => last(r)?.state === 'connected')
    const stop = async () => {
      s.close()
      other.dropClients()
      await other.stop()
    }
    return { r, s, stop }
  }

  it('mantem a sessao quando o servidor responde UNIMPLEMENTED (MikroTik)', async () => {
    const { r, s, stop } = await connectTo('unimplemented')
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(s.isConnected).toBe(true)
    expect(last(r)?.state).toBe('connected')
    await stop()
  })

  it('continua derrubando a sessao quando o servidor para de responder', async () => {
    const { r, s, stop } = await connectTo('silent')
    await r.waitFor(() => last(r)?.state === 'error')
    expect(s.isConnected).toBe(false)
    await stop()
  })
})
