import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FileTransferProtocol, SftpTransferDirection, SftpTransferEvent } from '@shared/sftp'
import { ScpService } from '../src/main/ssh/scp-service'
import { SftpService } from '../src/main/ssh/sftp-service'
import { findUploadConflicts } from '../src/renderer/src/sftp'
import { SftpTransferQueue } from '../src/main/ssh/sftp-transfers'
import { SshSession } from '../src/main/ssh/ssh-session'
import { stageRemoteFile } from '../src/main/ssh/sftp-staging'
import { startTestServer, TEST_PASSWORD, TEST_USER, type TestServer } from './helpers/ssh-server'

const NEW_CONTENT = Buffer.alloc(8 * 1024 * 1024, 'N')
const OLD_CONTENT = 'conteudo antigo que nao pode sumir'

const servers: TestServer[] = []
const sessions: SshSession[] = []
const tempDirs: string[] = []

afterEach(async () => {
  for (const session of sessions.splice(0)) session.close()
  await Promise.all(servers.splice(0).map((s) => s.stop()))
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.promises.rm(dir, { recursive: true, force: true })),
  )
})

async function connect(port: number): Promise<SshSession> {
  return new Promise((resolve, reject) => {
    const session: SshSession = new SshSession(
      {
        host: '127.0.0.1',
        port,
        username: TEST_USER,
        auth: { method: 'password', password: TEST_PASSWORD },
        cols: 80,
        rows: 24,
      },
      {
        onData: () => undefined,
        onState: (state) => {
          if (state === 'connected') resolve(session)
          if (state === 'error') reject(new Error('ssh error'))
        },
      },
      { verifyHostKey: () => true, locale: 'pt-BR' },
    )
    sessions.push(session)
    void session.connect()
  })
}

/** Prepara origem nova e destino antigo, e interrompe a transferencia no primeiro progresso. */
async function interrupted(
  protocol: FileTransferProtocol,
  direction: SftpTransferDirection,
  how: 'cancel' | 'drop',
) {
  const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-safe-r-'))
  const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-safe-l-'))
  tempDirs.push(remoteRoot, localRoot)
  const local = path.join(localRoot, 'file.bin')
  const remote = path.join(remoteRoot, 'file.bin')
  const target = direction === 'upload' ? remote : local
  await fs.promises.writeFile(direction === 'upload' ? local : remote, NEW_CONTENT)
  await fs.promises.writeFile(target, OLD_CONTENT)

  const server = await startTestServer({ sftpRoot: remoteRoot })
  servers.push(server)
  const session = await connect(server.port)

  let interrupt: (() => void) | undefined
  const end = new Promise<SftpTransferEvent>((resolve) => {
    const queue = new SftpTransferQueue({
      sessionId: 's',
      sftpService: new SftpService(session),
      scpService: new ScpService(session),
      progressIntervalMs: 0,
      onEvent: (ev) => {
        if (ev.state === 'active' && ev.transferred > 0) {
          interrupt?.()
          interrupt = undefined
        }
        if (ev.state === 'done' || ev.state === 'error' || ev.state === 'cancelled') resolve(ev)
      },
    })
    const res = queue.enqueue(direction, local, '/file.bin', protocol)
    if (!res.ok) throw new Error('enqueue')
    interrupt = how === 'cancel' ? () => queue.cancel(res.transferId) : () => server.dropClients()
  })

  const event = await end
  await new Promise((r) => setTimeout(r, 200))
  const dir = direction === 'upload' ? remoteRoot : localRoot
  return { event, target, files: await fs.promises.readdir(dir) }
}

describe.each(['sftp', 'scp'] as const)('%s nao perde o destino que ja existia', (protocol) => {
  describe.each(['upload', 'download'] as const)('%s', (direction) => {
    it('ao cancelar: mantem o antigo e nao deixa sobra', async () => {
      const { event, target, files } = await interrupted(protocol, direction, 'cancel')
      expect(event.state).toBe('cancelled')
      expect(await fs.promises.readFile(target, 'utf8')).toBe(OLD_CONTENT)
      expect(files).toEqual(['file.bin'])
    })

    it('quando a conexao cai: mantem o antigo', async () => {
      const { event, target } = await interrupted(protocol, direction, 'drop')
      expect(event.state).toBe('error')
      expect(await fs.promises.readFile(target, 'utf8')).toBe(OLD_CONTENT)
    })
  })
})

const posix = process.platform !== 'win32'

async function complete(
  protocol: FileTransferProtocol,
  direction: SftpTransferDirection,
  prepare: (target: string, dir: string) => Promise<void>,
  noShell = false,
) {
  const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-swap-r-'))
  const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-swap-l-'))
  tempDirs.push(remoteRoot, localRoot)
  const local = path.join(localRoot, 'file.txt')
  const remote = path.join(remoteRoot, 'file.txt')
  await fs.promises.writeFile(direction === 'upload' ? local : remote, 'novo')
  const dir = direction === 'upload' ? remoteRoot : localRoot
  const target = direction === 'upload' ? remote : local
  await prepare(target, dir)

  const server = await startTestServer({ sftpRoot: remoteRoot, noShell })
  servers.push(server)
  const session = await connect(server.port)
  const event = await new Promise<SftpTransferEvent>((resolve) => {
    const queue = new SftpTransferQueue({
      sessionId: 's',
      sftpService: new SftpService(session),
      scpService: new ScpService(session),
      onEvent: (ev) => {
        if (ev.state === 'done' || ev.state === 'error') resolve(ev)
      },
    })
    queue.enqueue(direction, local, '/file.txt', protocol)
  })
  return { event, target, dir }
}

