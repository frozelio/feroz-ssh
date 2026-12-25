import { describe, expect, it } from 'vitest'
import type { Folder, SavedConnection } from '@shared/connections'
import {
  buildConnectionInput,
  duplicateForm,
  emptyForm,
  folderOptions,
  formFromSaved,
  type ConnectionForm,
  rememberedInput,
} from '../src/renderer/src/connection-form'

const base: ConnectionForm = { ...emptyForm(), host: 'srv.local', username: 'ana' }

const saved: SavedConnection = {
  id: 'c1',
  name: 'Banco',
  host: 'db.local',
  port: 2222,
  username: 'ana',
  auth: { method: 'password' },
  folderId: 'p1',
  favorite: true,
  notes: 'nota',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  hasPassword: true,
  hasPassphrase: false,
}

function input(form: ConnectionForm, existing?: SavedConnection) {
  const r = buildConnectionInput(form, existing)
  if (!r.ok) throw new Error(r.error)
  return r.value
}

describe('buildConnectionInput', () => {
  it('usa o endereco como nome quando o nome fica em branco', () => {
    expect(input(base).name).toBe('srv.local')
    expect(input({ ...base, port: '2200' }).name).toBe('srv.local:2200')
  })

  it('so envia a senha quando foi digitada', () => {
    expect(input(base).secrets).toBeUndefined()
    expect(input({ ...base, password: 'abc' }).secrets).toEqual({ password: 'abc' })
  })

  it('editar sem mexer na senha mantem a guardada, o favorito e o id', () => {
    const value = input(formFromSaved(saved), saved)
    expect(value.secrets).toBeUndefined()
    expect(value).toMatchObject({ id: 'c1', favorite: true, folderId: 'p1', port: 2222 })
  })

  it('o formulario de edicao nunca traz segredo preenchido', () => {
    const form = formFromSaved(saved)
    expect(form.password).toBe('')
    expect(form.passphrase).toBe('')
  })

  it('apagar a senha salva manda null, mesmo com algo digitado', () => {
    const form = { ...formFromSaved(saved), password: 'x', forgetPassword: true }
    expect(input(form, saved).secrets).toEqual({ password: null })
  })

  it('chave: envia o caminho e a senha da chave, nunca a senha de login', () => {
    const value = input({
      ...base,
      method: 'key',
      keyPath: 'C:/k/id',
      passphrase: 'frase',
      password: 'sobrou',
    })
    expect(value.auth).toEqual({ method: 'key', keyPath: 'C:/k/id' })
    expect(value.secrets).toEqual({ passphrase: 'frase' })
  })

  it('agente nao envia segredo', () => {
    expect(input({ ...base, method: 'agent', password: 'x' }).secrets).toBeUndefined()
  })

  it('pasta vazia vira raiz', () => {
    expect(input(base).folderId).toBeNull()
  })

  it.each([
    [{ host: '' }, /endereço/],
    [{ username: ' ' }, /usuário/],
    [{ port: '' }, /porta/],
    [{ port: '70000' }, /porta/],
    [{ method: 'key' as const, keyPath: '' }, /chave privada/],
  ])('recusa %o com mensagem', (patch, message) => {
    const r = buildConnectionInput({ ...base, ...patch })
    expect(r.ok ? '' : r.error).toMatch(message)
  })
})

describe('folderOptions', () => {
  const folders: Folder[] = [
    { id: 'b', name: 'Beta', parentId: null },
    { id: 'a', name: 'Alfa', parentId: null },
    { id: 'a1', name: 'Filha', parentId: 'a' },
  ]

  it('lista em ordem de arvore, com o nivel de cada pasta', () => {
    expect(folderOptions(folders)).toEqual([
      { id: 'a', name: 'Alfa', depth: 0 },
      { id: 'a1', name: 'Filha', depth: 1 },
      { id: 'b', name: 'Beta', depth: 0 },
    ])
  })

  it('ao mover uma pasta, ela e as filhas nao aparecem como destino', () => {
    expect(folderOptions(folders, 'a').map((f) => f.id)).toEqual(['b'])
  })
})

describe('lembrar a autenticacao usada', () => {
  const saved = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'servidor',
    host: 'exemplo.local',
    port: 2222,
    username: 'ana',
    auth: { method: 'agent' },
    folderId: null,
    favorite: true,
    notes: 'nota',
    hasPassword: false,
    hasPassphrase: false,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  } as const

  it('troca so a autenticacao e leva a senha digitada', () => {
    const built = rememberedInput(saved, { method: 'password', password: 'segredo' })
    expect(built).toMatchObject({
      ok: true,
      value: {
        id: saved.id,
        name: 'servidor',
        host: 'exemplo.local',
        port: 2222,
        favorite: true,
        notes: 'nota',
        auth: { method: 'password' },
        secrets: { password: 'segredo' },
      },
    })
  })

  it('chave sem senha nao grava segredo', () => {
    const built = rememberedInput(saved, { method: 'key', keyPath: '/home/ana/id' })
    expect(built).toMatchObject({
      ok: true,
      value: { auth: { method: 'key', keyPath: '/home/ana/id' } },
    })
    expect(built.ok && built.value.secrets).toBeUndefined()
  })
})

describe('duplicateForm', () => {
  const source: SavedConnection = {
    id: 'a',
    name: 'web',
    host: 'h',
    port: 2222,
    username: 'u',
    auth: { method: 'password' },
    folderId: 'f',
    favorite: true,
    notes: 'n',
    createdAt: '',
    updatedAt: '',
    hasPassword: true,
    hasPassphrase: false,
  }

  it('leva os dados, sem segredo, com um nome que nao repete', () => {
    expect(duplicateForm(source, ['web'], 'cópia')).toMatchObject({
      name: 'web (cópia)',
      host: 'h',
      port: '2222',
      password: '',
      folderId: 'f',
      notes: 'n',
    })
    expect(duplicateForm(source, ['web (cópia)'], 'cópia').name).toBe('web (cópia) (2)')
  })

  it('nome no limite continua valido', () => {
    const long = { ...source, name: 'x'.repeat(100) }
    const form = duplicateForm(long, [], 'cópia')
    expect(buildConnectionInput(form, undefined, 'a')).toMatchObject({
      ok: true,
      value: { copySecretsFrom: 'a' },
    })
  })
})
