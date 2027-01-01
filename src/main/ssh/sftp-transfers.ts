import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import type { SFTPWrapper } from 'ssh2'
import { t, type Locale } from '@shared/i18n'
import type {
  FileTransferProtocol,
  SftpTransferDirection,
  SftpTransferEvent,
  SftpTransferStartResult,
  SftpTransferState,
} from '@shared/sftp'
import { getLocale } from '../locale'
import type { ScpService } from './scp-service'
import { copyParallel } from './sftp-copy'
import { translateSftpError, type SftpService } from './sftp-service'
import {
  closeRemote,
  ReplaceFailedError,
  sftpCall,
  stageRemoteFile,
  watchClose,
  type RemoteStage,
} from './sftp-staging'
import { stageLocalFile, type LocalStage } from './staging'

export interface SftpTransferQueueOptions {
  sessionId: string
  sftpService: SftpService
  scpService?: ScpService
  onEvent: (event: SftpTransferEvent) => void
  progressIntervalMs?: number
  getLocale?: () => Locale
}

interface TransferJob {
  transferId: string
  direction: SftpTransferDirection
  protocol: FileTransferProtocol
  explicitProtocol: boolean
  localPath: string
  remotePath: string
  cancelled: boolean
  /** Trocando o destino pelo arquivo novo: ja nao da para cancelar. */
  committing?: boolean
  abortActive?: () => void
}

interface CopySteps {
  /** Canal usado na copia: se fechar, a transferencia falha em vez de ficar esperando. */
  sftp: SFTPWrapper
  copy: (isCancelled: () => boolean, onBytes: (bytes: number) => void) => Promise<void>
  /** Fecha os arquivos e coloca o novo no lugar do destino. */
  commit: () => Promise<void>
  /** Fecha e apaga o temporario; o destino fica como estava. */
  discard: () => Promise<void>
  errorMessage: (error: unknown) => string
}

class LocalFileError extends Error {}

function uploadErrorMessage(err: unknown, locale: Locale): string {
  if (err instanceof ReplaceFailedError) {
    return t(locale, 'sftp.error.replaceFailed', { backup: err.backupPath, temp: err.tempPath })
  }
  if ((err as Error | null)?.message === 'IS_DIRECTORY') return t(locale, 'sftp.error.isDirectory')
  return translateSftpError(err, locale).error
}

/** Fila de transferencias SFTP com progresso com throttling, cancelamento e limpeza de parcial. */
export class SftpTransferQueue {
  private readonly sessionId: string
  private readonly sftpService: SftpService
  private readonly scpService: ScpService | undefined
  private readonly onEvent: (event: SftpTransferEvent) => void
  private readonly progressIntervalMs: number
  private readonly localeFn: () => Locale
  private readonly queue: TransferJob[] = []
  private activeJob: TransferJob | null = null
  private running = false

  constructor(options: SftpTransferQueueOptions) {
    this.sessionId = options.sessionId
    this.sftpService = options.sftpService
    this.scpService = options.scpService
    this.onEvent = options.onEvent
    this.progressIntervalMs = options.progressIntervalMs ?? 100
    this.localeFn = options.getLocale ?? getLocale
  }

  enqueue(
    direction: SftpTransferDirection,
    localPath: string,
    remotePath: string,
    protocol?: FileTransferProtocol,
  ): SftpTransferStartResult {
    const chosen: FileTransferProtocol = protocol ?? 'sftp'
    const transferId = randomUUID()
    const job: TransferJob = {
      transferId,
      direction,
      protocol: chosen,
      explicitProtocol: protocol !== undefined,
      localPath,
      remotePath,
      cancelled: false,
    }
    this.queue.push(job)
    this.emit(job, 'queued', 0, 0)
    void this.pump()
    return { ok: true, transferId, protocol: chosen }
  }

  cancel(transferId: string): boolean {
    if (this.activeJob && this.activeJob.transferId === transferId) {
      if (this.activeJob.cancelled || this.activeJob.committing) return false
      this.activeJob.cancelled = true
      this.activeJob.abortActive?.()
      return true
    }

    const idx = this.queue.findIndex((j) => j.transferId === transferId)
    if (idx === -1) return false
    const [job] = this.queue.splice(idx, 1)
    if (job) {
      job.cancelled = true
      this.emit(job, 'cancelled', 0, 0)
    }
    return true
  }

  cancelAll(): void {
    while (this.queue.length > 0) {
      const job = this.queue.shift()
      if (job) {
        job.cancelled = true
        this.emit(job, 'cancelled', 0, 0)
      }
    }
    if (this.activeJob && !this.activeJob.cancelled && !this.activeJob.committing) {
      this.activeJob.cancelled = true
      this.activeJob.abortActive?.()
    }
  }

