/** Monta e filtra a arvore de conexoes salvas, em funcoes puras. */
import type { Folder, SavedAuth, SavedConnection } from '@shared/connections'
import type { AuthRequest, SessionState } from '@shared/ssh'

export interface FolderNode {
  kind: 'folder'
  id: string
  name: string
  /** Conexoes dentro da pasta, contando as subpastas. */
  count: number
  children: TreeNode[]
}

export interface ConnectionNode {
  kind: 'connection'
  id: string
  connection: SavedConnection
}

export type TreeNode = FolderNode | ConnectionNode

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })

function folderNode(id: string, name: string, children: TreeNode[]): FolderNode {
  const count = children.reduce((n, c) => n + (c.kind === 'folder' ? c.count : 1), 0)
  return { kind: 'folder', id, name, count, children }
}

/** Pastas primeiro, depois conexoes; cada grupo em ordem alfabetica. */
export function buildTree(folders: Folder[], connections: SavedConnection[]): TreeNode[] {
  const known = new Set(folders.map((f) => f.id))
  // Quem aponta para uma pasta que nao existe aparece na raiz, em vez de sumir.
  const parentOf = (id: string | null) => (id !== null && known.has(id) ? id : null)
  const visited = new Set<string>()

  function folder(f: Folder): FolderNode {
    visited.add(f.id)
    return folderNode(f.id, f.name, level(f.id))
  }

  function level(parentId: string | null): TreeNode[] {
    const subfolders = folders
      .filter((f) => parentOf(f.parentId) === parentId && !visited.has(f.id))
      .sort((a, b) => collator.compare(a.name, b.name))
      .map(folder)
    const items: ConnectionNode[] = connections
      .filter((c) => parentOf(c.folderId) === parentId)
      .sort((a, b) => collator.compare(a.name, b.name))
      .map((c) => ({ kind: 'connection', id: c.id, connection: c }))
    return [...subfolders, ...items]
  }

  const root = level(null)
  // Pastas presas em ciclo nao saem da raiz; entram aqui para as conexoes nao sumirem.
  for (const f of folders) if (!visited.has(f.id)) root.push(folder(f))
  return root
}

/** Filtra por nome, endereco ou usuario, mantendo as pastas que ainda tem resultado. */
export function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase()
  if (!q) return nodes
  const result: TreeNode[] = []
  for (const node of nodes) {
    if (node.kind === 'connection') {
      const { name, host, username } = node.connection
      if (`${name} ${host} ${username}`.toLowerCase().includes(q)) result.push(node)
    } else {
      const children = filterTree(node.children, query)
      if (children.length > 0) result.push(folderNode(node.id, node.name, children))
    }
  }
  return result
}

const STATUS_ORDER: SessionState[] = ['connected', 'connecting', 'error', 'closed']

/** Todas as conexoes da arvore, na ordem em que aparecem. */
export function connectionsOf(nodes: TreeNode[]): SavedConnection[] {
  return nodes.flatMap((n) => (n.kind === 'folder' ? connectionsOf(n.children) : [n.connection]))
}

/** O estado que a arvore mostra para uma conexao com varias sessoes abertas. */
export function connectionStatus(states: SessionState[]): SessionState | null {
  return STATUS_ORDER.find((s) => states.includes(s)) ?? null
}

/**
 * Verdadeiro se o formulario de uma conexao salva nao mudou nada na autenticacao: quem conecta e o
 * main, com o que esta guardado. Qualquer coisa digitada ou trocada vale no lugar do salvo.
 */
export function usesSavedAuth(saved: SavedAuth, typed: AuthRequest): boolean {
  if (typed.method === 'password') return saved.method === 'password' && typed.password === ''
  if (typed.method === 'key') {
    return saved.method === 'key' && !typed.passphrase && typed.keyPath === saved.keyPath
  }
  return saved.method === 'agent'
}
