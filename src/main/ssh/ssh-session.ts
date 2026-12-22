import { createHash } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import { t, type Locale } from '@shared/i18n'
import type { AuthRequest, ConnectErrorCode, HostKeyChange, SessionState } from '@shared/ssh'
import { getLocale } from '../locale'
import { buildAuthConfig, type AuthDeps } from './auth'
import { friendlyError } from './errors'
import type { HostKeyContext, HostKeyDecision } from './host-key-policy'

export interface SshSessionOptions {
  host: string
  port: number
  username: string
  auth: AuthRequest
  cols: number
  rows: number
}

export interface SessionInfo {
  message?: string
  fingerprint?: string
  code?: ConnectErrorCode
  hostKeyChange?: HostKeyChange
}

export interface SshSessionListeners {
  onData(text: string): void
  onState(state: SessionState, info?: SessionInfo): void
}

export interface InteractiveQuestion {
  host: string
  name: string
  instructions: string
  prompts: { text: string; echo: boolean }[]
}

export interface SshSessionDeps {
  /**
   * Decide se a chave do servidor e aceita. Padrao seguro: RECUSA.
   * `true` aceita; qualquer outra coisa recusa (um objeto explica o motivo).
   */
  verifyHostKey?: (
    fingerprint: string,
    ctx: HostKeyContext,
  ) => boolean | HostKeyDecision | Promise<boolean | HostKeyDecision>
  /** Pergunta ao usuario (codigo de verificacao etc.). Devolve as respostas, ou null se ele cancelou. */
  promptInteractive?: (question: InteractiveQuestion) => Promise<string[] | null>
  authDeps?: AuthDeps
  /** Tempo maximo ate o servidor responder ao handshake (rede). Nao conta a espera pelo usuario. */
  readyTimeoutMs?: number
  keepaliveIntervalMs?: number
  locale?: Locale
}

/**
 * Prazo do ssh2 para a conexao ficar pronta, DEPOIS do handshake: cobre a pessoa confirmando
 * a chave do servidor e digitando um codigo de verificacao. Maior que o prazo das perguntas.
 */
const AUTH_PHASE_TIMEOUT_MS = 180_000

/** Impressao digital no formato do OpenSSH: SHA256:<base64 sem padding>. */
export function fingerprintOf(hostKey: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(hostKey).digest('base64').replace(/=+$/, '')
}

/** Nome do algoritmo da chave ("ssh-ed25519", "ssh-rsa"...), lido do inicio da chave publica. */
export function keyTypeOf(hostKey: Buffer, locale: Locale = getLocale()): string {
  const unknown = t(locale, 'ssh.keyType.unknown')
  if (hostKey.length < 4) return unknown
  const length = hostKey.readUInt32BE(0)
  if (length === 0 || length > 64 || 4 + length > hostKey.length) return unknown
  const name = hostKey.toString('latin1', 4, 4 + length)
  return /^[\w@.-]+$/.test(name) ? name : unknown
}

/** Uma sessao SSH interativa (shell com PTY). Nao conhece Electron nem IPC. */
export class SshSession {
  private client: Client | null = new Client()
  private stream: ClientChannel | null = null
  private ended = false
  private fingerprint: string | undefined
  private handshakeTimer: NodeJS.Timeout | null = null
  private passwordSentByKeyboard = false
  private cancelled = false
  private readonly decoder = new StringDecoder('utf8')
  private size: { cols: number; rows: number }

  constructor(
    private readonly options: SshSessionOptions,
    private readonly listeners: SshSessionListeners,
    private readonly deps: SshSessionDeps = {},
  ) {
    this.size = { cols: options.cols, rows: options.rows }
  }

  private activeLocale(): Locale {
    return this.deps.locale ?? getLocale()
  }

  getLocale(): Locale {
    return this.activeLocale()
  }

  get isConnected(): boolean {
    return !this.ended && this.client !== null && this.stream !== null
  }

  openSftp(): Promise<SFTPWrapper> {
    const client = this.client
    if (!this.isConnected || !client) {
      return Promise.reject(new Error('NOT_CONNECTED'))
    }
    return new Promise((resolve, reject) => {
      client.sftp((err, sftp) => {
        if (err) {
          reject(new Error(this.isConnected ? 'SFTP_UNSUPPORTED' : 'NOT_CONNECTED'))
        } else {
          resolve(sftp)
        }
      })
    })
  }

