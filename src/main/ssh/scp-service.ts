import fs from 'node:fs'
import path from 'node:path'
import type { ClientChannel } from 'ssh2'
import { t, type Locale } from '@shared/i18n'
import type { SshSession } from './ssh-session'

export type ScpResult =
  { ok: true; total: number } | { ok: false; error: string; cancelled?: boolean }

export interface ScpTransferOptions {
  localPath: string
  remotePath: string
  onProgress?: (transferred: number, total: number) => void
  signal?: AbortSignal
  progressIntervalMs?: number
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/**
 * Escapa um argumento para shell POSIX usando aspas simples.
 * Rejeita caracteres de controle (incluindo \0, \r, \n) para evitar injecao.
 */
export function quotePosixShellArg(value: string): string | null {
  if (value.length === 0 || hasControlChars(value)) return null
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** Valida o nome retornado pelo servidor no cabecalho SCP (sem '..' nem separadores). */
export function validateScpDownloadFilename(name: string): boolean {
  if (name.length === 0 || name === '.' || name === '..') return false
  if (name.includes('/') || name.includes('\\') || hasControlChars(name)) return false
  return true
}

const REMOTE_CLEANUP_TIMEOUT_MS = 5000

function closeWriteStream(ws: fs.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    if (ws.closed) {
      resolve()
      return
    }
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      resolve()
    }
    ws.once('close', finish)
    ws.destroy()
    setTimeout(finish, 50)
  })
}

function translateScpServerError(rawMessage: string, locale: Locale): string {
  if (/no such file|not found/i.test(rawMessage)) return t(locale, 'sftp.error.notFound')
  if (/permission denied/i.test(rawMessage)) return t(locale, 'sftp.error.permissionDenied')
  if (/is a directory|not a regular file/i.test(rawMessage)) {
    return t(locale, 'sftp.error.isDirectory')
  }
  return t(locale, 'sftp.error.scpFailed')
}

/** Servico SCP via `client.exec('scp -t/-f ...')` acoplado a `SshSession`. */
export class ScpService {
  constructor(private readonly session: SshSession) {}

  private locale(): Locale {
    return this.session.getLocale()
  }

  async upload(options: ScpTransferOptions): Promise<ScpResult> {
    const locale = this.locale()
    if (options.signal?.aborted) {
      return { ok: false, error: t(locale, 'sftp.error.cancelled'), cancelled: true }
    }

    const quotedTarget = quotePosixShellArg(options.remotePath)
    if (!quotedTarget) {
      return { ok: false, error: t(locale, 'sftp.validation.remotePathRequired') }
    }

    let total: number
    let mode: string
    try {
      const st = await fs.promises.stat(options.localPath)
      if (!st.isFile()) {
        return { ok: false, error: t(locale, 'sftp.error.localRead') }
      }
      total = st.size
      mode = (st.mode & 0o777).toString(8).padStart(4, '0')
    } catch {
      return { ok: false, error: t(locale, 'sftp.error.localRead') }
    }

    const baseName = path.posix.basename(options.remotePath)
    if (!baseName || hasControlChars(baseName)) {
      return { ok: false, error: t(locale, 'sftp.validation.remotePathRequired') }
    }

    let stream: ClientChannel
    try {
      stream = await this.session.exec(`scp -t ${quotedTarget}`)
    } catch (err) {
      const msg = (err as Error | null)?.message
      return {
        ok: false,
        error:
          msg === 'NOT_CONNECTED'
            ? t(locale, 'sftp.error.notConnected')
            : t(locale, 'sftp.error.scpFailed'),
      }
    }

    return this.runUploadProtocol(stream, options, baseName, mode, total, locale, quotedTarget)
  }

  /**
   * Tenta apagar o arquivo parcial no servidor. Devolve false se nao foi possivel confirmar.
   * O prazo vale para o exec inteiro (conexao meio morta pode nunca responder).
   */
  private removeRemote(quotedTarget: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let finished = false
      let channel: ClientChannel | null = null
      const done = (ok: boolean): void => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        if (!ok) {
          try {
            channel?.close()
          } catch {
            // canal ja fechado
          }
        }
        resolve(ok)
      }
      const timer = setTimeout(() => done(false), REMOTE_CLEANUP_TIMEOUT_MS)

