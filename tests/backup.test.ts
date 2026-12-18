import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readBackup } from '../src/main/connections/backup'
import { BackupFlow } from '../src/main/connections/backup-flow'
import { ConnectionService } from '../src/main/connections/service'
import { ConnectionStore } from '../src/main/connections/store'
import { SecretVault } from '../src/main/connections/vault'
import { FakeCipher } from './helpers/fake-cipher'

const SECRET = 'Canario-Senha-9f2c!'
const KEY = 'senha-do-backup'

let dir: string
let lastId = 0

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'feroz-bkp-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Um "computador": arquivos proprios e um usuario proprio do Windows. */
function machine(name: string) {
  const cipher = new FakeCipher()
  cipher.owner = name
  return new ConnectionService(
    new ConnectionStore(join(dir, `${name}-c.json`), { newId: () => `id-${++lastId}` }),
    new SecretVault(join(dir, `${name}-s.json`), cipher),
  )
}

function filled() {
  const home = machine('casa')
  const folder = home.saveFolder({ name: 'Servidores', parentId: null })
  if (!folder.ok || !folder.id) throw new Error('pasta')
  home.saveConnection({
    name: 'web-01',
    host: '10.0.4.21',
    username: 'deploy',
    auth: { method: 'password' },
    folderId: folder.id,
    secrets: { password: SECRET },
  })
  return home
}

function exported(service: ConnectionService, password?: string): string {
  const r = service.exportBackup(password)
  if (!r.ok) throw new Error(r.error)
  return r.text
}

function restore(service: ConnectionService, text: string, password?: string) {
  const read = readBackup(text, password)
  if (!read.ok) throw new Error(read.error)
  const r = service.importBackup(read.data)
  if (!r.ok) throw new Error(r.error)
  return r.snapshot
}

describe('backup', () => {
  it('sem senha de backup leva pastas e conexoes, mas nenhum segredo', () => {
    const text = exported(filled())
    expect(text).not.toContain(SECRET)
    expect(JSON.parse(text)).not.toHaveProperty('secrets')
    const snapshot = restore(machine('trabalho'), text)
    expect(snapshot.folders).toHaveLength(1)
    expect(snapshot.connections[0]).toMatchObject({ name: 'web-01', hasPassword: false })
  })

  it('com senha de backup restaura tudo em outro computador, sem texto puro no arquivo', () => {
    const text = exported(filled(), KEY)
    expect(text).not.toContain(SECRET)
    const work = machine('trabalho')
    const snapshot = restore(work, text, KEY)
    const id = snapshot.connections[0]!.id
    expect(work.buildConnectRequest(id, 80, 24)).toMatchObject({
      ok: true,
      request: { auth: { password: SECRET } },
    })
  })

  it('importar duas vezes nao duplica', () => {
    const text = exported(filled(), KEY)
    const work = machine('trabalho')
    restore(work, text, KEY)
    const snapshot = restore(work, text, KEY)
    expect(snapshot.folders).toHaveLength(1)
    expect(snapshot.connections).toHaveLength(1)
  })

  it('senha errada ou ausente falha com clareza', () => {
    const text = exported(filled(), KEY)
    expect(readBackup(text, 'outra-senha')).toMatchObject({ code: 'wrong-password' })
    expect(readBackup(text)).toMatchObject({ code: 'need-password' })
  })

  it('arquivo adulterado nao e aceito', () => {
    const text = exported(filled(), KEY)
    const tampered = text.replace('10.0.4.21', '10.6.6.6')
    expect(readBackup(tampered, KEY)).toMatchObject({ code: 'wrong-password' })
    expect(readBackup('{}')).toMatchObject({ code: 'invalid' })
    expect(readBackup('nao e json')).toMatchObject({ code: 'invalid' })
  })

  it('se o endereco mudou, a senha guardada aqui e apagada', () => {
    const home = filled()
    const text = exported(home).replace('10.0.4.21', '10.6.6.6')
    expect(restore(home, text).connections[0]).toMatchObject({
      host: '10.6.6.6',
      hasPassword: false,
    })
  })

  it('recusa senha de backup curta', () => {
    expect(filled().exportBackup('123')).toMatchObject({ ok: false })
  })
})

describe('fluxo de importacao pela tela', () => {
  it('a previa nao grava nada nem expoe senha; so apply grava', async () => {
    const path = join(dir, 'x.feroz-backup')
    const pickers = { save: async () => path, open: async () => path }
    expect(await new BackupFlow(filled(), pickers).export(KEY)).toEqual({ ok: true, path })

    const work = machine('trabalho')
    const flow = new BackupFlow(work, pickers)
    expect(await flow.open()).toEqual({ ok: true, needsPassword: true })
    const preview = flow.unlock(KEY)
    expect(preview).toMatchObject({ preview: { folders: 1, passwords: 1 } })
    expect(JSON.stringify(preview)).not.toContain(SECRET)
    expect(work.list()).toMatchObject({ snapshot: { connections: [] } })

    expect(flow.apply()).toMatchObject({ ok: true, snapshot: { connections: [{}] } })
    expect(flow.apply()).toMatchObject({ ok: false })
  })
})
