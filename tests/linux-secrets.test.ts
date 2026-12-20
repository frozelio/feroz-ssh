import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BackupFlow } from '../src/main/connections/backup-flow'
import { createCipher, type SafeStorageLike } from '../src/main/connections/cipher'
import { ConnectionService } from '../src/main/connections/service'
import { ConnectionStore } from '../src/main/connections/store'
import { SecretVault } from '../src/main/connections/vault'
import { FakeCipher } from './helpers/fake-cipher'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'feroz-linux-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const open = (platform: string) =>
  new ConnectionService(
    new ConnectionStore(join(dir, 'connections.json')),
    new SecretVault(join(dir, 'secrets.json'), new FakeCipher()),
    platform,
  )

const save = (service: ConnectionService, name: string, keyPath: string) =>
  service.saveConnection({
    name,
    host: 'h',
    username: 'u',
    folderId: null,
    auth: { method: 'key', keyPath },
  })

const warningOf = (result: ReturnType<typeof save>) => (result.ok ? (result.warning ?? '') : 'erro')

describe('cifra no Linux', () => {
  const storage = (backend: string): SafeStorageLike => ({
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => backend,
    encryptString: (plain) => Buffer.from(plain),
    decryptString: (data) => data.toString(),
  })

  it.each([
    ['linux', 'gnome_libsecret', true],
    ['linux', 'kwallet6', true],
    ['linux', 'basic_text', false],
    ['linux', 'unknown', false],
    ['win32', 'unknown', true],
  ])('%s com %s: disponivel = %s', (platform, backend, expected) => {
    expect(createCipher(storage(backend), platform).isAvailable()).toBe(expected)
  })
})

describe('avisos sobre chaves fora do Windows', () => {
  it.each(['C:\\Users\\a\\id', '\\\\srv\\chaves\\id', '~\\.ssh\\id'])(
    'avisa sobre o caminho do Windows %s',
    (keyPath) => {
      expect(warningOf(save(open('linux'), 'web', keyPath))).toContain('web')
      expect(warningOf(save(open('win32'), 'web2', keyPath))).toBe('')
    },
  )

  it.skipIf(process.platform === 'win32')('avisa sobre chave exposta sem altera-la', () => {
    const key = join(dir, 'id')
    writeFileSync(key, 'x')
    chmodSync(key, 0o644)
    expect(warningOf(save(open('linux'), 'web', key))).toContain('chmod 600')
    expect(statSync(key).mode & 0o777).toBe(0o644)
    chmodSync(key, 0o600)
    expect(warningOf(save(open('linux'), 'db', key))).toBe('')
  })

  it('avisa depois de importar um backup do Windows', () => {
    const service = open('linux')
    const now = new Date().toISOString()
    const result = service.importBackup({
      folders: [],
      secrets: [],
      connections: [
        {
          id: 'a1',
          name: 'do-windows',
          host: 'h',
          port: 22,
          username: 'u',
          auth: { method: 'key', keyPath: 'C:\\k' },
          folderId: null,
          favorite: false,
          notes: '',
          createdAt: now,
          updatedAt: now,
        },
      ],
    })
    expect(warningOf(result)).toContain('do-windows')
  })
})

describe('arquivo de backup', () => {
  it.skipIf(process.platform === 'win32')(
    'fica com permissao 600, mesmo sobrescrevendo',
    async () => {
      const path = join(dir, 'b.feroz-backup')
      writeFileSync(path, 'antigo')
      chmodSync(path, 0o664)
      const flow = new BackupFlow(open('linux'), {
        save: async () => path,
        open: async () => null,
      })
      expect(await flow.export()).toEqual({ ok: true, path })
      expect(statSync(path).mode & 0o777).toBe(0o600)
    },
  )
})
