import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ConnectionStore,
  CURRENT_VERSION,
  StoreError,
  migrateData,
  parseConnectionsFile,
} from '../src/main/connections/store'
import { CONNECTION_LIMITS, type ConnectionFields } from '../src/shared/connections'

let dir: string
let file: string

beforeEach(() => {
  lastId = 0
  dir = mkdtempSync(join(tmpdir(), 'feroz-store-'))
  file = join(dir, 'connections.json')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

// Contador unico por teste: varios stores abrindo o mesmo arquivo nunca geram o mesmo id.
let lastId = 0
const nextId = () => `id-${++lastId}`

function newStore(path = file) {
  return new ConnectionStore(path, {
    newId: nextId,
    now: () => new Date('2026-12-17T12:00:00.000Z'),
  })
}

const fields = (over: Partial<ConnectionFields> = {}): ConnectionFields => ({
  name: 'web-01',
  host: '10.0.4.21',
  port: 22,
  username: 'deploy',
  auth: { method: 'agent' },
  folderId: null,
  favorite: false,
  notes: '',
  ...over,
})

function code(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (err) {
    return err instanceof StoreError ? err.code : `outro: ${String(err)}`
  }
  return undefined
}

describe('conexoes: criar, ler, alterar, apagar', () => {
  it('cria com id e datas, e sobrevive a "reiniciar" (novo objeto lendo o mesmo arquivo)', () => {
    const a = newStore()
    const c = a.upsertConnection(fields())
    expect(c).toMatchObject({ id: 'id-1', createdAt: '2026-12-17T12:00:00.000Z' })

    const b = newStore()
    expect(b.connections()).toEqual([c])
    expect(b.notice).toBeNull()
    expect(b.readOnlyReason).toBeNull()
  })

  it('alterar mantem id e data de criacao, e muda a de alteracao', () => {
    let hora = new Date('2026-12-17T12:00:00.000Z')
    const s = new ConnectionStore(file, { newId: nextId, now: () => hora })
    const c = s.upsertConnection(fields())
    hora = new Date('2026-12-18T09:30:00.000Z')
    const u = s.upsertConnection(fields({ name: 'web-01b', favorite: true }), c.id)
    expect(u).toMatchObject({
      id: c.id,
      name: 'web-01b',
      favorite: true,
      createdAt: '2026-12-17T12:00:00.000Z',
      updatedAt: '2026-12-18T09:30:00.000Z',
    })
    expect(newStore().connections()).toEqual([u])
  })

  it('alterar ou apagar o que nao existe', () => {
    const s = newStore()
    expect(code(() => s.upsertConnection(fields(), 'nao-existe'))).toBe('not-found')
    expect(s.deleteConnection('nao-existe')).toBe(false)
  })

  it('apagar remove so aquela conexao', () => {
    const s = newStore()
    const a = s.upsertConnection(fields({ name: 'a' }))
    const b = s.upsertConnection(fields({ name: 'b' }))
    expect(s.deleteConnection(a.id)).toBe(true)
    expect(
      newStore()
        .connections()
        .map((c) => c.id),
    ).toEqual([b.id])
  })

  it('recusa conexao em pasta que nao existe', () => {
    expect(code(() => newStore().upsertConnection(fields({ folderId: 'fantasma' })))).toBe(
      'not-found',
    )
  })

  it('o arquivo guarda so campos conhecidos (nenhum segredo)', () => {
    const s = newStore()
    s.upsertConnection(fields({ auth: { method: 'key', keyPath: 'C:\\keys\\id' } }))
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    expect(Object.keys(raw).sort()).toEqual(['connections', 'folders', 'version'])
    const text = readFileSync(file, 'utf8')
    expect(text).not.toMatch(/password|passphrase|senha/i)
  })

  it('limite de conexoes', () => {
    // Um arquivo ja cheio (escrever 5000 vezes seria lento e nao prova nada a mais).
    const cheio = Array.from({ length: CONNECTION_LIMITS.connectionsMax }, (_, k) => ({
      id: `x${k}`,
      ...fields(),
      createdAt: 'a',
      updatedAt: 'a',
    }))
    writeFileSync(file, JSON.stringify({ version: 1, folders: [], connections: cheio }))
    const s = newStore()
    expect(s.connections()).toHaveLength(CONNECTION_LIMITS.connectionsMax)
    expect(code(() => s.upsertConnection(fields()))).toBe('limit')
  })
})

describe('pastas', () => {
  it('cria, aninha, renomeia e move', () => {
    const s = newStore()
    const prod = s.upsertFolder({ name: 'Produção', parentId: null })
    const web = s.upsertFolder({ name: 'Web', parentId: prod.id })
    expect(newStore().folders()).toEqual([prod, web])

    const renamed = s.upsertFolder({ name: 'Frontend', parentId: prod.id }, web.id)
    expect(renamed).toMatchObject({ id: web.id, name: 'Frontend' })
    const moved = s.upsertFolder({ name: 'Frontend', parentId: null }, web.id)
    expect(moved.parentId).toBeNull()
  })

  it('recusa pasta dentro de pasta inexistente', () => {
    expect(code(() => newStore().upsertFolder({ name: 'x', parentId: 'fantasma' }))).toBe(
      'not-found',
    )
  })

  it('recusa mover uma pasta para dentro dela mesma ou de uma filha (ciclo)', () => {
    const s = newStore()
    const a = s.upsertFolder({ name: 'A', parentId: null })
    const b = s.upsertFolder({ name: 'B', parentId: a.id })
    const c = s.upsertFolder({ name: 'C', parentId: b.id })
    expect(code(() => s.upsertFolder({ name: 'A', parentId: a.id }, a.id))).toBe('cycle')
    expect(code(() => s.upsertFolder({ name: 'A', parentId: c.id }, a.id))).toBe('cycle')
    // e nada mudou
    expect(
      newStore()
        .folders()
        .find((f) => f.id === a.id)?.parentId,
    ).toBeNull()
  })

  it('limite de niveis, tambem ao mover uma pasta que ja tem filhas', () => {
    const s = newStore()
    let parent: string | null = null
    const ids: string[] = []
    for (let i = 0; i < CONNECTION_LIMITS.folderDepthMax; i++) {
      const f = s.upsertFolder({ name: `n${i}`, parentId: parent })
      ids.push(f.id)
      parent = f.id
    }
    expect(code(() => s.upsertFolder({ name: 'fundo demais', parentId: parent }))).toBe('depth')

    // uma pasta solta com uma filha (2 niveis) nao cabe sob o ultimo nivel, mas cabe na raiz
    const solta = s.upsertFolder({ name: 'solta', parentId: null })
    s.upsertFolder({ name: 'filha', parentId: solta.id })
    expect(
      code(() =>
        s.upsertFolder({ name: 'solta', parentId: ids[ids.length - 2] ?? null }, solta.id),
      ),
    ).toBe('depth')
    expect(code(() => s.upsertFolder({ name: 'solta', parentId: null }, solta.id))).toBeUndefined()
  })

  it('apagar pasta com conteudo exige confirmacao; vazia apaga direto', () => {
    const s = newStore()
    const pasta = s.upsertFolder({ name: 'Casa', parentId: null })
    const dentro = s.upsertFolder({ name: 'Sala', parentId: pasta.id })
    const c = s.upsertConnection(fields({ folderId: dentro.id }))

    expect(code(() => s.deleteFolder(pasta.id, false))).toBe('not-empty')
    expect(newStore().folders()).toHaveLength(2) // nada foi apagado

    const out = s.deleteFolder(pasta.id, true)
    expect(out).toEqual({ folders: 2, connectionIds: [c.id] })
    const after = newStore()
    expect(after.folders()).toEqual([])
    expect(after.connections()).toEqual([])

    const vazia = s.upsertFolder({ name: 'Vazia', parentId: null })
    expect(s.deleteFolder(vazia.id, false)).toEqual({ folders: 1, connectionIds: [] })
  })

  it('a mensagem de pasta nao vazia conta os itens', () => {
    const s = newStore()
    const p = s.upsertFolder({ name: 'P', parentId: null })
    s.upsertConnection(fields({ folderId: p.id }))
    expect(() => s.deleteFolder(p.id, false)).toThrow(/1 item\b/)
    s.upsertConnection(fields({ folderId: p.id }))
    expect(() => s.deleteFolder(p.id, false)).toThrow(/2 itens/)
  })
})

describe('gravacao segura e recuperacao', () => {
  it('cada gravacao guarda a versao anterior em .bak', () => {
    const s = newStore()
    s.upsertConnection(fields({ name: 'primeira' }))
    s.upsertConnection(fields({ name: 'segunda' }))
    const bak = JSON.parse(readFileSync(`${file}.bak`, 'utf8')) as { connections: unknown[] }
    expect(bak.connections).toHaveLength(1)
    expect(existsSync(`${file}.tmp`)).toBe(false)
  })

  it('arquivo danificado: usa a copia anterior, guarda o arquivo ruim ao lado e avisa', () => {
    const s = newStore()
    s.upsertConnection(fields({ name: 'a' }))
    s.upsertConnection(fields({ name: 'b' }))
    writeFileSync(file, '{ corrompido')

    const r = newStore()
    expect(r.connections().map((c) => c.name)).toEqual(['a'])
    expect(r.notice).toContain('cópia anterior')
    expect(readdirSync(dir).some((n) => n.includes('ilegivel'))).toBe(true)
    // e continua funcionando
    r.upsertConnection(fields({ name: 'c' }))
    expect(
      newStore()
        .connections()
        .map((c) => c.name),
    ).toEqual(['a', 'c'])
  })

  it('arquivo e copia danificados: comeca vazio, guarda o que havia e avisa', () => {
    writeFileSync(file, 'lixo')
    writeFileSync(`${file}.bak`, 'lixo tambem')
    const s = newStore()
    expect(s.connections()).toEqual([])
    expect(s.notice).toContain('não pôde ser recuperado')
    expect(readdirSync(dir).some((n) => n.includes('ilegivel'))).toBe(true)
    expect(s.readOnlyReason).toBeNull()
  })

  it.each([
    ['versao ausente', { folders: [], connections: [] }],
    ['listas ausentes', { version: 1 }],
    ['conexao invalida', { version: 1, folders: [], connections: [{ id: 'x' }] }],
    [
      'id repetido',
      {
        version: 1,
        folders: [
          { id: 'f', name: 'a', parentId: null },
          { id: 'f', name: 'b', parentId: null },
        ],
        connections: [],
      },
    ],
  ])('formato errado conta como danificado: %s', (_nome, conteudo) => {
    writeFileSync(file, JSON.stringify(conteudo))
    const s = newStore()
    expect(s.connections()).toEqual([])
    expect(s.notice).not.toBeNull()
  })

  it('arquivo de versao MAIS NOVA: nao le, nao altera e recusa gravar', () => {
    const original = JSON.stringify({ version: CURRENT_VERSION + 1, folders: [], connections: [] })
    writeFileSync(file, original)
    const s = newStore()
    expect(s.readOnlyReason).toContain('versão mais nova')
    expect(code(() => s.upsertConnection(fields()))).toBe('read-only')
    expect(code(() => s.upsertFolder({ name: 'x', parentId: null }))).toBe('read-only')
    expect(code(() => s.deleteConnection('x'))).toBe('read-only')
    expect(readFileSync(file, 'utf8')).toBe(original)
    expect(readdirSync(dir)).toEqual(['connections.json'])
  })

  it('falha ao gravar nao muda o que esta em memoria', () => {
    const s = newStore(join(dir, 'arquivo-no-lugar-de-pasta', 'connections.json'))
    writeFileSync(join(dir, 'arquivo-no-lugar-de-pasta'), 'x')
    expect(() => s.upsertConnection(fields())).toThrow()
    expect(s.connections()).toEqual([])
  })
})

describe('referencias quebradas em arquivo editado a mao', () => {
  const folder = (id: string, parentId: string | null) => ({ id, name: id, parentId })
  const conn = (id: string, folderId: string | null) => ({
    id,
    ...fields({ folderId }),
    createdAt: 'a',
    updatedAt: 'a',
  })

  it('pasta pai inexistente, conexao em pasta inexistente e ciclo viram "raiz", sem perder nada', () => {
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        folders: [folder('f1', 'fantasma'), folder('a', 'b'), folder('b', 'a'), folder('ok', null)],
        connections: [conn('c1', 'fantasma'), conn('c2', 'ok')],
      }),
    )
    const s = newStore()
    const byId = new Map(s.folders().map((f) => [f.id, f]))
    expect(byId.get('f1')?.parentId).toBeNull()
    // o ciclo a<->b foi desfeito: pelo menos uma das duas esta na raiz e nao ha mais laco
    expect([byId.get('a')?.parentId, byId.get('b')?.parentId]).toContain(null)
    expect(s.folders()).toHaveLength(4)
    expect(s.connections().find((c) => c.id === 'c1')?.folderId).toBeNull()
    expect(s.connections().find((c) => c.id === 'c2')?.folderId).toBe('ok')
    expect(s.notice).toContain('não existem')
  })
})