describe.each(['sftp', 'scp'] as const)('%s ao substituir', (protocol) => {
  describe.each(['upload', 'download'] as const)('%s', (direction) => {
    it.skipIf(!posix)('mantem as permissoes do arquivo que ja existia', async () => {
      const { event, target, dir } = await complete(protocol, direction, async (file) => {
        await fs.promises.writeFile(file, 'antigo')
        await fs.promises.chmod(file, 0o640)
      })
      expect(event.state).toBe('done')
      expect(await fs.promises.readFile(target, 'utf8')).toBe('novo')
      expect((await fs.promises.stat(target)).mode & 0o777).toBe(0o640)
      expect(await fs.promises.readdir(dir)).toEqual(['file.txt'])
    })

    it.skipIf(!posix)('grava no arquivo apontado e mantem o atalho', async () => {
      const { event, target, dir } = await complete(protocol, direction, async (file, folder) => {
        await fs.promises.writeFile(path.join(folder, 'real.txt'), 'antigo')
        await fs.promises.symlink(path.join(folder, 'real.txt'), file)
      })
      expect(event.state).toBe('done')
      expect((await fs.promises.lstat(target)).isSymbolicLink()).toBe(true)
      expect(await fs.promises.readFile(path.join(dir, 'real.txt'), 'utf8')).toBe('novo')
    })

    it.skipIf(!posix || process.getuid?.() === 0)('recusa arquivo somente leitura', async () => {
      const { event, target } = await complete(protocol, direction, async (file) => {
        await fs.promises.writeFile(file, 'antigo', { mode: 0o400 })
      })
      expect(event.state).toBe('error')
      expect(await fs.promises.readFile(target, 'utf8')).toBe('antigo')
    })
  })
})

it('SCP sem shell no servidor envia direto para o destino', async () => {
  const { event, target, dir } = await complete('scp', 'upload', async () => undefined, true)
  expect(event.state).toBe('done')
  expect(await fs.promises.readFile(target, 'utf8')).toBe('novo')
  expect(await fs.promises.readdir(dir)).toEqual(['file.txt'])
})

it('usa a renomeacao da OpenSSH quando o servidor oferece', async () => {
  const rename = vi.fn()
  const posixRename = vi.fn((_a: string, _b: string, done: () => void) => done())
  const ok = (...args: unknown[]): void => (args.at(-1) as (e?: Error) => void)()
  const sftp = {
    once: () => undefined,
    removeListener: () => undefined,
    lstat: (_p: string, done: (e: undefined, s: unknown) => void) =>
      done(undefined, {
        mode: 0o100644,
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => true,
      }),
    open: (_p: string, _f: string, done: (e: undefined, h: Buffer) => void) =>
      done(undefined, Buffer.alloc(4)),
    close: ok,
    fchmod: ok,
    unlink: ok,
    rename,
    ext_openssh_rename: posixRename,
  }
  const stage = await stageRemoteFile(sftp as never, '/file.txt')
  await stage.commit()
  expect(posixRename).toHaveBeenCalledWith(
    expect.stringMatching(/\.part$/),
    '/file.txt',
    expect.any(Function),
  )
  expect(rename).not.toHaveBeenCalled()
})

it('separa os envios que substituiriam algo no servidor', async () => {
  const answers: Record<string, boolean | null> = { '/novo': false, '/ja': true, '/?': null }
  const targets = Object.keys(answers).map((remotePath) => ({ localPath: remotePath, remotePath }))
  const res = await findUploadConflicts(targets, async (p) => answers[p] ?? null)
  expect(res.free.map((x) => x.remotePath)).toEqual(['/novo'])
  expect(res.taken.map((x) => x.remotePath)).toEqual(['/ja', '/?'])
  expect(res.unverified).toBe(true)
})

it('consulta de existencia em SFTP e SCP', async () => {
  const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-ex-'))
  tempDirs.push(remoteRoot)
  await fs.promises.writeFile(path.join(remoteRoot, 'ha.txt'), 'x')
  const server = await startTestServer({ sftpRoot: remoteRoot })
  servers.push(server)
  const session = await connect(server.port)
  const sftp = new SftpService(session)
  expect(await sftp.exists('/ha.txt')).toEqual({ ok: true, exists: true })
  expect(await sftp.exists('/nada.txt')).toEqual({ ok: true, exists: false })
  if (posix) {
    const scp = new ScpService(session)
    expect(await scp.exists('/ha.txt')).toBe(true)
    expect(await scp.exists('/nada.txt')).toBe(false)
  }
})