  exec(command: string): Promise<ClientChannel> {
    const client = this.client
    if (!this.isConnected || !client) {
      return Promise.reject(new Error('NOT_CONNECTED'))
    }
    return new Promise((resolve, reject) => {
      client.exec(command, (err, stream) => {
        if (err) reject(err)
        else resolve(stream)
      })
    })
  }

  async connect(): Promise<void> {
    const client = this.client
    if (!client) return
    this.listeners.onState('connecting')

    // Chave, senha da chave e agente sao conferidos antes de tocar na rede.
    const plan = await buildAuthConfig(this.options.auth, {
      ...this.deps.authDeps,
      locale: this.deps.authDeps?.locale ?? this.activeLocale(),
    })
    if (this.ended) return
    if (!plan.ok) {
      this.finish('error', plan.error, { code: plan.code })
      return
    }

    client.on('ready', () => this.openShell(client))
    client.on('error', (err) => {
      if (this.cancelled) {
        this.finish('error', t(this.activeLocale(), 'ssh.error.authCancelled'), {
          code: 'auth-cancelled',
        })
      } else {
        this.finish('error', friendlyError(err, this.options.auth.method, this.activeLocale()))
      }
    })
    client.on('close', () => this.finish('closed', t(this.activeLocale(), 'ssh.state.closed')))
    client.on('keyboard-interactive', (name, instructions, _lang, prompts, done) => {
      void this.answerInteractive(name, instructions, prompts, done)
    })

    this.handshakeTimer = setTimeout(
      () => this.finish('error', t(this.activeLocale(), 'ssh.error.timeout')),
      this.deps.readyTimeoutMs ?? 20_000,
    )

    const config: ConnectConfig = {
      host: this.options.host,
      port: this.options.port,
      username: this.options.username,
      readyTimeout: AUTH_PHASE_TIMEOUT_MS,
      keepaliveInterval: this.deps.keepaliveIntervalMs ?? 15_000,
      tryKeyboard: true,
      hostVerifier: (key: Buffer, callback: (valid: boolean) => void) => {
        this.clearHandshakeTimer() // o servidor respondeu; dai em diante o prazo e do usuario
        this.fingerprint = fingerprintOf(key)
        void this.decideHostKey(keyTypeOf(key, this.activeLocale()), callback)
      },
    }
    // O RouterOS (MikroTik) responde ao keepalive com UNIMPLEMENTED, que o ssh2 ignora: a sessao
    // caia depois de ~60 s. Qualquer resposta prova que o servidor esta vivo, como no OpenSSH.
    config.debug = (line) => {
      if (line.startsWith('Inbound: Received UNIMPLEMENTED')) {
        ;(client as unknown as { _resetKA?: () => void })._resetKA?.()
      }
    }
    if (plan.config.password !== undefined) config.password = plan.config.password
    if (plan.config.privateKey) config.privateKey = plan.config.privateKey
    if (plan.config.passphrase) config.passphrase = plan.config.passphrase
    if (plan.config.agent) config.agent = plan.config.agent

    try {
      client.connect(config)
    } catch (err) {
      this.finish('error', friendlyError(err, this.options.auth.method, this.activeLocale()))
    }
  }

  write(text: string): void {
    if (this.stream && !this.ended) this.stream.write(text)
  }

  /** Guarda o tamanho mais recente; vale tambem se o shell ainda nao abriu. */
  resize(cols: number, rows: number): void {
    if (this.ended) return
    this.size = { cols, rows }
    if (this.stream) this.stream.setWindow(rows, cols, 0, 0)
  }

  close(): void {
    if (this.ended) return
    this.finish('closed', t(this.activeLocale(), 'ssh.state.closedByUser'))
  }