  private emit(
    job: TransferJob,
    state: SftpTransferState,
    transferred: number,
    total: number,
    error?: string,
  ): void {
    this.onEvent({
      transferId: job.transferId,
      sessionId: this.sessionId,
      direction: job.direction,
      protocol: job.protocol,
      localPath: job.localPath,
      remotePath: job.remotePath,
      state,
      transferred,
      total,
      ...(error !== undefined ? { error } : {}),
    })
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift()
        if (!job) continue
        if (job.cancelled) {
          this.emit(job, 'cancelled', 0, 0)
          continue
        }
        this.activeJob = job
        await this.runJob(job)
        this.activeJob = null
      }
    } finally {
      this.running = false
    }
  }

  private async runJob(job: TransferJob): Promise<void> {
    const locale = this.localeFn()
    if (job.protocol === 'scp') {
      await this.runScpJob(job, locale)
      return
    }

    let sftp: SFTPWrapper
    try {
      sftp = await this.sftpService.getSftp()
    } catch (err) {
      if (job.cancelled) {
        this.emit(job, 'cancelled', 0, 0)
        return
      }
      const translated = translateSftpError(err, locale)
      if (!job.explicitProtocol && translated.sftpUnsupported && this.scpService) {
        job.protocol = 'scp'
        await this.runScpJob(job, locale)
        return
      }
      this.emit(job, 'error', 0, 0, translated.error)
      return
    }

    if (job.cancelled) {
      this.emit(job, 'cancelled', 0, 0)
      return
    }

    watchClose(sftp)
    if (job.direction === 'upload') {
      await this.runUpload(job, sftp, locale)
    } else {
      await this.runDownload(job, sftp, locale)
    }
  }

  private async runScpJob(job: TransferJob, locale: Locale): Promise<void> {
    if (!this.scpService) {
      this.emit(job, 'error', 0, 0, t(locale, 'sftp.error.scpFailed'))
      return
    }
    if (job.cancelled) {
      this.emit(job, 'cancelled', 0, 0)
      return
    }

    const controller = new AbortController()
    job.abortActive = () => controller.abort()
    let lastTransferred = 0
    let lastTotal = 0

    const transferOpts = {
      localPath: job.localPath,
      remotePath: job.remotePath,
      signal: controller.signal,
      progressIntervalMs: this.progressIntervalMs,
      onProgress: (transferred: number, total: number) => {
        lastTransferred = transferred
        lastTotal = total
        this.emit(job, 'active', transferred, total)
      },
    }

    const res =
      job.direction === 'upload'
        ? await this.scpService.upload(transferOpts)
        : await this.scpService.download(transferOpts)

    job.abortActive = undefined
    if (res.ok) {
      this.emit(job, 'done', res.total, res.total)
    } else if (res.cancelled || job.cancelled) {
      this.emit(job, 'cancelled', lastTransferred, lastTotal)
    } else {
      this.emit(job, 'error', lastTransferred, lastTotal, res.error)
    }
  }

  private async runUpload(job: TransferJob, sftp: SFTPWrapper, locale: Locale): Promise<void> {
    const localError = t(locale, 'sftp.error.localRead')
    let local: fs.promises.FileHandle | undefined
    let total: number
    try {
      const st = await fs.promises.stat(job.localPath)
      if (!st.isFile()) {
        this.emit(job, 'error', 0, 0, localError)
        return
      }
      total = st.size
      local = await fs.promises.open(job.localPath, 'r')
    } catch {
      this.emit(job, 'error', 0, 0, localError)
      return
    }
    const source = local
    let staging: Promise<RemoteStage> | undefined

    await this.runCopy(job, total, {
      sftp,
      copy: async (isCancelled, onBytes) => {
        staging = stageRemoteFile(sftp, job.remotePath)
        const { handle } = await staging
        await copyParallel({
          total,
          isCancelled,
          onBytes,
          read: async (buffer, offset, length, position) => {
            try {
              return (await source.read(buffer, offset, length, position)).bytesRead
            } catch {
              throw new LocalFileError()
            }
          },
          write: (buffer, offset, length, position) =>
            new Promise((resolve, reject) => {
              sftp.write(handle, buffer, offset, length, position, (err) =>
                err ? reject(err) : resolve(),
              )
            }),
        })
      },
      commit: async () => {
        await source.close()
        await (await staging)?.commit()
      },
      discard: async () => {
        await source.close().catch(() => undefined)
        // Cancelamento pode chegar com a abertura ainda a caminho: espera para apagar
        const stage = await staging?.catch(() => undefined)
        await stage?.discard()
      },
      errorMessage: (err) =>
        err instanceof LocalFileError ? localError : uploadErrorMessage(err, locale),
    })
  }

  private async runDownload(job: TransferJob, sftp: SFTPWrapper, locale: Locale): Promise<void> {
    let total = 0
    try {
      const st = await new Promise<import('ssh2').Stats>((resolve, reject) => {
        sftp.stat(job.remotePath, (err, stats) => (err ? reject(err) : resolve(stats)))
      })
      if (st.isDirectory()) {
        this.emit(job, 'error', 0, 0, t(locale, 'sftp.error.isDirectory'))
        return
      }
      total = st.size ?? 0
    } catch (err) {
      this.emit(job, 'error', 0, 0, translateSftpError(err, locale).error)
      return
    }

    let remote: Buffer | undefined
    let local: fs.promises.FileHandle | undefined
    let stage: LocalStage | undefined
    let opening: Promise<void> | undefined

    await this.runCopy(job, total, {
      sftp,
      // O remoto abre primeiro: uma recusa do servidor nao pode truncar um arquivo local
      copy: async (isCancelled, onBytes) => {
        const handle = await sftpCall<Buffer>(sftp, (done) => sftp.open(job.remotePath, 'r', done))
        remote = handle
        if (isCancelled()) return
        opening = (async () => {
          stage = await stageLocalFile(job.localPath)
          local = await fs.promises.open(stage.tempPath, 'wx')
        })().catch(() => {
          throw new LocalFileError()
        })
        await opening
        const target = local
        if (!target) throw new LocalFileError()
        await copyParallel({
          total,
          isCancelled,
          onBytes,
          read: (buffer, offset, length, position) =>
            new Promise((resolve, reject) => {
              sftp.read(handle, buffer, offset, length, position, (err, bytes) =>
                err ? reject(err) : resolve(bytes),
              )
            }),
          write: async (buffer, offset, length, position) => {
            try {
              let written = 0
              while (written < length) {
                const res = await target.write(
                  buffer,
                  offset + written,
                  length - written,
                  position + written,
                )
                written += res.bytesWritten
              }
            } catch {
              throw new LocalFileError()
            }
          },
        })
      },
      commit: async () => {
        await local?.close().catch(() => {
          throw new LocalFileError()
        })
        await stage?.commit().catch(() => {
          throw new LocalFileError()
        })
        if (remote) await closeRemote(sftp, remote).catch(() => undefined)
      },
      discard: async () => {
        if (remote) await closeRemote(sftp, remote).catch(() => undefined)
        await opening?.catch(() => undefined)
        // close espera as gravacoes em andamento, necessario para apagar no Windows
        await local?.close().catch(() => undefined)
        await stage?.discard()
      },
      errorMessage: (err) =>
        err instanceof LocalFileError
          ? t(locale, 'sftp.error.localWrite')
          : translateSftpError(err, locale).error,
    })
  }

  /** Progresso, cancelamento e limpeza comuns a envio e download. */
  private async runCopy(job: TransferJob, total: number, steps: CopySteps): Promise<void> {
    if (job.cancelled) {
      await steps.discard()
      this.emit(job, 'cancelled', 0, total)
      return
    }

    // abortActive precisa existir antes do primeiro evento: quem o recebe pode cancelar
    const aborted = new Promise<void>((resolve) => {
      job.abortActive = resolve
    })
    // Com a conexao caida, o ssh2 pode nunca responder aos pedidos pendentes
    let onLost = (): void => undefined
    const lost = new Promise<never>((_, reject) => {
      onLost = () => reject(new Error('NOT_CONNECTED'))
    })
    lost.catch(() => undefined)
    steps.sftp.once('close', onLost)
    this.emit(job, 'active', 0, total)

    let transferred = 0
    let lastEmit = Date.now()
    let failure: { error: unknown } | undefined
    const onBytes = (bytes: number): void => {
      transferred += bytes
      const now = Date.now()
      if (now - lastEmit >= this.progressIntervalMs) {
        lastEmit = now
        this.emit(job, 'active', transferred, total)
      }
    }

    try {
      if (!job.cancelled) {
        await Promise.race([steps.copy(() => job.cancelled, onBytes), aborted, lost])
      }
      if (!job.cancelled) {
        job.committing = true
        await steps.commit()
      }
    } catch (error) {
      failure = { error }
    }
    job.abortActive = undefined
    steps.sftp.removeListener('close', onLost)

    if (!job.cancelled && !failure) {
      const size = Math.max(total, transferred)
      this.emit(job, 'done', size, size)
      return
    }

    await steps.discard()
    if (job.cancelled) {
      this.emit(job, 'cancelled', transferred, total)
    } else {
      this.emit(job, 'error', transferred, total, steps.errorMessage(failure?.error))
    }
  }
}