describe('migracao de versao', () => {
  it('encadeia as migracoes, uma versao por vez', () => {
    const migrations = {
      1: (d: Record<string, unknown>) => ({ ...d, passo1: true }),
      2: (d: Record<string, unknown>) => ({ ...d, passo2: true }),
    }
    const r = migrateData({ version: 1, x: 1 }, 3, migrations)
    expect(r).toEqual({ kind: 'ok', data: { version: 3, x: 1, passo1: true, passo2: true } })
    expect(migrateData({ version: 2, x: 1 }, 3, migrations)).toEqual({
      kind: 'ok',
      data: { version: 3, x: 1, passo2: true },
    })
  })

  it('versao atual passa direto; mais nova e reconhecida; invalida e recusada', () => {
    expect(migrateData({ version: 3, a: 1 }, 3, {})).toEqual({
      kind: 'ok',
      data: { version: 3, a: 1 },
    })
    expect(migrateData({ version: 4 }, 3, {})).toEqual({ kind: 'too-new', version: 4 })
    for (const lixo of [null, 'x', [], {}, { version: 0 }, { version: 1.5 }, { version: '1' }]) {
      expect(migrateData(lixo, 3, {}).kind).toBe('invalid')
    }
  })

  it('migracao que falta ou que lanca erro nao passa dados pela metade', () => {
    expect(migrateData({ version: 1 }, 2, {}).kind).toBe('invalid')
    expect(
      migrateData({ version: 1 }, 2, {
        1: () => {
          throw new Error('quebrou')
        },
      }).kind,
    ).toBe('invalid')
  })

  it('um arquivo de versao antiga e migrado e validado como o formato atual', () => {
    // Simula "versao 1 -> 2": o campo antigo `label` virou `name`.
    const migrations = {
      1: (d: Record<string, unknown>) => ({
        ...d,
        connections: (d['connections'] as Record<string, unknown>[]).map(({ label, ...rest }) => ({
          ...rest,
          name: label,
        })),
      }),
    }
    const antigo = JSON.stringify({
      version: 1,
      folders: [],
      connections: [
        {
          id: 'c1',
          label: 'legado',
          host: 'h',
          port: 22,
          username: 'u',
          auth: { method: 'agent' },
          folderId: null,
          favorite: false,
          notes: '',
          createdAt: 'a',
          updatedAt: 'a',
        },
      ],
    })
    const r = parseConnectionsFile(antigo, 2, migrations)
    expect(r.kind).toBe('ok')
    if (r.kind === 'ok') expect(r.value.state.connections[0]?.name).toBe('legado')
  })
})
