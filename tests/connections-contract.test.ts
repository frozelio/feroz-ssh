import { describe, expect, it } from 'vitest'
import {
  CONNECTION_LIMITS,
  parseConnectionInput,
  parseConnectionRecord,
  parseDeleteFolder,
  parseFolderInput,
  parseFolderRecord,
  parseSavedConnect,
} from '../src/shared/connections'

const ok = {
  name: 'web-01',
  host: '10.0.4.21',
  username: 'deploy',
  auth: { method: 'password' },
  folderId: null,
}

const error = (r: { ok: boolean; error?: string }) => (r.ok ? null : (r.error ?? ''))

describe('parseConnectionInput', () => {
  it('aceita o minimo e preenche os padroes', () => {
    const r = parseConnectionInput(ok)
    expect(r).toEqual({
      ok: true,
      value: {
        name: 'web-01',
        host: '10.0.4.21',
        port: 22,
        username: 'deploy',
        auth: { method: 'password' },
        folderId: null,
        favorite: false,
        notes: '',
      },
    })
  })

  it('apara espacos do nome, do endereco e do usuario', () => {
    const r = parseConnectionInput({ ...ok, name: '  web  ', host: ' srv ', username: ' ana ' })
    expect(r.ok && [r.value.name, r.value.host, r.value.username]).toEqual(['web', 'srv', 'ana'])
  })

  it('carrega id e segredos, e descarta campos desconhecidos', () => {
    const r = parseConnectionInput({
      ...ok,
      id: 'abc-123',
      secrets: { password: 'x', passphrase: null },
      extra: 'ignorado',
      createdAt: 'ignorado',
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.id).toBe('abc-123')
      expect(r.value.secrets).toEqual({ password: 'x', passphrase: null })
      expect(r.value).not.toHaveProperty('extra')
      expect(r.value).not.toHaveProperty('createdAt')
    }
  })

  it.each([
    ['nao e objeto', 'texto'],
    ['sem nome', { ...ok, name: '   ' }],
    ['nome com quebra de linha', { ...ok, name: 'a\nb' }],
    ['nome com caractere de controle', { ...ok, name: 'a\u0007b' }],
    ['nome enorme', { ...ok, name: 'x'.repeat(CONNECTION_LIMITS.nameMax + 1) }],
    ['endereco vazio', { ...ok, host: '' }],
    ['endereco com espaco', { ...ok, host: 'a b' }],
    ['porta zero', { ...ok, port: 0 }],
    ['porta fracionada', { ...ok, port: 22.5 }],
    ['porta como texto', { ...ok, port: '22' }],
    ['sem usuario', { ...ok, username: '' }],
    ['metodo desconhecido', { ...ok, auth: { method: 'telepatia' } }],
    ['chave sem caminho', { ...ok, auth: { method: 'key', keyPath: '  ' } }],
    ['caminho com byte nulo', { ...ok, auth: { method: 'key', keyPath: 'a\0b' } }],
    ['pasta com id invalido', { ...ok, folderId: '../etc' }],
    ['favorito nao booleano', { ...ok, favorite: 'sim' }],
    ['anotacoes grandes demais', { ...ok, notes: 'x'.repeat(CONNECTION_LIMITS.notesMax + 1) }],
    ['id invalido', { ...ok, id: 'a b' }],
    ['senha como numero', { ...ok, secrets: { password: 123 } }],
    ['senha enorme', { ...ok, secrets: { password: 'x'.repeat(2000) } }],
    ['segredos nao e objeto', { ...ok, secrets: 'x' }],
  ])('recusa: %s', (_nome, entrada) => {
    expect(parseConnectionInput(entrada).ok).toBe(false)
  })

  it('a mensagem de recusa nunca repete a senha enviada', () => {
    const r = parseConnectionInput({ ...ok, port: 0, secrets: { password: 'canario-secreto' } })
    expect(JSON.stringify(r)).not.toContain('canario-secreto')
  })

  it('a chave privada guarda so o caminho, nunca o conteudo nem a senha da chave', () => {
    const r = parseConnectionInput({
      ...ok,
      auth: { method: 'key', keyPath: '~/.ssh/id_ed25519', passphrase: 'nao-deveria-ficar-aqui' },
    })
    expect(r.ok && r.value.auth).toEqual({ method: 'key', keyPath: '~/.ssh/id_ed25519' })
  })
})

describe('parseFolderInput e parseDeleteFolder', () => {
  it('pasta valida, na raiz ou dentro de outra', () => {
    expect(parseFolderInput({ name: ' Produção ', parentId: null })).toEqual({
      ok: true,
      value: { name: 'Produção', parentId: null },
    })
    expect(parseFolderInput({ id: 'f1', name: 'x', parentId: 'f0' }).ok).toBe(true)
  })

  it.each([
    ['sem nome', { name: '', parentId: null }],
    ['pai invalido', { name: 'x', parentId: 5 }],
    ['id invalido', { id: '!!', name: 'x', parentId: null }],
  ])('recusa pasta: %s', (_nome, entrada) => {
    expect(parseFolderInput(entrada).ok).toBe(false)
  })

  it('apagar pasta: "cascade" padrao e falso e so aceita booleano', () => {
    expect(parseDeleteFolder({ id: 'f1' })).toEqual({
      ok: true,
      value: { id: 'f1', cascade: false },
    })
    expect(parseDeleteFolder({ id: 'f1', cascade: true }).ok).toBe(true)
    expect(parseDeleteFolder({ id: 'f1', cascade: 'sim' }).ok).toBe(false)
    expect(parseDeleteFolder({}).ok).toBe(false)
  })
})

describe('parseSavedConnect', () => {
  it('padrao 80x24 e limites do terminal', () => {
    expect(parseSavedConnect({ id: 'c1' })).toEqual({
      ok: true,
      value: { id: 'c1', cols: 80, rows: 24 },
    })
    expect(parseSavedConnect({ id: 'c1', cols: 0, rows: 24 }).ok).toBe(false)
    expect(parseSavedConnect({ id: 'c1', cols: 80, rows: 9999 }).ok).toBe(false)
    expect(parseSavedConnect({ id: '../x' }).ok).toBe(false)
  })
})

describe('registros lidos de arquivo', () => {
  const record = {
    id: 'c1',
    ...ok,
    port: 22,
    favorite: true,
    notes: '',
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
  }

  it('aceita um registro completo', () => {
    expect(parseConnectionRecord(record).ok).toBe(true)
  })

  it.each([
    ['sem id', { ...record, id: undefined }],
    ['sem datas', { ...record, createdAt: undefined }],
    ['data enorme', { ...record, updatedAt: 'x'.repeat(100) }],
    ['campo invalido', { ...record, port: 70000 }],
  ])('recusa registro: %s', (_nome, entrada) => {
    expect(parseConnectionRecord(entrada).ok).toBe(false)
  })

  it('pasta lida de arquivo', () => {
    expect(parseFolderRecord({ id: 'f1', name: 'Casa', parentId: null }).ok).toBe(true)
    expect(parseFolderRecord({ name: 'Casa', parentId: null }).ok).toBe(false)
    expect(error(parseFolderRecord({ id: 'f1', name: '', parentId: null }))).toContain('nome')
  })
})
