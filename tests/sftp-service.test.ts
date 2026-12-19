import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Locale } from '@shared/i18n'
import { SftpService } from '../src/main/ssh/sftp-service'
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

describe('SftpService', () => {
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

  it('abre canal SFTP de forma lazy e executa list, mkdir, stat, rename, chmod e delete', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-sftp-svc-'))
    tempDirs.push(root)
    await fs.promises.writeFile(path.join(root, 'alpha.txt'), 'abc')

    const server = await startTestServer({ sftpRoot: root })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const openSpy = vi.spyOn(session, 'openSftp')
    const service = new SftpService(session)
    expect(openSpy).not.toHaveBeenCalled()

    const initialList = await service.list()
    expect(initialList).toMatchObject({ ok: true, path: '/' })
    expect(openSpy).toHaveBeenCalledTimes(1)

    expect(await service.mkdir('/docs')).toEqual({ ok: true })
    await fs.promises.writeFile(path.join(root, 'docs', 'note.txt'), 'hello')

    const docsList = await service.list('/docs')
    expect(docsList.ok).toBe(true)
    if (docsList.ok) {
      expect(docsList.path).toBe('/docs')
      expect(docsList.entries.map((e) => [e.name, e.kind, e.size])).toEqual([
        ['note.txt', 'file', 5],
      ])
    }

    const st = await service.stat('/docs/note.txt')
    expect(st.ok).toBe(true)
    if (st.ok) {
      expect(st.entry.name).toBe('note.txt')
      expect(st.entry.size).toBe(5)
    }

    expect(await service.rename('/docs/note.txt', '/docs/renamed.txt')).toEqual({ ok: true })
    expect(await service.chmod('/docs/renamed.txt', 0o644)).toEqual({ ok: true })

    // Reutilizou o mesmo canal SFTP em todas as chamadas
    expect(openSpy).toHaveBeenCalledTimes(1)

    // Delete arquivo sem informar isDir (detecta via stat) e depois pasta
    expect(await service.delete('/docs/renamed.txt')).toEqual({ ok: true })
    expect(await service.delete('/docs')).toEqual({ ok: true })

    const afterDelete = await service.stat('/docs')
    expect(afterDelete).toEqual({
      ok: false,
      error: 'Arquivo ou pasta não encontrado.',
    })

    service.dispose()
  })

  it('traduz erros em ingles e sinaliza sftpUnsupported quando servidor recusa SFTP', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-sftp-nosub-'))
    tempDirs.push(root)

    const server = await startTestServer({ sftpRoot: root, disableSftp: true })
    servers.push(server)
    const session = await openConnectedSession(server.port, 'en')
    sessions.push(session)

    const service = new SftpService(session)
    const res = await service.list('/')
    expect(res).toEqual({
      ok: false,
      error: 'The server does not support SFTP.',
      sftpUnsupported: true,
    })

    session.close()
    expect(await service.list('/')).toEqual({
      ok: false,
      error: 'The session is not connected.',
    })
  })
})
