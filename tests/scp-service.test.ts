import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ClientChannel } from 'ssh2'
import type { Locale } from '@shared/i18n'
import {
  ScpService,
  quotePosixShellArg,
  validateScpDownloadFilename,
} from '../src/main/ssh/scp-service'
import { SshSession } from '../src/main/ssh/ssh-session'
import { startTestServer, TEST_PASSWORD, TEST_USER, type TestServer } from './helpers/ssh-server'

async function openConnectedSession(
  port: number,
  locale: Locale = 'pt-BR',
): Promise<SshSession> {
  let resolveReady!: () => void
  let rejectReady!: (err: Error) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

  const session = new SshSession(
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
      onState: (state, info) => {
        if (state === 'connected') resolveReady()
        if (state === 'error') rejectReady(new Error(info?.message ?? 'ssh error'))
      },
    },
    { verifyHostKey: () => true, locale },
  )

  void session.connect()
  await ready
  return session
}

describe('ScpService', () => {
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

  it('envia e baixa arquivo via SCP com progresso mesmo com SFTP desabilitado', async () => {
    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-r-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-l-'))
    tempDirs.push(remoteRoot, localRoot)

    const payload = Buffer.alloc(128 * 1024, 'S')
    const localSrc = path.join(localRoot, 'src.bin')
    const localDst = path.join(localRoot, 'dst.bin')
    await fs.promises.writeFile(localSrc, payload)

    const server = await startTestServer({ sftpRoot: remoteRoot, disableSftp: true })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const scp = new ScpService(session)
    const upProgress: number[] = []
    const up = await scp.upload({
      localPath: localSrc,
      remotePath: '/via-scp.bin',
      progressIntervalMs: 0,
      onProgress: (transferred) => upProgress.push(transferred),
    })
    expect(up).toEqual({ ok: true, total: payload.length })
    expect(upProgress[upProgress.length - 1]).toBe(payload.length)

    const downProgress: number[] = []
    const down = await scp.download({
      localPath: localDst,
      remotePath: '/via-scp.bin',
      progressIntervalMs: 0,
      onProgress: (transferred) => downProgress.push(transferred),
    })
    expect(down).toEqual({ ok: true, total: payload.length })
    expect(downProgress[downProgress.length - 1]).toBe(payload.length)
    expect(Buffer.compare(await fs.promises.readFile(localDst), payload)).toBe(0)
  })

  it('cancela download SCP ativo via AbortSignal e remove arquivo parcial', async () => {
    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-can-r-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-can-l-'))
    tempDirs.push(remoteRoot, localRoot)

    const bigPayload = Buffer.alloc(2 * 1024 * 1024, 'C')
    await fs.promises.writeFile(path.join(remoteRoot, 'big.bin'), bigPayload)
    const localPartial = path.join(localRoot, 'partial.bin')

    const server = await startTestServer({ sftpRoot: remoteRoot, disableSftp: true })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const scp = new ScpService(session)
    const controller = new AbortController()
    const res = await scp.download({
      localPath: localPartial,
      remotePath: '/big.bin',
      signal: controller.signal,
      progressIntervalMs: 0,
      onProgress: (transferred) => {
        if (transferred > 0) controller.abort()
      },
    })

    expect(res).toEqual({
      ok: false,
      error: 'Transferência cancelada.',
      cancelled: true,
    })
    expect(fs.existsSync(localPartial)).toBe(false)
  })

  it('escapa nomes com aspas, ; e $() sem executar e rejeita quebras de linha', async () => {
    expect(quotePosixShellArg("/tmp/a'b; $(id)")).toBe("'/tmp/a'\\''b; $(id)'")
    expect(quotePosixShellArg('/tmp/a\nb')).toBeNull()
    expect(quotePosixShellArg('/tmp/a\rb')).toBeNull()
    expect(quotePosixShellArg('/tmp/a\0b')).toBeNull()

    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-sec-r-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-sec-l-'))
    tempDirs.push(remoteRoot, localRoot)

    const localFile = path.join(localRoot, 'plain.txt')
    await fs.promises.writeFile(localFile, 'seguro')

    const server = await startTestServer({ sftpRoot: remoteRoot, disableSftp: true })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const execSpy = vi.spyOn(session, 'exec')
    const scp = new ScpService(session)

    // Quebra de linha e recusada antes de chamar exec
    const bad = await scp.upload({ localPath: localFile, remotePath: '/bad\n;id' })
    expect(bad.ok).toBe(false)
    expect(execSpy).not.toHaveBeenCalled()

    // Aspas, ; e $() sao escapados em aspas simples POSIX
    const trickyName = "/tricky'file; $(echo pwned).txt"
    const ok = await scp.upload({ localPath: localFile, remotePath: trickyName })
    expect(ok).toEqual({ ok: true, total: 6 })
    expect(execSpy).toHaveBeenCalledWith(`scp -t '/tricky'\\''file; $(echo pwned).txt'`)
    expect(
      await fs.promises.readFile(path.join(remoteRoot, "tricky'file; $(echo pwned).txt"), 'utf8'),
    ).toBe('seguro')
  })

  it('rejeita nome malicioso retornado pelo servidor no download SCP', async () => {
    expect(validateScpDownloadFilename('ok.txt')).toBe(true)
    expect(validateScpDownloadFilename('..')).toBe(false)
    expect(validateScpDownloadFilename('a/b.txt')).toBe(false)
    expect(validateScpDownloadFilename('a\\b.txt')).toBe(false)
    expect(validateScpDownloadFilename('a\nb.txt')).toBe(false)

    const fakeStream = Object.assign(new EventEmitter(), {
      write: () => {
        queueMicrotask(() => {
          fakeStream.emit('data', Buffer.from('C0644 4 ../../evil.txt\n'))
        })
        return true
      },
      end: () => undefined,
      close: () => undefined,
    }) as unknown as ClientChannel

    const fakeSession = {
      getLocale: () => 'en' as const,
      exec: async () => fakeStream,
    } as unknown as SshSession

    const scp = new ScpService(fakeSession)
    const res = await scp.download({ localPath: 'unused.txt', remotePath: '/ok.txt' })
    expect(res).toEqual({
      ok: false,
      error: 'Invalid filename returned by the server.',
    })
  })
})
