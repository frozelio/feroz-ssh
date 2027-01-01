import type { SFTPWrapper, Stats } from 'ssh2'
import { partPath } from './staging'

const REPLY_TIMEOUT_MS = 10_000
const SFTP_NO_SUCH_FILE = 2

const watched = new WeakSet<SFTPWrapper>()
const closed = new WeakSet<SFTPWrapper>()

/** O `close` do canal acontece uma vez so: precisa ser anotado antes de alguem depender dele. */
export function watchClose(sftp: SFTPWrapper): void {
  if (watched.has(sftp)) return
  watched.add(sftp)
  sftp.once('close', () => closed.add(sftp))
}

/**
 * Chama uma operacao SFTP sem ficar presa: depois que o canal fecha, o ssh2 pode nunca chamar o
 * callback.
 */
export function sftpCall<T>(
  sftp: SFTPWrapper,
  start: (done: (err: Error | null | undefined, value?: T) => void) => void,
): Promise<T> {
  watchClose(sftp)
  if (closed.has(sftp)) return Promise.reject(new Error('NOT_CONNECTED'))
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (err: Error | null | undefined, value?: T): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      sftp.removeListener('close', onClose)
      if (err) reject(err)
      else resolve(value as T)
    }
    const onClose = (): void => finish(new Error('NOT_CONNECTED'))
    const timer = setTimeout(() => finish(new Error('SFTP_TIMEOUT')), REPLY_TIMEOUT_MS)
    sftp.once('close', onClose)
    try {
      start(finish)
    } catch (err) {
      finish(err as Error)
    }
  })
}

export function closeRemote(sftp: SFTPWrapper, handle: Buffer): Promise<void> {
  return sftpCall<void>(sftp, (done) => sftp.close(handle, done))
}

/** A troca falhou e o arquivo antigo ficou so com o nome de reserva. */
export class ReplaceFailedError extends Error {
  constructor(
    readonly backupPath: string,
    readonly tempPath: string,
  ) {
    super('REPLACE_FAILED')
  }
}

export interface RemoteStage {
  handle: Buffer
  commit(): Promise<void>
  discard(): Promise<void>
}

const rename = (sftp: SFTPWrapper, from: string, to: string): Promise<void> =>
  sftpCall<void>(sftp, (done) => sftp.rename(from, to, done))

const unlink = (sftp: SFTPWrapper, target: string): Promise<void> =>
  sftpCall<void>(sftp, (done) => sftp.unlink(target, done)).catch(() => undefined)

const open = (sftp: SFTPWrapper, target: string, flags: 'r+' | 'wx'): Promise<Buffer> =>
  sftpCall<Buffer>(sftp, (done) => sftp.open(target, flags, done))

async function lstatIfExists(sftp: SFTPWrapper, target: string): Promise<Stats | null> {
  try {
    return await sftpCall<Stats>(sftp, (done) => sftp.lstat(target, done))
  } catch (err) {
    if ((err as { code?: number }).code === SFTP_NO_SUCH_FILE) return null
    throw err
  }
}

/** Descobre o arquivo que sera trocado e as permissoes dele (`undefined` se ainda nao existe). */
async function resolveTarget(
  sftp: SFTPWrapper,
  remotePath: string,
): Promise<{ path: string; mode?: number }> {
  let stats = await lstatIfExists(sftp, remotePath)
  if (!stats) return { path: remotePath }

  let target = remotePath
  if (stats.isSymbolicLink()) {
    try {
      target = await sftpCall<string>(sftp, (done) => sftp.realpath(remotePath, done))
      stats = await sftpCall<Stats>(sftp, (done) => sftp.stat(target, done))
    } catch {
      return { path: remotePath } // atalho quebrado: nao ha conteudo a preservar
    }
  }
  if (stats.isDirectory()) throw new Error('IS_DIRECTORY')
  if (!stats.isFile()) throw new Error('NOT_A_FILE')
  // Trocar por renomeacao passaria por cima de um arquivo somente leitura
  await closeRemote(sftp, await open(sftp, target, 'r+'))
  return { path: target, mode: stats.mode & 0o7777 }
}

/** Renomeia por cima; sem a extensao da OpenSSH, guarda o antigo ate o novo estar no lugar. */
async function replace(
  sftp: SFTPWrapper,
  tempPath: string,
  finalPath: string,
  existed: boolean,
): Promise<void> {
  if (!existed) return rename(sftp, tempPath, finalPath)
  try {
    await sftpCall<void>(sftp, (done) => sftp.ext_openssh_rename(tempPath, finalPath, done))
    return
  } catch (err) {
    if (!/does not support/i.test((err as Error).message)) throw err
  }

  const backupPath = partPath(finalPath)
  await rename(sftp, finalPath, backupPath)
  try {
    await rename(sftp, tempPath, finalPath)
  } catch (err) {
    await rename(sftp, backupPath, finalPath).catch(() => {
      throw new ReplaceFailedError(backupPath, tempPath)
    })
    throw err
  }
  await unlink(sftp, backupPath)
}

/** Abre um temporario ao lado do destino. O destino so muda no `commit`. */
export async function stageRemoteFile(sftp: SFTPWrapper, remotePath: string): Promise<RemoteStage> {
  const target = await resolveTarget(sftp, remotePath)
  const tempPath = partPath(target.path)
  const handle = await open(sftp, tempPath, 'wx')
  const { mode } = target
  if (mode !== undefined) {
    // Antes de gravar: um arquivo restrito nao pode ficar legivel enquanto sobe
    await sftpCall<void>(sftp, (done) => sftp.fchmod(handle, mode, done)).catch(() => undefined)
  }

  let keepTemp = false
  return {
    handle,
    commit: async () => {
      await closeRemote(sftp, handle)
      try {
        await replace(sftp, tempPath, target.path, mode !== undefined)
      } catch (err) {
        keepTemp = err instanceof ReplaceFailedError
        throw err
      }
    },
    discard: async () => {
      await closeRemote(sftp, handle).catch(() => undefined)
      if (!keepTemp) await unlink(sftp, tempPath)
    },
  }
}
