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
import { translateSftpError, type SftpService } from './sftp-service'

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
  abortActive?: () => void
}

function closeStream(stream: {
  closed?: boolean
  destroy: () => void
  once: (ev: 'close', cb: () => void) => unknown
}): Promise<void> {
  return new Promise((resolve) => {
    if (stream.closed) {
      resolve()
      return
    }
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      resolve()
    }
    stream.once('close', finish)
    stream.destroy()
    // Fallback caso o stream nao emita close apos destroy
    setTimeout(finish, 50)
  })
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
      if (this.activeJob.cancelled) return false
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
    if (this.activeJob && !this.activeJob.cancelled) {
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
    let total = 0
    try {
      const st = await fs.promises.stat(job.localPath)
      if (!st.isFile()) {
        this.emit(job, 'error', 0, 0, t(locale, 'sftp.error.localRead'))
        return
      }
      total = st.size
    } catch {
      this.emit(job, 'error', 0, 0, t(locale, 'sftp.error.localRead'))
      return
    }

    if (job.cancelled) {
      this.emit(job, 'cancelled', 0, total)
      return
    }

    this.emit(job, 'active', 0, total)

    const rs = fs.createReadStream(job.localPath)
    const ws = sftp.createWriteStream(job.remotePath)
    let transferred = 0
    let lastEmit = Date.now()
    let settled = false

    const result = await new Promise<'done' | 'cancelled' | { error: string }>((resolve) => {
      const finish = (outcome: 'done' | 'cancelled' | { error: string }): void => {
        if (settled) return
        settled = true
        job.abortActive = undefined
        resolve(outcome)
      }

      job.abortActive = () => {
        rs.destroy()
        ws.destroy()
        finish('cancelled')
      }

      rs.on('data', (chunk: Buffer | string) => {
        if (settled) return
        transferred += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
        const now = Date.now()
        if (now - lastEmit >= this.progressIntervalMs) {
          lastEmit = now
          this.emit(job, 'active', transferred, total)
        }
      })

      rs.on('error', () => {
        ws.destroy()
        finish({ error: t(locale, 'sftp.error.localRead') })
      })

      ws.on('error', (err: unknown) => {
        rs.destroy()
        finish({ error: translateSftpError(err, locale).error })
      })

      ws.on('close', () => {
        if (job.cancelled) finish('cancelled')
        else finish('done')
      })

      rs.pipe(ws)
    })

    if (result === 'done') {
      this.emit(job, 'done', total, total)
      return
    }

    // Limpar arquivo parcial remoto em cancelamento ou erro
    await closeStream(rs)
    await closeStream(ws)
    await new Promise<void>((resolve) => sftp.unlink(job.remotePath, () => resolve()))

    if (result === 'cancelled') {
      this.emit(job, 'cancelled', transferred, total)
    } else {
      this.emit(job, 'error', transferred, total, result.error)
    }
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

    if (job.cancelled) {
      this.emit(job, 'cancelled', 0, total)
      return
    }

    this.emit(job, 'active', 0, total)

    const rs = sftp.createReadStream(job.remotePath)
    const ws = fs.createWriteStream(job.localPath)
    let transferred = 0
    let lastEmit = Date.now()
    let settled = false

    const result = await new Promise<'done' | 'cancelled' | { error: string }>((resolve) => {
      const finish = (outcome: 'done' | 'cancelled' | { error: string }): void => {
        if (settled) return
        settled = true
        job.abortActive = undefined
        resolve(outcome)
      }

      job.abortActive = () => {
        rs.destroy()
        ws.destroy()
        finish('cancelled')
      }

      rs.on('data', (chunk: Buffer | string) => {
        if (settled) return
        transferred += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
        const now = Date.now()
        if (now - lastEmit >= this.progressIntervalMs) {
          lastEmit = now
          this.emit(job, 'active', transferred, total)
        }
      })

      rs.on('error', (err: unknown) => {
        ws.destroy()
        finish({ error: translateSftpError(err, locale).error })
      })

      ws.on('error', () => {
        rs.destroy()
        finish({ error: t(locale, 'sftp.error.localWrite') })
      })

      ws.on('close', () => {
        if (job.cancelled) finish('cancelled')
        else finish('done')
      })

      rs.pipe(ws)
    })

    if (result === 'done') {
      this.emit(job, 'done', total, total)
      return
    }

    // Fechar stream local antes de remover arquivo parcial no Windows
    await closeStream(rs)
    await closeStream(ws)
    await fs.promises.unlink(job.localPath).catch(() => undefined)

    if (result === 'cancelled') {
      this.emit(job, 'cancelled', transferred, total)
    } else {
      this.emit(job, 'error', transferred, total, result.error)
    }
  }
}
