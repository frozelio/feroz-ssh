import { afterEach, describe, expect, it } from 'vitest'
import { Client } from 'ssh2'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startTestServer, TEST_PASSWORD, TEST_USER, type TestServer } from './helpers/ssh-server'

function connectClient(port: number): Promise<Client> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    client.on('ready', () => resolve(client))
    client.on('error', reject)
    client.connect({
      host: '127.0.0.1',
      port,
      username: TEST_USER,
      password: TEST_PASSWORD,
    })
  })
}

describe('test ssh-server sftpRoot', () => {
  const servers: TestServer[] = []
  const tempDirs: string[] = []

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()))
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.promises.rm(dir, { recursive: true, force: true })),
    )
  })

  it('atende operacoes SFTP sobre pasta temporaria e bloqueia escape de caminho', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-sftp-srv-'))
    tempDirs.push(root)
    const server = await startTestServer({ sftpRoot: root })
    servers.push(server)

    const client = await connectClient(server.port)
    try {
      const sftp = await new Promise<import('ssh2').SFTPWrapper>((resolve, reject) => {
        client.sftp((err, wrapper) => (err ? reject(err) : resolve(wrapper)))
      })

      await new Promise<void>((resolve, reject) =>
        sftp.mkdir('/sub', (err) => (err ? reject(err) : resolve())),
      )
      await new Promise<void>((resolve, reject) =>
        sftp.writeFile('/sub/hello.txt', 'ola sftp', (err) => (err ? reject(err) : resolve())),
      )

      const content = await new Promise<Buffer>((resolve, reject) =>
        sftp.readFile('/sub/hello.txt', (err, data) => (err ? reject(err) : resolve(data))),
      )
      expect(content.toString('utf8')).toBe('ola sftp')

      const entries = await new Promise<import('ssh2').FileEntryWithStats[]>((resolve, reject) =>
        sftp.readdir('/sub', (err, list) => (err ? reject(err) : resolve(list))),
      )
      expect(entries.map((e) => e.filename)).toEqual(['hello.txt'])

      await new Promise<void>((resolve, reject) =>
        sftp.rename('/sub/hello.txt', '/sub/renamed.txt', (err) => (err ? reject(err) : resolve())),
      )
      const st = await new Promise<import('ssh2').Stats>((resolve, reject) =>
        sftp.stat('/sub/renamed.txt', (err, stats) => (err ? reject(err) : resolve(stats))),
      )
      expect(st.size).toBe(8)

      await expect(
        new Promise<void>((resolve, reject) =>
          sftp.stat('/../../outside.txt', (err) => (err ? reject(err) : resolve())),
        ),
      ).rejects.toThrow()

      await new Promise<void>((resolve, reject) =>
        sftp.unlink('/sub/renamed.txt', (err) => (err ? reject(err) : resolve())),
      )
      await new Promise<void>((resolve, reject) =>
        sftp.rmdir('/sub', (err) => (err ? reject(err) : resolve())),
      )
    } finally {
      client.end()
    }
  })

  it('recusa SFTP quando disableSftp esta ligado e responde SCP -t/-f', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-scp-srv-'))
    tempDirs.push(root)
    const server = await startTestServer({ sftpRoot: root, disableSftp: true })
    servers.push(server)

    const client = await connectClient(server.port)
    try {
      await expect(
        new Promise((resolve, reject) => {
          client.sftp((err, wrapper) => (err ? reject(err) : resolve(wrapper)))
        }),
      ).rejects.toThrow()

      // Upload via SCP sink (-t)
      await new Promise<void>((resolve, reject) => {
        client.exec("scp -t '/upload.txt'", (err, stream) => {
          if (err) return reject(err)
          let step = 0
          const payload = Buffer.from('conteudo scp')
          stream.on('data', (chunk: Buffer) => {
            if (chunk[0] !== 0) return reject(new Error(`unexpected byte ${chunk[0]}`))
            if (step === 0) {
              step = 1
              stream.write(`C0644 ${payload.length} upload.txt\n`)
            } else if (step === 1) {
              step = 2
              stream.write(payload)
              stream.write('\0')
            } else if (step === 2) {
              resolve()
            }
          })
          stream.on('error', reject)
        })
      })

      expect(await fs.promises.readFile(path.join(root, 'upload.txt'), 'utf8')).toBe('conteudo scp')

      // Download via SCP source (-f)
      const downloaded = await new Promise<string>((resolve, reject) => {
        client.exec("scp -f '/upload.txt'", (err, stream) => {
          if (err) return reject(err)
          let stage: 'header' | 'body' = 'header'
          let buf = Buffer.alloc(0)
          let expected = 0
          let collected = Buffer.alloc(0)

          stream.write('\0')
          stream.on('data', (chunk: Buffer) => {
            buf = Buffer.concat([buf, chunk])
            if (stage === 'header') {
              const nl = buf.indexOf(0x0a)
              if (nl === -1) return
              const header = buf.subarray(0, nl).toString('utf8')
              buf = buf.subarray(nl + 1)
              const m = /^C[0-7]{4}\s+(\d+)\s+/.exec(header)
              if (!m) return reject(new Error(`bad header: ${header}`))
              expected = Number(m[1])
              stage = 'body'
              stream.write('\0')
            }
            if (stage === 'body' && buf.length >= expected + 1) {
              collected = buf.subarray(0, expected)
              stream.write('\0')
              resolve(collected.toString('utf8'))
            }
          })
          stream.on('error', reject)
        })
      })
      expect(downloaded).toBe('conteudo scp')
    } finally {
      client.end()
    }
  })
})
