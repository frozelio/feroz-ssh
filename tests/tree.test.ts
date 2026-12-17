import { describe, expect, it } from 'vitest'
import type { Folder, SavedConnection } from '../src/shared/connections'
import {
  buildTree,
  connectionStatus,
  filterTree,
  usesSavedAuth,
  type TreeNode,
} from '../src/renderer/src/tree'

function folder(id: string, name: string, parentId: string | null = null): Folder {
  return { id, name, parentId }
}

function conn(
  id: string,
  name: string,
  folderId: string | null = null,
  extra: Partial<SavedConnection> = {},
): SavedConnection {
  return {
    id,
    name,
    folderId,
    host: `${id}.exemplo.com`,
    port: 22,
    username: 'ana',
    auth: { method: 'password' },
    favorite: false,
    notes: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    hasPassword: false,
    hasPassphrase: false,
    ...extra,
  }
}

/** Desenha a arvore em texto, para comparar de uma vez. */
function outline(nodes: TreeNode[], depth = 0): string[] {
  return nodes.flatMap((n) => {
    const pad = '  '.repeat(depth)
    return n.kind === 'folder'
      ? [`${pad}${n.name}/ (${n.count})`, ...outline(n.children, depth + 1)]
      : [`${pad}${n.connection.name}`]
  })
}

describe('buildTree', () => {
  it('aninha pastas e conexoes, pastas primeiro, em ordem alfabetica', () => {
    const tree = buildTree(
      [folder('p', 'Produção'), folder('c', 'Casa'), folder('b', 'Bancos', 'p')],
      [
        conn('1', 'web-10', 'p'),
        conn('2', 'web-2', 'p'),
        conn('3', 'db', 'b'),
        conn('4', 'avulsa'),
      ],
    )
    expect(outline(tree)).toEqual([
      'Casa/ (0)',
      'Produção/ (3)',
      '  Bancos/ (1)',
      '    db',
      '  web-2',
      '  web-10',
      'avulsa',
    ])
  })

  it('ignora acentos e maiusculas na ordem', () => {
    const tree = buildTree([], [conn('1', 'zeta'), conn('2', 'Árvore'), conn('3', 'beta')])
    expect(outline(tree)).toEqual(['Árvore', 'beta', 'zeta'])
  })

  it('nao perde conexao nem pasta cuja mae nao existe: vao para a raiz', () => {
    const tree = buildTree([folder('x', 'Órfã', 'sumiu')], [conn('1', 'solta', 'sumiu')])
    expect(outline(tree)).toEqual(['Órfã/ (0)', 'solta'])
  })

  it('nao trava nem esconde pastas em ciclo', () => {
    const tree = buildTree(
      [folder('a', 'A', 'b'), folder('b', 'B', 'a')],
      [conn('1', 'dentro', 'b')],
    )
    expect(outline(tree).join('\n')).toContain('dentro')
    expect(outline(tree).filter((l) => l.trim().startsWith('A/'))).toHaveLength(1)
  })
})

describe('filterTree', () => {
  const tree = buildTree(
    [folder('p', 'Produção'), folder('v', 'Vazia')],
    [conn('web', 'Web', 'p'), conn('nas', 'NAS', null, { username: 'admin' })],
  )

  it('sem busca devolve tudo, inclusive pastas vazias', () => {
    expect(filterTree(tree, '  ')).toBe(tree)
  })

  it('acha por nome, endereco e usuario, mantendo so as pastas com resultado', () => {
    expect(outline(filterTree(tree, 'WEB'))).toEqual(['Produção/ (1)', '  Web'])
    expect(outline(filterTree(tree, 'nas.exemplo'))).toEqual(['NAS'])
    expect(outline(filterTree(tree, 'admin'))).toEqual(['NAS'])
    expect(filterTree(tree, 'nada')).toEqual([])
  })
})

describe('connectionStatus', () => {
  it('sem sessao aberta nao tem estado', () => {
    expect(connectionStatus([])).toBeNull()
  })

  it('com varias sessoes mostra a mais viva', () => {
    expect(connectionStatus(['closed', 'connected', 'error'])).toBe('connected')
    expect(connectionStatus(['error', 'connecting'])).toBe('connecting')
    expect(connectionStatus(['closed', 'error'])).toBe('error')
    expect(connectionStatus(['closed'])).toBe('closed')
  })
})

describe('usesSavedAuth', () => {
  const key = { method: 'key', keyPath: 'C:/k/id' } as const

  it('sem nada digitado usa o que esta salvo', () => {
    expect(usesSavedAuth({ method: 'password' }, { method: 'password', password: '' })).toBe(true)
    expect(usesSavedAuth(key, { method: 'key', keyPath: 'C:/k/id' })).toBe(true)
    expect(usesSavedAuth({ method: 'agent' }, { method: 'agent' })).toBe(true)
  })

  it('o que a pessoa digitou ou trocou vale no lugar do salvo', () => {
    expect(usesSavedAuth({ method: 'password' }, { method: 'password', password: 'x' })).toBe(false)
    expect(usesSavedAuth(key, { method: 'key', keyPath: 'C:/outra' })).toBe(false)
    expect(usesSavedAuth(key, { method: 'key', keyPath: 'C:/k/id', passphrase: 'x' })).toBe(false)
    expect(usesSavedAuth({ method: 'agent' }, { method: 'password', password: '' })).toBe(false)
  })
})