      this.session.exec(`rm -f -- ${quotedTarget}`).then(
        (rm) => {
          channel = rm
          if (finished) {
            // exec respondeu depois do prazo: nao deixa o canal aberto
            try {
              rm.close()
            } catch {
              // canal ja fechado
            }
            return
          }
          let exitCode: number | null = null
          rm.on('exit', (code: number | null) => {
            exitCode = code
          })
          rm.on('error', () => done(false))
          // O ssh2 entrega o codigo de saida no proprio 'close' (e antes disso em 'exit').
          rm.on('close', (code?: number | null) => done((code ?? exitCode) === 0))
          rm.resume()
        },
        () => done(false),
      )
    })
  }

  private runUploadProtocol(
    stream: ClientChannel,
    options: ScpTransferOptions,
    baseName: string,
    mode: string,
    total: number,
    locale: Locale,
    quotedTarget: string,
  ): Promise<ScpResult> {
    const intervalMs = options.progressIntervalMs ?? 100

    return new Promise((resolve) => {
      let step: 'init' | 'header' | 'sending' | 'eof' | 'done' = 'init'
      let settled = false
      let buf = Buffer.alloc(0)
      let rs: fs.ReadStream | null = null
      // Bytes que o canal ja aceitou (callback do write), nao os lidos do disco.
      let transferred = 0
      let lastEmit = Date.now()
      // O servidor so cria o arquivo depois de aceitar o cabecalho.
      let remoteFileCreated = false

      const finish = (res: ScpResult): void => {
        if (settled) return
        settled = true
        const needsCleanup = !res.ok && remoteFileCreated
        step = 'done'
        options.signal?.removeEventListener('abort', onAbort)
        rs?.destroy()
        try {
          stream.end()
          stream.close()
        } catch {
          // canal ja fechado
        }
        if (!needsCleanup || res.ok) {
          resolve(res)
          return
        }
        void this.removeRemote(quotedTarget).then((removed) => {
          resolve(
            removed
              ? res
              : { ...res, error: `${res.error} ${t(locale, 'sftp.error.scpPartialRemote')}` },
          )
        })
      }

      const onAbort = (): void => {
        finish({ ok: false, error: t(locale, 'sftp.error.cancelled'), cancelled: true })
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })

      const checkAck = (): { ok: true } | { ok: false; wait?: boolean; error?: string } => {
        if (buf.length === 0) return { ok: false, wait: true }
        const code = buf[0]
        if (code === 0) {
          buf = buf.subarray(1)
          return { ok: true }
        }
        if (code === 1 || code === 2) {
          const nl = buf.indexOf(0x0a, 1)
          if (nl === -1) return { ok: false, wait: true }
          const msg = buf.subarray(1, nl).toString('utf8')
          return { ok: false, error: translateScpServerError(msg, locale) }
        }
        return { ok: false, error: t(locale, 'sftp.error.scpFailed') }
      }

      stream.on('data', (chunk: Buffer) => {
        if (settled) return
        buf = Buffer.concat([buf, chunk])

        if (step === 'init') {
          const ack = checkAck()
          if (!ack.ok) {
            if (!ack.wait)
              finish({ ok: false, error: ack.error ?? t(locale, 'sftp.error.scpFailed') })
            return
          }
          step = 'header'
          stream.write(`C${mode} ${total} ${baseName}\n`)
          return
        }

        if (step === 'header') {
          const ack = checkAck()
          if (!ack.ok) {
            if (!ack.wait)
              finish({ ok: false, error: ack.error ?? t(locale, 'sftp.error.scpFailed') })
            return
          }
          step = 'sending'
          remoteFileCreated = true
          options.onProgress?.(0, total)
          const reader = fs.createReadStream(options.localPath)
          rs = reader
          reader.on('data', (dataChunk: Buffer | string) => {
            if (settled) return
            const bytes = typeof dataChunk === 'string' ? Buffer.from(dataChunk) : dataChunk
            const flushed = stream.write(bytes, (err?: Error | null) => {
              if (settled || err) return
              transferred += bytes.length
              const now = Date.now()
              if (now - lastEmit >= intervalMs) {
                lastEmit = now
                options.onProgress?.(transferred, total)
              }
            })
            if (!flushed) {
              // Rede mais lenta que o disco: espera o canal esvaziar antes de ler mais.
              reader.pause()
              stream.once('drain', () => reader.resume())
            }
          })
          reader.on('error', () => finish({ ok: false, error: t(locale, 'sftp.error.localRead') }))
          reader.on('end', () => {
            if (settled) return
            step = 'eof'
            stream.write('\0')
          })
          return
        }

        if (step === 'eof') {
          const ack = checkAck()
          if (!ack.ok) {
            if (!ack.wait)
              finish({ ok: false, error: ack.error ?? t(locale, 'sftp.error.scpFailed') })
            return
          }
          options.onProgress?.(total, total)
          finish({ ok: true, total })
        }
      })

      stream.on('error', () => finish({ ok: false, error: t(locale, 'sftp.error.scpFailed') }))
      stream.on('close', () => {
        if (!settled) {
          finish({ ok: false, error: t(locale, 'sftp.error.scpFailed') })
        }
      })
    })
  }

  async download(options: ScpTransferOptions): Promise<ScpResult> {
    const locale = this.locale()
    if (options.signal?.aborted) {
      return { ok: false, error: t(locale, 'sftp.error.cancelled'), cancelled: true }
    }

    const quotedTarget = quotePosixShellArg(options.remotePath)
    if (!quotedTarget) {
      return { ok: false, error: t(locale, 'sftp.validation.remotePathRequired') }
    }

    let stream: ClientChannel
    try {
      stream = await this.session.exec(`scp -f ${quotedTarget}`)
    } catch (err) {
      const msg = (err as Error | null)?.message
      return {
        ok: false,
        error:
          msg === 'NOT_CONNECTED'
            ? t(locale, 'sftp.error.notConnected')
            : t(locale, 'sftp.error.scpFailed'),
      }
    }

    return this.runDownloadProtocol(stream, options, locale)
  }

  private runDownloadProtocol(
    stream: ClientChannel,
    options: ScpTransferOptions,
    locale: Locale,
  ): Promise<ScpResult> {
    const intervalMs = options.progressIntervalMs ?? 100

    return new Promise((resolve) => {
      let step: 'header' | 'data' | 'eof' | 'done' = 'header'
      let settled = false
      let buf = Buffer.alloc(0)
      let ws: fs.WriteStream | null = null
      let total = 0
      let remaining = 0
      let transferred = 0
      let lastEmit = Date.now()

      const finish = async (res: ScpResult): Promise<void> => {
        if (settled) return
        settled = true
        step = 'done'
        options.signal?.removeEventListener('abort', onAbort)
        try {
          stream.end()
          stream.close()
        } catch {
          // canal ja fechado
        }
        if (ws) {
          if (res.ok) {
            await new Promise<void>((r) => ws?.end(r))
          } else {
            await closeWriteStream(ws)
            await fs.promises.unlink(options.localPath).catch(() => undefined)
          }
        }
        resolve(res)
      }

      const onAbort = (): void => {
        void finish({ ok: false, error: t(locale, 'sftp.error.cancelled'), cancelled: true })
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })

      stream.write('\0')

      stream.on('data', (chunk: Buffer) => {
        if (settled) return
        buf = Buffer.concat([buf, chunk])

        while (!settled) {
          if (step === 'header') {
            if (buf.length === 0) return
            if (buf[0] === 1 || buf[0] === 2) {
              const nl = buf.indexOf(0x0a, 1)
              if (nl === -1) return
              const msg = buf.subarray(1, nl).toString('utf8')
              void finish({ ok: false, error: translateScpServerError(msg, locale) })
              return
            }

            const nl = buf.indexOf(0x0a)
            if (nl === -1) return
            const line = buf.subarray(0, nl).toString('utf8')
            buf = buf.subarray(nl + 1)

            const match = /^C([0-7]{4})\s+(\d+)\s+(.+)$/.exec(line)
            if (!match || !match[2] || !match[3]) {
              void finish({ ok: false, error: t(locale, 'sftp.error.scpFailed') })
              return
            }
            const size = Number(match[2])
            const remoteName = match[3]
            if (
              !Number.isSafeInteger(size) ||
              size < 0 ||
              !validateScpDownloadFilename(remoteName)
            ) {
              void finish({ ok: false, error: t(locale, 'sftp.error.scpInvalidFilename') })
              return
            }

            total = size
            remaining = size
            ws = fs.createWriteStream(options.localPath)
            ws.on('error', () => {
              void finish({ ok: false, error: t(locale, 'sftp.error.localWrite') })
            })
            options.onProgress?.(0, total)
            step = remaining === 0 ? 'eof' : 'data'
            stream.write('\0')
            continue
          }

          if (step === 'data') {
            if (buf.length === 0) return
            const take = Math.min(remaining, buf.length)
            ws?.write(buf.subarray(0, take))
            buf = buf.subarray(take)
            remaining -= take
            transferred += take
            const now = Date.now()
            if (now - lastEmit >= intervalMs) {
              lastEmit = now
              options.onProgress?.(transferred, total)
            }
            if (remaining === 0) {
              step = 'eof'
            }
            continue
          }

          if (step === 'eof') {
            if (buf.length === 0) return
            if (buf[0] !== 0) {
              void finish({ ok: false, error: t(locale, 'sftp.error.scpFailed') })
              return
            }
            stream.write('\0')
            options.onProgress?.(total, total)
            void finish({ ok: true, total })
            return
          }
        }
      })

      stream.on('error', () => void finish({ ok: false, error: t(locale, 'sftp.error.scpFailed') }))
      stream.on('close', () => {
        if (!settled) {
          void finish({ ok: false, error: t(locale, 'sftp.error.scpFailed') })
        }
      })
    })
  }
}
