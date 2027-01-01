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

async function openConnectedSession(port: number, locale: Locale = 'pt-BR'): Promise<SshSession> {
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
    expect(execSpy).toHaveBeenCalledWith(
      expect.stringMatching(
        /^scp -t '\/tricky'\\''file; \$\(echo pwned\)\.txt\.[0-9a-f]{8}\.part'$/,
      ),
    )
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

  describe('envio (T43)', () => {
    /** Canal falso: o write so "esvazia" quando o teste chama flush(), como numa rede lenta. */
    function fakeUploadChannel() {
      const ch = new EventEmitter() as EventEmitter & Record<string, unknown>
      const pending: Array<{ size: number; cb?: () => void }> = []
      let written = 0
      let flushedBytes = 0
      ch.write = (chunk: Buffer | string, cb?: () => void): boolean => {
        const size = Buffer.byteLength(chunk)
        written += size
        pending.push({ size, cb })
        return false
      }
      ch.end = () => undefined
      ch.close = () => undefined
      return {
        ch: ch as unknown as ClientChannel,
        flush: () => {
          const items = pending.splice(0)
          for (const it of items) {
            flushedBytes += it.size
            it.cb?.()
          }
          ch.emit('drain')
        },
        written: () => written,
        flushed: () => flushedBytes,
        emit: (data: Buffer) => ch.emit('data', data),
      }
    }

    /** Resposta de um servidor com shell aos comandos auxiliares (checagem e troca). */
    function shellReply(): ClientChannel {
      const ch = new EventEmitter()
      setTimeout(() => {
        ch.emit('data', Buffer.from('feroz-ok\n'))
        ch.emit('close', 0)
      }, 1)
      return ch as unknown as ClientChannel
    }

    const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms))

    it('espera o canal esvaziar antes de ler mais e conta so o que o canal aceitou', async () => {
      const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-bp-'))
      tempDirs.push(dir)
      const file = path.join(dir, 'big.bin')
      const size = 2 * 1024 * 1024
      await fs.promises.writeFile(file, Buffer.alloc(size, 'B'))

      const fake = fakeUploadChannel()
      const session = {
        getLocale: () => 'pt-BR' as const,
        exec: async (cmd: string) => (cmd.startsWith('sh ') ? shellReply() : fake.ch),
      } as unknown as SshSession
      const progress: number[] = []
      const done = new ScpService(session).upload({
        localPath: file,
        remotePath: '/big.bin',
        progressIntervalMs: 0,
        onProgress: (n) => progress.push(n),
      })

      await tick()
      fake.emit(Buffer.from([0])) // servidor pronto
      await tick()
      fake.emit(Buffer.from([0])) // cabecalho aceito
      await tick(100)

      // Sem drain, so pode ter saido um bloco (64 KiB) alem do cabecalho, nao o arquivo todo
      expect(fake.written()).toBeLessThan(256 * 1024)
      // Nada foi aceito pelo canal ainda, entao a barra nao avanca
      expect(Math.max(...progress)).toBe(0)

      for (let i = 0; i < 200 && fake.written() < size; i += 1) {
        fake.flush()
        await tick(2)
      }
      fake.flush()
      await tick()
      fake.emit(Buffer.from([0])) // confirmacao final
      expect(await done).toEqual({ ok: true, total: size })
      expect(progress[progress.length - 1]).toBe(size)
    })

    it('cancelar apaga o arquivo parcial no servidor', async () => {
      const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-pr-'))
      const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-pl-'))
      tempDirs.push(remoteRoot, localRoot)
      const file = path.join(localRoot, 'big.bin')
      await fs.promises.writeFile(file, Buffer.alloc(16 * 1024 * 1024, 'P'))

      const server = await startTestServer({ sftpRoot: remoteRoot, disableSftp: true })
      servers.push(server)
      const session = await openConnectedSession(server.port)
      sessions.push(session)

      const controller = new AbortController()
      const res = await new ScpService(session).upload({
        localPath: file,
        remotePath: '/parcial.bin',
        signal: controller.signal,
        progressIntervalMs: 0,
        onProgress: (n) => {
          if (n > 0) controller.abort()
        },
      })
      expect(res).toEqual({ ok: false, error: 'Transferência cancelada.', cancelled: true })
      expect(fs.existsSync(path.join(remoteRoot, 'parcial.bin'))).toBe(false)
    })

    it('avisa quando nao da para apagar o arquivo parcial', async () => {
      const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-nr-'))
      tempDirs.push(dir)
      const file = path.join(dir, 'a.bin')
      await fs.promises.writeFile(file, Buffer.alloc(1024, 'A'))

      const fake = fakeUploadChannel()
      const session = {
        getLocale: () => 'en' as const,
        exec: async (cmd: string) => {
          if (cmd.startsWith('rm ')) throw new Error('unsupported')
          return cmd.startsWith('sh ') ? shellReply() : fake.ch
        },
      } as unknown as SshSession
      const controller = new AbortController()
      const done = new ScpService(session).upload({
        localPath: file,
        remotePath: '/a.bin',
        signal: controller.signal,
      })
      await tick()
      fake.emit(Buffer.from([0]))
      await tick()
      fake.emit(Buffer.from([0]))
      await tick()
      controller.abort()
      const res = await done
      expect(res.ok).toBe(false)
      expect(res).toMatchObject({ cancelled: true })
      expect((res as { error: string }).error).toContain('may be left incomplete')
    })

    it('nao trava quando o exec do rm nunca responde (prazo de 5 s)', async () => {
      try {
        const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-to-'))
        tempDirs.push(dir)
        const file = path.join(dir, 'a.bin')
        await fs.promises.writeFile(file, Buffer.alloc(1024, 'A'))
        const fake = fakeUploadChannel()
        const session = {
          getLocale: () => 'en' as const,
          exec: (cmd: string) =>
            cmd.startsWith('rm ')
              ? new Promise<ClientChannel>(() => undefined)
              : Promise.resolve(cmd.startsWith('sh ') ? shellReply() : fake.ch),
        } as unknown as SshSession
        const controller = new AbortController()
        const done = new ScpService(session).upload({
          localPath: file,
          remotePath: '/a.bin',
          signal: controller.signal,
        })
        await tick()
        fake.emit(Buffer.from([0]))
        await tick()
        fake.emit(Buffer.from([0]))
        await tick()
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        controller.abort()
        await vi.advanceTimersByTimeAsync(5001)
        const res = await done
        expect((res as { error: string }).error).toContain('may be left incomplete')
      } finally {
        vi.useRealTimers()
      }
    })

    it('falha antes de o servidor aceitar o cabecalho nao tenta apagar nada', async () => {
      const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-nh-'))
      tempDirs.push(dir)
      const file = path.join(dir, 'a.bin')
      await fs.promises.writeFile(file, 'x')
      const fake = fakeUploadChannel()
      const exec = vi.fn(async (cmd: string) => (cmd.startsWith('sh ') ? shellReply() : fake.ch))
      const session = { getLocale: () => 'en' as const, exec } as unknown as SshSession
      const done = new ScpService(session).upload({ localPath: file, remotePath: '/a.bin' })
      await tick()
      fake.emit(Buffer.from('\x01Permission denied\n'))
      const res = await done
      expect(res.ok).toBe(false)
      expect(exec.mock.calls.some(([cmd]) => cmd.startsWith('rm '))).toBe(false)
    })
  })
})
