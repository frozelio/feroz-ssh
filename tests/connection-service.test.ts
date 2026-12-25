import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConnectionService } from '../src/main/connections/service'
import { ConnectionStore } from '../src/main/connections/store'
import { SecretVault } from '../src/main/connections/vault'
import type { ConnectionInput, ConnectionsResult } from '../src/shared/connections'
import { FakeCipher } from './helpers/fake-cipher'

const SECRET = 'Canario-Senha-9f2c!'
const PHRASE = 'Canario-Frase-77aa'

let dir: string
let cipher: FakeCipher
// Contador unico por teste: abrir o app de novo nunca repete um id.
let lastId = 0

beforeEach(() => {
  lastId = 0
  dir = mkdtempSync(join(tmpdir(), 'feroz-svc-'))
  cipher = new FakeCipher()
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** "Abre o app": servicos novos lendo os mesmos arquivos. */
function open() {
  return new ConnectionService(
    new ConnectionStore(join(dir, 'connections.json'), { newId: () => `id-${++lastId}` }),
    new SecretVault(join(dir, 'secrets.json'), cipher),
  )
}

const base = (over: Partial<ConnectionInput> = {}): ConnectionInput => ({
  name: 'web-01',
  host: '10.0.4.21',
  username: 'deploy',
  auth: { method: 'password' },
  folderId: null,
  ...over,
})

function good(r: ConnectionsResult) {
  if (!r.ok) throw new Error(`esperava sucesso: ${r.error}`)
  return r
}

function everythingOnDisk(): string {
  return readdirSync(dir)
    .map((n) => readFileSync(join(dir, n), 'utf8'))
    .join('\n')
}

describe('salvar com senha', () => {
  it('o renderer ve que ha senha, mas NUNCA a senha', () => {
    const svc = open()
    const r = good(svc.saveConnection(base({ secrets: { password: SECRET } })))
    const c = r.snapshot.connections[0]
    expect(c).toMatchObject({ name: 'web-01', port: 22, hasPassword: true, hasPassphrase: false })
    expect(JSON.stringify(r)).not.toContain(SECRET)
    expect(JSON.stringify(svc.list())).not.toContain(SECRET)
  })

  it('nenhum arquivo do app contem a senha em texto, e tudo sobrevive a reiniciar', () => {
    const svc = open()
    good(svc.saveConnection(base({ secrets: { password: SECRET } })))
    good(
      svc.saveConnection(
        base({
          name: 'db',
          auth: { method: 'key', keyPath: 'C:\\keys\\id_ed25519' },
          secrets: { passphrase: PHRASE },
        }),
      ),
    )
    const disco = everythingOnDisk()
    expect(disco).not.toContain(SECRET)
    expect(disco).not.toContain(PHRASE)
    expect(disco).toContain('C:\\\\keys\\\\id_ed25519') // o caminho da chave e dado publico

    const snap = good(open().list()).snapshot
    expect(snap.connections.map((c) => [c.name, c.hasPassword, c.hasPassphrase])).toEqual([
      ['web-01', true, false],
      ['db', false, true],
    ])
  })

  it('alterar sem mandar segredos mantem a senha; mandar null apaga', () => {
    const svc = open()
    const id = good(svc.saveConnection(base({ secrets: { password: SECRET } }))).id
    good(svc.saveConnection({ ...base({ name: 'renomeada' }), id }))
    expect(good(svc.list()).snapshot.connections[0]).toMatchObject({
      name: 'renomeada',
      hasPassword: true,
    })
    good(svc.saveConnection({ ...base(), id, secrets: { password: null } }))
    expect(good(svc.list()).snapshot.connections[0]?.hasPassword).toBe(false)
  })

  it('trocar o metodo descarta o segredo que nao serve mais', () => {
    const svc = open()
    const id = good(svc.saveConnection(base({ secrets: { password: SECRET } }))).id
    good(svc.saveConnection({ ...base({ auth: { method: 'agent' } }), id }))
    const c = good(svc.list()).snapshot.connections[0]
    expect(c).toMatchObject({ hasPassword: false, hasPassphrase: false })
    expect(everythingOnDisk()).not.toContain(SECRET)
    const built = svc.buildConnectRequest(id as string, 80, 24)
    expect(built).toMatchObject({ ok: true, request: { auth: { method: 'agent' } } })
  })

  it('agente nao guarda nada, e nao cria arquivo de senhas a toa', () => {
    const svc = open()
    good(svc.saveConnection(base({ auth: { method: 'agent' } })))
    expect(readdirSync(dir)).not.toContain('secrets.json')
  })

  it('sem cifra disponivel: a conexao e salva, a senha nao, e o aviso explica', () => {
    cipher.available = false
    const svc = open()
    const r = good(svc.saveConnection(base({ secrets: { password: SECRET } })))
    expect(r.warning).toMatch(/não permitiu cifrar|chaveiro do sistema/)
    expect(r.snapshot.encryptionAvailable).toBe(false)
    expect(r.snapshot.connections[0]?.hasPassword).toBe(false)
    expect(everythingOnDisk()).not.toContain(SECRET)
  })

  it('dados invalidos que passassem pelo contrato ainda sao recusados com mensagem em portugues', () => {
    const svc = open()
    const r = svc.saveConnection(base({ folderId: 'fantasma' }))
    expect(r).toEqual({ ok: false, error: 'Pasta não encontrada.' })
    expect(svc.saveConnection({ ...base(), id: 'nao-existe' })).toEqual({
      ok: false,
      error: 'Conexão não encontrada.',
    })
  })
})

describe('apagar limpa os segredos', () => {
  it('apagar uma conexao apaga a senha dela', () => {
    const svc = open()
    const id = good(svc.saveConnection(base({ secrets: { password: SECRET } }))).id as string
    good(svc.deleteConnection(id))
    expect(good(svc.list()).snapshot.connections).toEqual([])
    expect(JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')).entries).toEqual([])
    expect(svc.deleteConnection(id)).toEqual({ ok: false, error: 'Conexão não encontrada.' })
  })

  it('apagar uma pasta com tudo dentro apaga as senhas das conexoes dela', () => {
    const svc = open()
    const pasta = good(svc.saveFolder({ name: 'Casa', parentId: null })).id as string
    good(svc.saveConnection(base({ folderId: pasta, secrets: { password: SECRET } })))
    good(svc.saveConnection(base({ name: 'fora', secrets: { password: 'fica' } })))

    const recusa = svc.deleteFolder({ id: pasta, cascade: false })
    expect(recusa.ok).toBe(false)
    expect(!recusa.ok && recusa.error).toContain('não está vazia')

    good(svc.deleteFolder({ id: pasta, cascade: true }))
    const snap = good(svc.list()).snapshot
    expect(snap.folders).toEqual([])
    expect(snap.connections.map((c) => c.name)).toEqual(['fora'])
    expect(everythingOnDisk()).not.toContain(SECRET)
    expect(open().buildConnectRequest('id-3', 80, 24)).toMatchObject({ ok: true })
  })

  it('sobras no cofre (de uma falha antiga) sao limpas na primeira leitura', () => {
    const svc = open()
    good(svc.saveConnection(base({ secrets: { password: SECRET } })))
    // simula uma conexao apagada do arquivo de conexoes sem passar pelo cofre
    writeFileSync(
      join(dir, 'connections.json'),
      JSON.stringify({ version: 1, folders: [], connections: [] }),
    )
    good(open().list())
    expect(JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')).entries).toEqual([])
  })
})

describe('conectar usando uma conexao salva', () => {
  it('senha: o pedido leva a senha guardada; so existe no main', () => {
    const svc = open()
    const id = good(svc.saveConnection(base({ port: 2222, secrets: { password: SECRET } })))
      .id as string
    expect(open().buildConnectRequest(id, 100, 30)).toEqual({
      ok: true,
      request: {
        host: '10.0.4.21',
        port: 2222,
        username: 'deploy',
        cols: 100,
        rows: 30,
        auth: { method: 'password', password: SECRET },
      },
    })
  })

  it('senha ausente: pede a senha em vez de tentar com uma vazia', () => {
    const svc = open()
    const id = good(svc.saveConnection(base())).id as string
    expect(svc.buildConnectRequest(id, 80, 24)).toMatchObject({
      ok: false,
      code: 'secret-missing',
    })
  })

  it('senha de outro usuario do Windows conta como ausente', () => {
    const id = good(open().saveConnection(base({ secrets: { password: SECRET } }))).id as string
    cipher.owner = 'bia'
    expect(open().buildConnectRequest(id, 80, 24)).toMatchObject({
      ok: false,
      code: 'secret-missing',
    })
  })

  it('chave: leva o caminho e, se houver, a senha da chave; sem ela, o login pede depois', () => {
    const svc = open()
    const comFrase = good(
      svc.saveConnection(
        base({ auth: { method: 'key', keyPath: '~/.ssh/id' }, secrets: { passphrase: PHRASE } }),
      ),
    ).id as string
    const semFrase = good(
      svc.saveConnection(base({ name: 'b', auth: { method: 'key', keyPath: '~/.ssh/id2' } })),
    ).id as string
    expect(svc.buildConnectRequest(comFrase, 80, 24)).toMatchObject({
      ok: true,
      request: { auth: { method: 'key', keyPath: '~/.ssh/id', passphrase: PHRASE } },
    })
    const r = svc.buildConnectRequest(semFrase, 80, 24)
    expect(r.ok && r.request.auth).toEqual({ method: 'key', keyPath: '~/.ssh/id2' })
  })

  it('conexao inexistente', () => {
    expect(open().buildConnectRequest('fantasma', 80, 24)).toEqual({
      ok: false,
      error: 'Conexão não encontrada.',
    })
  })
})

describe('estado do arquivo chega ao renderer', () => {
  it('versao mais nova: somente leitura, e salvar e recusado sem estragar o arquivo', () => {
    const original = JSON.stringify({ version: 99, folders: [], connections: [] })
    writeFileSync(join(dir, 'connections.json'), original)
    const svc = open()
    const snap = good(svc.list()).snapshot
    expect(snap.readOnlyReason).toContain('versão mais nova')
    const r = svc.saveConnection(base())
    expect(r.ok).toBe(false)
    expect(readFileSync(join(dir, 'connections.json'), 'utf8')).toBe(original)
  })

  it('arquivo recuperado: o aviso aparece no snapshot', () => {
    const svc = open()
    good(svc.saveConnection(base({ name: 'a' })))
    good(svc.saveConnection(base({ name: 'b' })))
    writeFileSync(join(dir, 'connections.json'), '{ quebrado')
    expect(good(open().list()).snapshot.notice).toContain('cópia anterior')
  })

  it('erro de gravacao devolve mensagem generica, sem caminhos nem segredos', () => {
    const svc = open()
    // uma pasta no lugar do arquivo temporario faz a gravacao falhar
    mkdirSync(join(dir, 'connections.json.tmp'))
    const r = svc.saveConnection(base({ secrets: { password: SECRET } }))
    expect(r).toEqual({ ok: false, error: 'Não foi possível gravar as conexões. Tente de novo.' })
    expect(JSON.stringify(r)).not.toContain(SECRET)
    expect(JSON.stringify(r)).not.toContain(dir)
  })
})

describe('duplicar conexao', () => {
  function original() {
    const svc = open()
    const r = good(svc.saveConnection(base({ secrets: { password: SECRET } })))
    return { svc, from: r.id as string }
  }

  function copy(over: Partial<ConnectionInput> = {}) {
    const { svc, from } = original()
    const r = good(
      svc.saveConnection(base({ name: 'web-01 (cópia)', copySecretsFrom: from, ...over })),
    )
    return { svc, from, r, made: r.snapshot.connections.find((c) => c.id === r.id) }
  }

  it('mesmo destino: a senha vai junto, sem passar pelo renderer nem pelo arquivo', () => {
    const { svc, r, made } = copy({ notes: 'outra' })
    expect(made).toMatchObject({ hasPassword: true })
    expect(made).not.toHaveProperty('copySecretsFrom')
    expect(svc.buildConnectRequest(r.id as string, 80, 24)).toMatchObject({
      request: { auth: { method: 'password', password: SECRET } },
    })
    expect(JSON.stringify(r)).not.toContain(SECRET)
    expect(everythingOnDisk()).not.toContain(SECRET)
  })

  it.each([
    ['servidor', { host: '10.0.4.99' }],
    ['porta', { port: 2222 }],
    ['usuario', { username: 'root' }],
    ['metodo', { auth: { method: 'agent' } as const }],
  ])('mudou %s: a senha nao vai', (_what, over) => {
    expect(copy(over).made).toMatchObject({ hasPassword: false, hasPassphrase: false })
  })

  it('senha digitada na copia vale mais que a da origem', () => {
    const { svc, r, from } = copy({ secrets: { password: 'nova' } })
    expect(svc.buildConnectRequest(r.id as string, 80, 24)).toMatchObject({
      request: { auth: { password: 'nova' } },
    })
    expect(svc.buildConnectRequest(from, 80, 24)).toMatchObject({
      request: { auth: { password: SECRET } },
    })
  })

  it('senha da chave: so vai com o mesmo arquivo de chave', () => {
    const svc = open()
    const auth = { method: 'key', keyPath: '/k/a' } as const
    const from = good(svc.saveConnection(base({ auth, secrets: { passphrase: PHRASE } }))).id
    const make = (keyPath: string) => {
      const r = good(
        svc.saveConnection(base({ auth: { method: 'key', keyPath }, copySecretsFrom: from })),
      )
      return r.snapshot.connections.find((c) => c.id === r.id)
    }
    expect(make('/k/a')).toMatchObject({ hasPassphrase: true })
    expect(make('/k/b')).toMatchObject({ hasPassphrase: false })
  })
})
