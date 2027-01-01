import { randomUUID } from 'node:crypto'
import { t } from '@shared/i18n'
import type {
  FileTransferProtocol,
  SftpListResult,
  SftpExistsResult,
  SftpOpResult,
  SftpStatResult,
  SftpTransferEvent,
  SftpTransferStartResult,
} from '@shared/sftp'
import type { ConnectRequest, ConnectResult, SshDataEvent, SshStateEvent } from '@shared/ssh'
import { getLocale } from '../locale'
import { ScpService } from './scp-service'
import { SftpService } from './sftp-service'
import { SftpTransferQueue } from './sftp-transfers'
import {
  SshSession,
  type SessionInfo,
  type SshSessionDeps,
  type SshSessionListeners,
} from './ssh-session'

/** O que o renderer recebe depois de conectado: so mensagem e impressao digital. */
function publicInfo(info?: SessionInfo): { message?: string; fingerprint?: string } {
  return {
    ...(info?.message !== undefined ? { message: info.message } : {}),
    ...(info?.fingerprint !== undefined ? { fingerprint: info.fingerprint } : {}),
  }
}

export const MAX_SESSIONS = 20
/** Limite do que fica guardado ate o renderer assumir a sessao (evita crescer sem fim). */
export const MAX_BACKLOG_CHARS = 256 * 1024

/** Contrato minimo de uma sessao, para poder trocar por um duble nos testes. */
export interface SessionLike {
  connect(): void | Promise<void>
  write(text: string): void
  resize(cols: number, rows: number): void
  close(): void
}

export type SessionFactory = (
  request: ConnectRequest,
  listeners: SshSessionListeners,
) => SessionLike

export interface ManagerEvents {
  data(event: SshDataEvent): void
  state(event: SshStateEvent): void
  sftpTransfer?(event: SftpTransferEvent): void
}

interface Entry {
  session: SessionLike
  /** Ja conectou: so a partir daqui o renderer ouve falar da sessao. */
  opened: boolean
  attached: boolean
  /** Caiu ou terminou; a aba ainda pode estar aberta. */
  ended: boolean
  backlog: string
  sftp?: SftpService
  scp?: ScpService
  transfers?: SftpTransferQueue
}

/**
 * Guarda as sessoes abertas e traduz os eventos delas para o renderer.
 *
 * - connect() so responde quando a conexao esta estabelecida (ou falhou), para o dialogo
 *   poder mostrar "senha incorreta" sem criar aba.
 * - A saida fica retida ate o renderer chamar attach(), para nao perder o banner inicial.
 */
export class SessionManager {
  private readonly entries = new Map<string, Entry>()

  constructor(
    private readonly events: ManagerEvents,
    private readonly factory: SessionFactory,
  ) {}

  get size(): number {
    return this.entries.size
  }

  /** Sessoes conectadas e ainda vivas. */
  get activeCount(): number {
    return [...this.entries.values()].filter((e) => e.opened && !e.ended).length
  }

  connect(request: ConnectRequest): Promise<ConnectResult> {
    if (this.entries.size >= MAX_SESSIONS) {
      return Promise.resolve({
        ok: false,
        error: t(getLocale(), 'ssh.error.maxSessions', { max: MAX_SESSIONS }),
      })
    }

    const id = randomUUID()
    return new Promise<ConnectResult>((resolve) => {
      const entry: Entry = {
        session: undefined as unknown as SessionLike,
        opened: false,
        attached: false,
        ended: false,
        backlog: '',
      }

      const listeners: SshSessionListeners = {
        onData: (text) => {
          if (entry.attached) {
            this.events.data({ id, data: text })
          } else if (entry.backlog.length < MAX_BACKLOG_CHARS) {
            entry.backlog += text
          }
        },
        onState: (state, info) => {
          if (entry.opened) {
            if (state === 'closed' || state === 'error') {
              entry.ended = true
              entry.transfers?.cancelAll()
              entry.sftp?.dispose()
            }
            this.events.state({ id, state, ...publicInfo(info) })
            return
          }
          if (state === 'connected') {
            entry.opened = true
            this.events.state({ id, state, ...publicInfo(info) })
            resolve({ ok: true, id })
          } else if (state === 'error' || state === 'closed') {
            this.entries.delete(id)
            resolve({
              ok: false,
              error: info?.message ?? t(getLocale(), 'ssh.error.generic'),
              ...(info?.code ? { code: info.code } : {}),
              ...(info?.hostKeyChange ? { hostKeyChange: info.hostKeyChange } : {}),
            })
          }
        },
      }

      try {
        entry.session = this.factory(request, listeners)
      } catch {
        resolve({ ok: false, error: t(getLocale(), 'ssh.error.startFailed') })
        return
      }
      this.entries.set(id, entry)
      // connect() nunca lanca (os erros viram estado "error"); o catch cobre so um defeito inesperado.
      Promise.resolve(entry.session.connect()).catch(() =>
        listeners.onState('error', { message: t(getLocale(), 'ssh.error.generic') }),
      )
    })
  }

  /** O renderer ja esta ouvindo: entrega o que ficou retido e segue em tempo real. */
  attach(id: string): void {
    const entry = this.entries.get(id)
    if (!entry || entry.attached) return
    entry.attached = true
    if (entry.backlog.length > 0) {
      const data = entry.backlog
      entry.backlog = ''
      this.events.data({ id, data })
    }
  }

