import { describe, expect, it } from 'vitest'
import type { Folder, SavedConnection } from '@shared/connections'
import {
  describeDeletion,
  favoritesOf,
  moveConnection,
  moveFolder,
  parseQuickConnect,
  toggleFavorite,
} from '../src/renderer/src/organize'

function conn(id: string, patch: Partial<SavedConnection> = {}): SavedConnection {
  return {
    id,
    name: id,
    host: `${id}.local`,
    port: 22,
    username: 'ana',
    auth: { method: 'password' },
    folderId: null,
    favorite: false,
    notes: 'n',
    createdAt: 'x',
    updatedAt: 'x',
    hasPassword: true,
    hasPassphrase: false,
    ...patch,
  }
}

const folders: Folder[] = [
  { id: 'a', name: 'Alfa', parentId: null },
  { id: 'a1', name: 'Filha', parentId: 'a' },
  { id: 'b', name: 'Beta', parentId: null },
]

describe('parseQuickConnect', () => {
  it.each([
    ['ana@srv', { username: 'ana', host: 'srv', port: '22' }],
    ['  ana@srv:2200 ', { username: 'ana', host: 'srv', port: '2200' }],
    ['srv', { username: '', host: 'srv', port: '22' }],
    ['dom\\ana@10.0.0.1', { username: 'dom\\ana', host: '10.0.0.1', port: '22' }],
    ['ana@empresa.com@srv', { username: 'ana@empresa.com', host: 'srv', port: '22' }],
    ['ana@[fe80::1]:2200', { username: 'ana', host: 'fe80::1', port: '2200' }],
    ['ana@fe80::1', { username: 'ana', host: 'fe80::1', port: '22' }],
  ])('entende %s', (text, expected) => {
    expect(parseQuickConnect(text)).toEqual({ ok: true, value: expected })
  })

  it.each(['', 'ana@', 'ana@srv:0', 'ana@srv:abc', 'ana@srv:70000', 'a b@c d'])(
    'recusa %j',
    (text) => {
      expect(parseQuickConnect(text).ok).toBe(false)
    },
  )
})

describe('mover e favoritar', () => {
  it('mantem todos os campos e nao envia segredo', () => {
    const c = conn('x', { favorite: true, port: 2200 })
    const moved = moveConnection(c, 'a')
    expect(moved).toMatchObject({ id: 'x', folderId: 'a', favorite: true, port: 2200, notes: 'n' })
    expect(moved).not.toHaveProperty('secrets')
    expect(moved).not.toHaveProperty('hasPassword')
  })

  it('nao faz nada quando ja esta no destino', () => {
    expect(moveConnection(conn('x'), null)).toBeNull()
    expect(moveFolder(folders, 'a1', 'a')).toBeNull()
  })

  it('pasta nao pode ir para dentro dela mesma ou de uma filha', () => {
    expect(moveFolder(folders, 'a', 'a')).toBeNull()
    expect(moveFolder(folders, 'a', 'a1')).toBeNull()
    expect(moveFolder(folders, 'a', 'b')).toEqual({ id: 'a', name: 'Alfa', parentId: 'b' })
  })

  it('alterna o favorito', () => {
    expect(toggleFavorite(conn('x')).favorite).toBe(true)
  })

  it('lista os favoritos em ordem alfabetica', () => {
    const list = [conn('b10', { favorite: true }), conn('c'), conn('b2', { favorite: true })]
    expect(favoritesOf(list).map((c) => c.id)).toEqual(['b2', 'b10'])
  })
})

describe('describeDeletion', () => {
  const connections = [conn('x', { folderId: 'a1' }), conn('y', { folderId: 'a' }), conn('z')]

  it('pasta vazia', () => {
    expect(describeDeletion('b', folders, connections)).toEqual({ folders: 0, connections: 0 })
  })

  it('conta o que ha dentro, em todos os niveis', () => {
    expect(describeDeletion('a', folders, connections)).toEqual({ folders: 1, connections: 2 })
  })
})
