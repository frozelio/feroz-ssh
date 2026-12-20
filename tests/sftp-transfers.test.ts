import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SftpTransferEvent } from '@shared/sftp'
import { ScpService } from '../src/main/ssh/scp-service'
import { SftpService } from '../src/main/ssh/sftp-service'
import { SftpTransferQueue } from '../src/main/ssh/sftp-transfers'
import { SshSession } from '../src/main/ssh/ssh-session'
import { startTestServer, TEST_PASSWORD, TEST_USER, type TestServer } from './helpers/ssh-server'

async function openConnectedSession(port: number): Promise<SshSession> {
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
    { verifyHostKey: () => true, locale: 'pt-BR' },
  )

  void session.connect()
  await ready
  return session
}

function waitForTerminalEvent(
  events: SftpTransferEvent[],
  transferId: string,
  check: () => void,
): Promise<SftpTransferEvent> {
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      const found = events.find(
        (e) =>
          e.transferId === transferId &&
          (e.state === 'done' || e.state === 'error' || e.state === 'cancelled'),
      )
      if (found) {
        clearInterval(timer)
        check()
        resolve(found)
      }
    }, 10)
  })
}

describe('SftpTransferQueue', () => {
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

  it('envia e baixa arquivos em fila, emitindo progresso e done', async () => {
    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-rem-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-loc-'))
    tempDirs.push(remoteRoot, localRoot)

    const payload = Buffer.alloc(128 * 1024, 'A')
    const localSrc = path.join(localRoot, 'src.bin')
    const localDst = path.join(localRoot, 'dst.bin')
    await fs.promises.writeFile(localSrc, payload)

    const server = await startTestServer({ sftpRoot: remoteRoot })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const sftpService = new SftpService(session)
    const events: SftpTransferEvent[] = []
    const queue = new SftpTransferQueue({
      sessionId: 'sess-1',
      sftpService,
      onEvent: (ev) => events.push(ev),
      progressIntervalMs: 50,
    })

    const up = queue.enqueue('upload', localSrc, '/uploaded.bin')
    const down = queue.enqueue('download', localDst, '/uploaded.bin')
    expect(up.ok && down.ok).toBe(true)
    if (!up.ok || !down.ok) return

    const downDone = await waitForTerminalEvent(events, down.transferId, () => undefined)
    expect(downDone.state).toBe('done')
    expect(downDone.transferred).toBe(payload.length)
    expect(downDone.total).toBe(payload.length)

    const downloaded = await fs.promises.readFile(localDst)
    expect(Buffer.compare(downloaded, payload)).toBe(0)

    const upStates = events.filter((e) => e.transferId === up.transferId).map((e) => e.state)
    expect(upStates[0]).toBe('queued')
    expect(upStates).toContain('active')
    expect(upStates[upStates.length - 1]).toBe('done')
  })

  it('cancela transferencia na fila e limpa arquivo parcial em transferencia ativa', async () => {
    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-cancel-r-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-cancel-l-'))
    tempDirs.push(remoteRoot, localRoot)

    // Arquivo grande para dar tempo de cancelar durante o stream
    const bigPayload = Buffer.alloc(4 * 1024 * 1024, 'B')
    const remoteBig = path.join(remoteRoot, 'big.bin')
    const localCancelActive = path.join(localRoot, 'partial.bin')
    const localCancelQueued = path.join(localRoot, 'queued.bin')
    await fs.promises.writeFile(remoteBig, bigPayload)

    const server = await startTestServer({ sftpRoot: remoteRoot })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const sftpService = new SftpService(session)
    const events: SftpTransferEvent[] = []
    let activeId = ''
    let cancelTriggered = false

    const queue = new SftpTransferQueue({
      sessionId: 'sess-2',
      sftpService,
      onEvent: (ev) => {
        events.push(ev)
        if (ev.transferId === activeId && ev.state === 'active' && !cancelTriggered) {
          cancelTriggered = true
          queue.cancel(activeId)
        }
      },
      progressIntervalMs: 0,
    })

    const first = queue.enqueue('download', localCancelActive, '/big.bin')
    const second = queue.enqueue('download', localCancelQueued, '/big.bin')
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    activeId = first.transferId

    // Cancela o segundo ainda na fila
    expect(queue.cancel(second.transferId)).toBe(true)

    const firstTerminal = await waitForTerminalEvent(events, first.transferId, () => undefined)
    expect(firstTerminal.state).toBe('cancelled')

    const secondTerminal = events.find(
      (e) => e.transferId === second.transferId && e.state === 'cancelled',
    )
    expect(secondTerminal).toBeDefined()

    // Arquivo parcial foi removido
    expect(fs.existsSync(localCancelActive)).toBe(false)
    expect(fs.existsSync(localCancelQueued)).toBe(false)
  })

  it('emite erro traduzido quando arquivo local ou remoto nao existe', async () => {
    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-err-r-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-err-l-'))
    tempDirs.push(remoteRoot, localRoot)

    const server = await startTestServer({ sftpRoot: remoteRoot })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const sftpService = new SftpService(session)
    const events: SftpTransferEvent[] = []
    const queue = new SftpTransferQueue({
      sessionId: 'sess-3',
      sftpService,
      onEvent: (ev) => events.push(ev),
    })

    const missingUp = queue.enqueue('upload', path.join(localRoot, 'nao-existe.txt'), '/x.txt')
    const missingDown = queue.enqueue(
      'download',
      path.join(localRoot, 'out.txt'),
      '/nao-existe.txt',
    )
    expect(missingUp.ok && missingDown.ok).toBe(true)
    if (!missingUp.ok || !missingDown.ok) return

    const upErr = await waitForTerminalEvent(events, missingUp.transferId, () => undefined)
    const downErr = await waitForTerminalEvent(events, missingDown.transferId, () => undefined)

    expect(upErr).toMatchObject({
      state: 'error',
      error: 'Não foi possível ler o arquivo local.',
    })
    expect(downErr).toMatchObject({
      state: 'error',
      error: 'Arquivo ou pasta não encontrado.',
    })
  })

  it('faz fallback automatico para SCP quando servidor recusa SFTP e respeita protocol explicito', async () => {
    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-fb-r-'))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-tr-fb-l-'))
    tempDirs.push(remoteRoot, localRoot)

    const payload = Buffer.from('fallback scp payload')
    const localSrc = path.join(localRoot, 'src.txt')
    const localDst = path.join(localRoot, 'dst.txt')
    await fs.promises.writeFile(localSrc, payload)

    const server = await startTestServer({ sftpRoot: remoteRoot, disableSftp: true })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)

    const events: SftpTransferEvent[] = []
    const queue = new SftpTransferQueue({
      sessionId: 'sess-fb',
      sftpService: new SftpService(session),
      scpService: new ScpService(session),
      onEvent: (ev) => events.push(ev),
    })

    // Sem protocol explicito: tenta SFTP, recebe recusa e cai automaticamente para SCP
    const autoUp = queue.enqueue('upload', localSrc, '/auto.txt')
    expect(autoUp.ok).toBe(true)
    if (!autoUp.ok) return
    const autoDone = await waitForTerminalEvent(events, autoUp.transferId, () => undefined)
    expect(autoDone).toMatchObject({ state: 'done', protocol: 'scp' })

    // Com protocol: 'scp' explicito
    const explicitScp = queue.enqueue('download', localDst, '/auto.txt', 'scp')
    expect(explicitScp).toMatchObject({ ok: true, protocol: 'scp' })
    if (!explicitScp.ok) return
    const scpDone = await waitForTerminalEvent(events, explicitScp.transferId, () => undefined)
    expect(scpDone).toMatchObject({ state: 'done', protocol: 'scp' })
    expect(await fs.promises.readFile(localDst, 'utf8')).toBe('fallback scp payload')

    // Com protocol: 'sftp' explicito: NAO faz fallback
    const explicitSftp = queue.enqueue('download', localDst, '/auto.txt', 'sftp')
    expect(explicitSftp.ok).toBe(true)
    if (!explicitSftp.ok) return
    const sftpErr = await waitForTerminalEvent(events, explicitSftp.transferId, () => undefined)
    expect(sftpErr).toMatchObject({
      state: 'error',
      protocol: 'sftp',
      error: 'O servidor não oferece suporte a SFTP.',
    })
  })

  async function setup(prefix: string) {
    const remoteRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), `feroz-${prefix}-r-`))
    const localRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), `feroz-${prefix}-l-`))
    tempDirs.push(remoteRoot, localRoot)
    const server = await startTestServer({ sftpRoot: remoteRoot })
    servers.push(server)
    const session = await openConnectedSession(server.port)
    sessions.push(session)
    const events: SftpTransferEvent[] = []
    const queue = new SftpTransferQueue({
      sessionId: prefix,
      sftpService: new SftpService(session),
      onEvent: (ev) => events.push(ev),
    })
    const run = async (direction: 'upload' | 'download', local: string, remote: string) => {
      const res = queue.enqueue(direction, local, remote)
      if (!res.ok) throw new Error('enqueue')
      return waitForTerminalEvent(events, res.transferId, () => undefined)
    }
    return { remoteRoot, localRoot, run }
  }

  it.each([0, 1, 32 * 1024, 3 * 1024 * 1024 + 17])(
    'mantem o conteudo de um arquivo de %i bytes nos dois sentidos',
    async (size) => {
      const { remoteRoot, localRoot, run } = await setup('tr-int')
      // Conteudo que muda a cada posicao: um bloco fora do lugar aparece na comparacao
      const payload = Buffer.alloc(size)
      for (let i = 0; i + 4 <= size; i += 4) payload.writeUInt32LE(i, i)
      const source = path.join(localRoot, 'src.bin')
      const copy = path.join(localRoot, 'dst.bin')
      await fs.promises.writeFile(source, payload)

      expect((await run('upload', source, '/up.bin')).state).toBe('done')
      expect((await run('download', copy, '/up.bin')).state).toBe('done')

      const uploaded = await fs.promises.readFile(path.join(remoteRoot, 'up.bin'))
      expect(uploaded.equals(payload)).toBe(true)
      expect((await fs.promises.readFile(copy)).equals(payload)).toBe(true)
    },
    30_000,
  )

  it('nao apaga o destino que ja existia quando a origem falha', async () => {
    const { remoteRoot, localRoot, run } = await setup('tr-keep')
    const local = path.join(localRoot, 'keep.txt')
    const remote = path.join(remoteRoot, 'keep.txt')
    await fs.promises.writeFile(local, 'local')
    await fs.promises.writeFile(remote, 'remoto')

    expect((await run('download', local, '/nao-existe.txt')).state).toBe('error')
    expect((await run('upload', path.join(localRoot, 'nada'), '/keep.txt')).state).toBe('error')

    expect(await fs.promises.readFile(local, 'utf8')).toBe('local')
    expect(await fs.promises.readFile(remote, 'utf8')).toBe('remoto')
  })
})