  write(id: string, data: string): void {
    this.entries.get(id)?.session.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    this.entries.get(id)?.session.resize(cols, rows)
  }

  /** Fecha e esquece a sessao (o renderer fechou a aba). */
  close(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    this.entries.delete(id)
    entry.transfers?.cancelAll()
    entry.sftp?.dispose()
    entry.session.close()
  }

  /** O usuario desistiu enquanto conectava: fecha o que ainda nao abriu. */
  cancelPending(): void {
    for (const [id, entry] of [...this.entries]) if (!entry.opened) this.close(id)
  }

  closeAll(): void {
    for (const id of [...this.entries.keys()]) this.close(id)
  }

  private resolveSftpEntry(id: string): { entry: Entry; sftp: SftpService } | { error: string } {
    const entry = this.entries.get(id)
    if (!entry) return { error: t(getLocale(), 'sftp.error.sessionNotFound') }
    if (!entry.opened || entry.ended || !(entry.session instanceof SshSession)) {
      return { error: t(getLocale(), 'sftp.error.notConnected') }
    }
    entry.sftp ??= new SftpService(entry.session)
    return { entry, sftp: entry.sftp }
  }

  private resolveTransferQueue(id: string): SftpTransferQueue | { error: string } {
    const resolved = this.resolveSftpEntry(id)
    if ('error' in resolved) return resolved
    const session = resolved.entry.session as SshSession
    resolved.entry.scp ??= new ScpService(session)
    resolved.entry.transfers ??= new SftpTransferQueue({
      sessionId: id,
      sftpService: resolved.sftp,
      scpService: resolved.entry.scp,
      onEvent: (event) => this.events.sftpTransfer?.(event),
    })
    return resolved.entry.transfers
  }

  async sftpList(id: string, path?: string): Promise<SftpListResult> {
    const resolved = this.resolveSftpEntry(id)
    return 'error' in resolved ? { ok: false, error: resolved.error } : resolved.sftp.list(path)
  }

  async sftpStat(id: string, path: string): Promise<SftpStatResult> {
    const resolved = this.resolveSftpEntry(id)
    return 'error' in resolved ? { ok: false, error: resolved.error } : resolved.sftp.stat(path)
  }

  async sftpExists(
    id: string,
    path: string,
    protocol?: FileTransferProtocol,
  ): Promise<SftpExistsResult> {
    const resolved = this.resolveSftpEntry(id)
    if ('error' in resolved) return { ok: false, error: resolved.error }
    const { entry, sftp } = resolved
    entry.scp ??= new ScpService(entry.session as SshSession)
    if (protocol !== 'scp') {
      const res = await sftp.exists(path)
      // Mesma regra da fila: sem protocolo pedido, cai para SCP se nao houver SFTP
      if (res.ok || protocol === 'sftp' || !res.sftpUnsupported) return res
    }
    return { ok: true, exists: await entry.scp.exists(path) }
  }

  async sftpMkdir(id: string, path: string): Promise<SftpOpResult> {
    const resolved = this.resolveSftpEntry(id)
    return 'error' in resolved ? { ok: false, error: resolved.error } : resolved.sftp.mkdir(path)
  }

  async sftpRename(id: string, oldPath: string, newPath: string): Promise<SftpOpResult> {
    const resolved = this.resolveSftpEntry(id)
    return 'error' in resolved
      ? { ok: false, error: resolved.error }
      : resolved.sftp.rename(oldPath, newPath)
  }

  async sftpDelete(id: string, path: string, isDir?: boolean): Promise<SftpOpResult> {
    const resolved = this.resolveSftpEntry(id)
    return 'error' in resolved
      ? { ok: false, error: resolved.error }
      : resolved.sftp.delete(path, isDir)
  }

  async sftpChmod(id: string, path: string, mode: number): Promise<SftpOpResult> {
    const resolved = this.resolveSftpEntry(id)
    return 'error' in resolved
      ? { ok: false, error: resolved.error }
      : resolved.sftp.chmod(path, mode)
  }

  sftpUpload(
    id: string,
    localPath: string,
    remotePath: string,
    protocol?: FileTransferProtocol,
  ): SftpTransferStartResult {
    const queue = this.resolveTransferQueue(id)
    return 'error' in queue
      ? { ok: false, error: queue.error }
      : queue.enqueue('upload', localPath, remotePath, protocol)
  }

  sftpDownload(
    id: string,
    localPath: string,
    remotePath: string,
    protocol?: FileTransferProtocol,
  ): SftpTransferStartResult {
    const queue = this.resolveTransferQueue(id)
    return 'error' in queue
      ? { ok: false, error: queue.error }
      : queue.enqueue('download', localPath, remotePath, protocol)
  }

  sftpCancelTransfer(transferId: string): void {
    for (const entry of this.entries.values()) {
      entry.transfers?.cancel(transferId)
    }
  }
}

/** Fabrica real: cada sessao recebe as mesmas regras (chave do servidor, perguntas ao usuario). */
export function createSshFactory(deps: SshSessionDeps): SessionFactory {
  return (request, listeners) =>
    new SshSession(
      {
        host: request.host,
        port: request.port,
        username: request.username,
        auth: request.auth,
        cols: request.cols,
        rows: request.rows,
      },
      listeners,
      deps,
    )
}
