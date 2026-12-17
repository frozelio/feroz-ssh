import { Server, utils, type AuthenticationType, type ParsedKey } from 'ssh2'
import type { AddressInfo } from 'node:net'

export interface TestServer {
  port: number
  /** Janelas (colunas x linhas) recebidas do cliente, na ordem. */
  resizes: { cols: number; rows: number }[]
  ptyInfo: { cols: number; rows: number; term?: string } | null
  /** Metodos de autenticacao que o cliente tentou, na ordem. */
  attempts: string[]
  /** Chave privada (formato OpenSSH) do host deste servidor. */
  hostKey: string
  /** Encerra as sessoes abertas do lado do servidor (simula queda). */
  dropClients(): void
  stop(): Promise<void>
}

export interface TestServerOptions {
  /** Reaproveita uma chave de host (para simular o MESMO servidor ou um servidor trocado). */
  hostKey?: string
  /** Chaves publicas autorizadas para TEST_USER (login por chave). */
  authorizedKeys?: ParsedKey[]
  /** Pede verificacao interativa (ex.: codigo do celular) e confere as respostas. */
  keyboard?: { prompts: { prompt: string; echo: boolean }[]; answers: string[] }
  /** Se false, a senha comum nao e aceita (so chave e/ou verificacao interativa). Padrao: true. */
  allowPassword?: boolean
}

/**
 * Gera uma chave ed25519. Ja vimos o gerador do ssh2 devolver, uma vez, uma chave que o proprio
 * ssh2 recusou ("Malformed OpenSSH private key"); sem causa conhecida. Por isso a chave e
 * conferida e, se vier ruim, gerada de novo.
 */
export function generateReadableKeyPair(passphrase?: string): { private: string; public: string } {
  for (let tentativa = 0; tentativa < 10; tentativa++) {
    const pair = passphrase
      ? utils.generateKeyPairSync('ed25519', { passphrase, cipher: 'aes256-ctr', rounds: 16 })
      : utils.generateKeyPairSync('ed25519')
    if (!(utils.parseKey(pair.private, passphrase) instanceof Error)) return pair
  }
  throw new Error('nao foi possivel gerar uma chave valida')
}

export function generateReadableHostKey(): string {
  return generateReadableKeyPair().private
}

export const TEST_USER = 'tester'
export const TEST_PASSWORD = 'senha-de-teste-123'

/** Servidor SSH de mentira: aceita um usuario, abre shell e devolve (eco) o que recebe. */
export async function startTestServer(options: TestServerOptions = {}): Promise<TestServer> {
  const hostKey = options.hostKey ?? generateReadableHostKey()
  const allowPassword = options.allowPassword ?? true
  const clients = new Set<{ end(): void }>()
  const state: TestServer = {
    port: 0,
    resizes: [],
    ptyInfo: null,
    attempts: [],
    hostKey,
    dropClients: () => clients.forEach((c) => c.end()),
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  }

  const methods: AuthenticationType[] = []
  if (allowPassword) methods.push('password')
  if (options.authorizedKeys) methods.push('publickey')
  if (options.keyboard) methods.push('keyboard-interactive')

  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      state.attempts.push(ctx.method)
      if (ctx.username !== TEST_USER) return ctx.reject(methods)

      if (ctx.method === 'password' && allowPassword && ctx.password === TEST_PASSWORD) {
        return ctx.accept()
      }

      if (ctx.method === 'publickey' && options.authorizedKeys) {
        const known = options.authorizedKeys.find(
          (k) => k.type === ctx.key.algo && Buffer.compare(k.getPublicSSH(), ctx.key.data) === 0,
        )
        if (!known) return ctx.reject(methods)
        // Sem assinatura e so a sondagem "essa chave serve?"; com assinatura, confere de verdade.
        if (!ctx.signature) return ctx.accept()
        const valid = known.verify(ctx.blob as Buffer, ctx.signature, ctx.hashAlgo)
        return valid === true ? ctx.accept() : ctx.reject(methods)
      }

      if (ctx.method === 'keyboard-interactive' && options.keyboard) {
        const { prompts, answers } = options.keyboard
        return ctx.prompt(prompts, 'Verificação em duas etapas', 'Informe o código.', (given) => {
          const certo = given.length === answers.length && given.every((g, i) => g === answers[i])
          if (certo) ctx.accept()
          else ctx.reject(methods)
        })
      }

      return ctx.reject(methods)
    })
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty, _reject, info) => {
          state.ptyInfo = { cols: info.cols, rows: info.rows, term: info.term }
          acceptPty()
        })
        session.on('window-change', (acceptWc, _reject, info) => {
          state.resizes.push({ cols: info.cols, rows: info.rows })
          acceptWc?.()
        })
        session.on('shell', (acceptShell) => {
          const stream = acceptShell()
          stream.write('bem-vindo\r\n')
          stream.on('data', (data: Buffer) => stream.write(data))
        })
      })
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  state.port = (server.address() as AddressInfo).port
  return state
}
