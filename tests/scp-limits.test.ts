import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ClientChannel } from 'ssh2'
import { ScpService, type ScpResult } from '../src/main/ssh/scp-service'
import type { SshSession } from '../src/main/ssh/ssh-session'

const CHUNK = Buffer.alloc(1024, 'x')

/**
 * Servidor hostil: depois de cada mensagem do cliente, manda `start` e continua mandando blocos sem
 * quebra de linha. `sent` conta quanto o cliente aceitou receber antes de desistir.
 */
function hostileChannel(start: string) {
  const ch = new EventEmitter()
  let closed = false
  let started = false
  let sent = 0
  const flood = (): void => {
    ch.emit('data', Buffer.from(start))
    // Teto so para o teste terminar quando nao ha limite
    while (!closed && sent < 256 * 1024) {
      sent += CHUNK.length
      ch.emit('data', CHUNK)
    }
    if (!closed) ch.emit('close')
  }
  Object.assign(ch, {
    write: () => {
      if (!started) setTimeout(flood, 1)
      started = true
      return true
    },
    end: () => undefined,
    close: () => {
      closed = true
    },
  })
  return {
    ch: ch as unknown as ClientChannel,
    sent: () => sent,
    trigger: () => setTimeout(flood, 1),
  }
}

function serviceFor(channel: ClientChannel): ScpService {
  return new ScpService({
    getLocale: () => 'en' as const,
    exec: async (cmd: string) => {
      // Servidor sem shell: o envio vai direto para o protocolo SCP
      if (cmd.startsWith('sh ')) throw new Error('no shell')
      return channel
    },
  } as unknown as SshSession)
}

const FAILED: ScpResult = { ok: false, error: 'SCP transfer failed.' }

describe('SCP limita o que o servidor manda antes dos dados (T46)', () => {
  it.each([
    ['cabecalho sem fim', 'C0644 4 '],
    ['mensagem de erro sem fim', '\x01'],
  ])('no download: %s', async (_name, start) => {
    const fake = hostileChannel(start)
    const res = await serviceFor(fake.ch).download({ localPath: 'unused', remotePath: '/a' })
    expect(res).toMatchObject({ ok: false })
    expect(fake.sent()).toBeLessThanOrEqual(16 * 1024)
  })

  it('no envio: mensagem de erro sem fim', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-lim-'))
    try {
      const file = path.join(dir, 'a')
      await fs.promises.writeFile(file, 'x')
      const fake = hostileChannel('\x01')
      const done = serviceFor(fake.ch).upload({ localPath: file, remotePath: '/a' })
      await new Promise((r) => setTimeout(r, 30))
      fake.trigger()
      expect(await done).toMatchObject({ ok: false })
      expect(fake.sent()).toBeLessThanOrEqual(16 * 1024)
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })

  it('no download: dados empurrados enquanto o cliente ainda nao respondeu', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'feroz-lim-'))
    try {
      const fake = hostileChannel('C0644 999999999 a\n')
      const res = await serviceFor(fake.ch).download({
        localPath: path.join(dir, 'a'),
        remotePath: '/a',
      })
      expect(res).toEqual(FAILED)
      expect(fake.sent()).toBeLessThanOrEqual(16 * 1024)
      expect(await fs.promises.readdir(dir)).toEqual([])
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  })
})
