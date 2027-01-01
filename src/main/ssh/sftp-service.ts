import path from 'node:path'
import type { SFTPWrapper } from 'ssh2'
import { t, type Locale } from '@shared/i18n'
import type {
  RemoteEntry,
  RemoteEntryKind,
  SftpListResult,
  SftpOpResult,
  SftpStatResult,
} from '@shared/sftp'
import type { SshSession } from './ssh-session'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000

function entryKindFromMode(mode: number, longname?: string): RemoteEntryKind {
  const fmt = mode & S_IFMT
  if (fmt === S_IFDIR) return 'dir'
  if (fmt === S_IFREG) return 'file'
  if (fmt === S_IFLNK) return 'symlink'
  if (longname && longname.length > 0) {
    if (longname[0] === 'd') return 'dir'
    if (longname[0] === 'l') return 'symlink'
    if (longname[0] === '-') return 'file'
  }
  return 'other'
}

function joinPosix(dir: string, name: string): string {
  if (dir === '/' || dir === '') return `/${name}`
  return `${dir.replace(/\/+$/, '')}/${name}`
}

export function translateSftpError(
  err: unknown,
  locale: Locale,
): { error: string; sftpUnsupported?: boolean } {
  const e = err as { code?: number | string; message?: string } | null
  const message = typeof e?.message === 'string' ? e.message : ''

  if (message === 'NOT_CONNECTED') {
    return { error: t(locale, 'sftp.error.notConnected') }
  }
  if (
    message === 'SFTP_UNSUPPORTED' ||
    e?.code === 8 ||
    /Unable to (open|start) SFTP|SFTP subsystem|Channel open failure|Administratively prohibited/i.test(
      message,
    )
  ) {
    return { error: t(locale, 'sftp.error.unsupported'), sftpUnsupported: true }
  }
  if (e?.code === 2 || e?.code === 'ENOENT') {
    return { error: t(locale, 'sftp.error.notFound') }
  }
  if (e?.code === 3 || e?.code === 'EACCES' || e?.code === 'EPERM') {
    return { error: t(locale, 'sftp.error.permissionDenied') }
  }
  if (/not empty|ENOTEMPTY/i.test(message)) {
    return { error: t(locale, 'sftp.error.notEmpty') }
  }
  if (/already exists|EEXIST/i.test(message)) {
    return { error: t(locale, 'sftp.error.alreadyExists') }
  }
  if (/not a directory|ENOTDIR/i.test(message)) {
    return { error: t(locale, 'sftp.error.notDirectory') }
  }
  if (/is a directory|EISDIR/i.test(message)) {
    return { error: t(locale, 'sftp.error.isDirectory') }
  }
  return { error: t(locale, 'sftp.error.generic') }
}

/** Servico SFTP acoplado a uma SshSession, com abertura lazy do canal SFTP. */
export class SftpService {
  private sftp: SFTPWrapper | null = null
  private opening: Promise<SFTPWrapper> | null = null

  constructor(private readonly session: SshSession) {}

  private locale(): Locale {
    return this.session.getLocale()
  }

  async getSftp(): Promise<SFTPWrapper> {
    if (!this.session.isConnected) {
      throw new Error('NOT_CONNECTED')
    }
    if (this.sftp) return this.sftp
    if (this.opening) return this.opening

    const promise = this.session.openSftp().then((wrapper) => {
      this.sftp = wrapper
      this.opening = null
      const clear = (): void => {
        if (this.sftp === wrapper) this.sftp = null
      }
      wrapper.on('close', clear)
      wrapper.on('end', clear)
      wrapper.on('error', clear)
      return wrapper
    })

    this.opening = promise.catch((err) => {
      this.opening = null
      throw err
    })

    return this.opening
  }

  dispose(): void {
    const current = this.sftp
    this.sftp = null
    this.opening = null
    try {
      current?.end()
    } catch {
      // canal ja fechado
    }
  }