  private async decideHostKey(keyType: string, callback: (valid: boolean) => void): Promise<void> {
    const verify = this.deps.verifyHostKey
    let decision: boolean | HostKeyDecision
    try {
      decision = verify
        ? await verify(this.fingerprint as string, {
            host: this.options.host,
            port: this.options.port,
            keyType,
          })
        : false
    } catch {
      decision = false
    }
    if (this.ended) {
      callback(false)
      return
    }
    if (decision === true) {
      callback(true)
      return
    }
    // O motivo precisa ser registrado ANTES de recusar: o ssh2 reage a callback(false) emitindo
    // um erro generico, e a primeira mensagem que chega a finish() e a que vale.
    if (typeof decision === 'object') {
      this.finish('error', decision.message, {
        code: decision.code,
        ...(decision.hostKeyChange ? { hostKeyChange: decision.hostKeyChange } : {}),
      })
    } else {
      this.finish('error', t(this.activeLocale(), 'ssh.error.hostDenied'), {
        code: 'host-key-rejected',
      })
    }
    try {
      callback(false)
    } catch {
      // a conexao ja foi encerrada por finish()
    }
  }

  /** Verificacao em duas etapas (codigo do celular etc.) e servidores que pedem a senha desse jeito. */
  private async answerInteractive(
    name: string,
    instructions: string,
    prompts: { prompt: string; echo?: boolean }[],
    done: (answers: string[]) => void,
  ): Promise<void> {
    if (this.ended) return
    if (prompts.length === 0) {
      done([]) // so uma mensagem do servidor
      return
    }
    const auth = this.options.auth
    if (
      auth.method === 'password' &&
      !this.passwordSentByKeyboard &&
      prompts.length === 1 &&
      /pass(word)?|senha/i.test(prompts[0]?.prompt ?? '')
    ) {
      // Responde a senha UMA vez; se o servidor pedir de novo, e porque estava errada.
      this.passwordSentByKeyboard = true
      done([auth.password])
      return
    }
    const ask = this.deps.promptInteractive
    if (!ask) {
      done([])
      return
    }
    let answers: string[] | null
    try {
      answers = await ask({
        host: this.options.host,
        name,
        instructions,
        prompts: prompts.map((p) => ({ text: p.prompt, echo: p.echo === true })),
      })
    } catch {
      answers = null
    }
    if (this.ended) return
    if (answers === null) {
      this.cancelled = true
      done([])
      return
    }
    done(answers)
  }

  private openShell(client: Client): void {
    this.clearHandshakeTimer()
    const requested = { ...this.size }
    client.shell(
      { term: 'xterm-256color', cols: requested.cols, rows: requested.rows },
      // Pede UTF-8 ao servidor, para acentos funcionarem onde o padrao e "C". Se o servidor
      // nao aceitar a variavel (AcceptEnv), ela e ignorada.
      { env: { LC_CTYPE: 'C.UTF-8' } },
      (err, stream) => {
        if (err) {
          this.finish('error', t(this.activeLocale(), 'ssh.error.shellOpen'))
          return
        }
        this.stream = stream
        // O terminal pode ter mudado de tamanho enquanto o shell abria.
        if (this.size.cols !== requested.cols || this.size.rows !== requested.rows) {
          stream.setWindow(this.size.rows, this.size.cols, 0, 0)
        }
        stream.on('data', (chunk: Buffer) => {
          const text = this.decoder.write(chunk)
          if (text.length > 0) this.listeners.onData(text)
        })
        stream.stderr.on('data', (chunk: Buffer) => {
          const text = this.decoder.write(chunk)
          if (text.length > 0) this.listeners.onData(text)
        })
        stream.on('close', () =>
          this.finish('closed', t(this.activeLocale(), 'ssh.state.closedByServer')),
        )
        this.listeners.onState('connected', { fingerprint: this.fingerprint })
      },
    )
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    this.handshakeTimer = null
  }

  /** Encerra uma unica vez e libera tudo. */
  private finish(
    state: 'closed' | 'error',
    message: string,
    extra: Pick<SessionInfo, 'code' | 'hostKeyChange'> = {},
  ): void {
    if (this.ended) return
    this.ended = true
    this.clearHandshakeTimer()
    const client = this.client
    this.client = null
    this.stream = null
    try {
      client?.end()
      client?.destroy()
    } catch {
      // ja fechado
    }
    this.listeners.onState(state, { message, fingerprint: this.fingerprint, ...extra })
  }
}