  async list(remotePath?: string): Promise<SftpListResult> {
    try {
      const sftp = await this.getSftp()
      const requested = remotePath && remotePath.length > 0 ? remotePath : '.'
      const resolvedPath = await new Promise<string>((resolve, reject) => {
        sftp.realpath(requested, (err, absPath) => (err ? reject(err) : resolve(absPath)))
      })
      const rawEntries = await new Promise<import('ssh2').FileEntryWithStats[]>(
        (resolve, reject) => {
          sftp.readdir(resolvedPath, (err, list) => (err ? reject(err) : resolve(list)))
        },
      )

      const entries: RemoteEntry[] = rawEntries
        .filter((item) => item.filename !== '.' && item.filename !== '..')
        .map((item) => {
          const mode = item.attrs.mode ?? 0
          return {
            name: item.filename,
            path: joinPosix(resolvedPath, item.filename),
            kind: entryKindFromMode(mode, item.longname),
            size: item.attrs.size ?? 0,
            mtime: (item.attrs.mtime ?? 0) * 1000,
            mode: mode & 0o7777,
          }
        })
        .sort((a, b) => {
          if (a.kind === 'dir' && b.kind !== 'dir') return -1
          if (a.kind !== 'dir' && b.kind === 'dir') return 1
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
        })

      return { ok: true, path: resolvedPath, entries }
    } catch (err) {
      return { ok: false, ...translateSftpError(err, this.locale()) }
    }
  }

  async stat(remotePath: string): Promise<SftpStatResult> {
    try {
      const sftp = await this.getSftp()
      const stats = await new Promise<import('ssh2').Stats>((resolve, reject) => {
        sftp.stat(remotePath, (err, st) => (err ? reject(err) : resolve(st)))
      })
      const mode = stats.mode ?? 0
      const name = path.posix.basename(remotePath) || '/'
      return {
        ok: true,
        entry: {
          name,
          path: remotePath,
          kind: entryKindFromMode(mode),
          size: stats.size ?? 0,
          mtime: (stats.mtime ?? 0) * 1000,
          mode: mode & 0o7777,
        },
      }
    } catch (err) {
      return { ok: false, ...translateSftpError(err, this.locale()) }
    }
  }

  /** Como o `stat`, mas "nao existe" e uma resposta, e um atalho quebrado conta como existente. */
  async exists(
    remotePath: string,
  ): Promise<
    { ok: true; exists: boolean } | { ok: false; error: string; sftpUnsupported?: boolean }
  > {
    try {
      const sftp = await this.getSftp()
      await new Promise((resolve, reject) => {
        sftp.lstat(remotePath, (err, st) => (err ? reject(err) : resolve(st)))
      })
      return { ok: true, exists: true }
    } catch (err) {
      if ((err as { code?: number }).code === 2) return { ok: true, exists: false }
      return { ok: false, ...translateSftpError(err, this.locale()) }
    }
  }

  async mkdir(remotePath: string): Promise<SftpOpResult> {
    try {
      const sftp = await this.getSftp()
      await new Promise<void>((resolve, reject) => {
        sftp.mkdir(remotePath, (err) => (err ? reject(err) : resolve()))
      })
      return { ok: true }
    } catch (err) {
      return { ok: false, ...translateSftpError(err, this.locale()) }
    }
  }

  async rename(oldPath: string, newPath: string): Promise<SftpOpResult> {
    try {
      const sftp = await this.getSftp()
      await new Promise<void>((resolve, reject) => {
        sftp.rename(oldPath, newPath, (err) => (err ? reject(err) : resolve()))
      })
      return { ok: true }
    } catch (err) {
      return { ok: false, ...translateSftpError(err, this.locale()) }
    }
  }

  async delete(remotePath: string, isDir?: boolean): Promise<SftpOpResult> {
    try {
      const sftp = await this.getSftp()
      let removeDir = isDir
      if (removeDir === undefined) {
        const st = await this.stat(remotePath)
        if (!st.ok) return st
        removeDir = st.entry.kind === 'dir'
      }
      await new Promise<void>((resolve, reject) => {
        if (removeDir) {
          sftp.rmdir(remotePath, (err) => (err ? reject(err) : resolve()))
        } else {
          sftp.unlink(remotePath, (err) => (err ? reject(err) : resolve()))
        }
      })
      return { ok: true }
    } catch (err) {
      return { ok: false, ...translateSftpError(err, this.locale()) }
    }
  }

  async chmod(remotePath: string, mode: number): Promise<SftpOpResult> {
    try {
      const sftp = await this.getSftp()
      await new Promise<void>((resolve, reject) => {
        sftp.chmod(remotePath, mode & 0o7777, (err) => (err ? reject(err) : resolve()))
      })
      return { ok: true }
    } catch (err) {
      return { ok: false, ...translateSftpError(err, this.locale()) }
    }
  }
}
