import { useMemo, useState } from 'react'
import type { ConnectionsSnapshot, Folder, SavedConnection } from '@shared/connections'
import type { SessionState } from '@shared/ssh'
import { buildTree, filterTree, type TreeNode } from '../tree'
import { Icon } from './Icon'

interface SidebarProps {
  /** null enquanto a lista ainda nao chegou. */
  snapshot: ConnectionsSnapshot | null
  error: string | null
  /** Aviso do ultimo salvamento (por exemplo, a senha nao pode ser guardada). */
  warning: string | null
  /** Estado das sessoes abertas, por id de conexao. */
  statuses: Record<string, SessionState>
  selectedId: string | null
  onSelect(id: string): void
  onOpen(connection: SavedConnection): void
  onNew(): void
  onNewFolder(): void
  onEdit(connection: SavedConnection): void
  onEditFolder(folder: Folder): void
}

export function Sidebar(props: SidebarProps) {
  const { snapshot, error, warning, statuses, selectedId, onSelect, onOpen, onNew } = props
  const canEdit = !!snapshot && !snapshot.readOnlyReason

  function editFolder(id: string) {
    const folder = snapshot?.folders.find((f) => f.id === id)
    if (folder) props.onEditFolder(folder)
  }
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const tree = useMemo(
    () => (snapshot ? buildTree(snapshot.folders, snapshot.connections) : []),
    [snapshot],
  )
  const visible = useMemo(() => filterTree(tree, query), [tree, query])
  const searching = query.trim().length > 0

  function toggle(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <aside className="panel sidebar" aria-label="Conexões">
      <header className="sidebar-head">
        <h2>Conexões</h2>
        <span className="sidebar-spacer" />
        <button
          className="icon-btn"
          type="button"
          title="Nova pasta"
          aria-label="Nova pasta"
          onClick={props.onNewFolder}
          disabled={!canEdit}
        >
          <Icon name="folder-plus" />
        </button>
        <button
          className="icon-btn"
          type="button"
          title="Nova conexão"
          aria-label="Nova conexão"
          onClick={onNew}
        >
          <Icon name="plus" />
        </button>
      </header>

      <label className="search">
        <Icon name="search" size={15} />
        <input
          type="search"
          placeholder="Buscar conexão"
          aria-label="Buscar conexão"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      {snapshot?.readOnlyReason && (
        <p className="sidebar-note warn" role="status">
          {snapshot.readOnlyReason}
        </p>
      )}
      {snapshot?.notice && (
        <p className="sidebar-note" role="status">
          {snapshot.notice}
        </p>
      )}
      {warning && (
        <p className="sidebar-note warn" role="status">
          {warning}
        </p>
      )}
      {error && (
        <p className="sidebar-note warn" role="alert">
          {error}
        </p>
      )}

      <nav className="tree" role="tree" aria-label="Lista de conexões">
        {snapshot && tree.length === 0 ? (
          <div className="tree-empty">
            <p>Nenhuma conexão salva ainda.</p>
            <button type="button" className="btn primary" onClick={onNew}>
              Nova conexão
            </button>
          </div>
        ) : snapshot && visible.length === 0 ? (
          <p className="tree-empty">Nenhuma conexão encontrada para “{query.trim()}”.</p>
        ) : (
          visible.map((node) => (
            <TreeItem
              key={node.id}
              node={node}
              depth={0}
              statuses={statuses}
              selectedId={selectedId}
              collapsed={collapsed}
              forceOpen={searching}
              onToggle={toggle}
              onSelect={onSelect}
              onOpen={onOpen}
              canEdit={canEdit}
              onEdit={props.onEdit}
              onEditFolder={editFolder}
            />
          ))
        )}
      </nav>
    </aside>
  )
}

interface TreeItemProps {
  node: TreeNode
  depth: number
  statuses: Record<string, SessionState>
  selectedId: string | null
  collapsed: Set<string>
  forceOpen: boolean
  onToggle(id: string): void
  onSelect(id: string): void
  onOpen(connection: SavedConnection): void
  canEdit: boolean
  onEdit(connection: SavedConnection): void
  onEditFolder(id: string): void
}

function EditButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button
      type="button"
      className="icon-btn row-edit"
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <Icon name="edit" size={14} />
    </button>
  )
}

const STATUS_LABEL: Record<SessionState, string> = {
  connecting: 'Conectando',
  connected: 'Conectado',
  closed: 'Sessão encerrada',
  error: 'Falha na sessão',
}

function TreeItem(props: TreeItemProps) {
  const { node, depth, statuses, selectedId, collapsed, forceOpen, onToggle, onSelect, onOpen } =
    props
  const indent = { ['--depth' as string]: depth }

  if (node.kind === 'folder') {
    const open = forceOpen || !collapsed.has(node.id)
    return (
      <div role="group">
        <div className="row-wrap">
          <button
            type="button"
            role="treeitem"
            aria-expanded={open}
            className="row row-folder"
            style={indent}
            onClick={() => onToggle(node.id)}
            onKeyDown={(e) => {
              if (e.key === 'F2' && props.canEdit) props.onEditFolder(node.id)
            }}
          >
            <span className={`chevron${open ? ' open' : ''}`}>
              <Icon name="chevron" size={14} />
            </span>
            <Icon name={open ? 'folder-open' : 'folder'} size={16} />
            <span className="row-name">{node.name}</span>
            <span className="row-count">{node.count}</span>
          </button>
          {props.canEdit && (
            <EditButton
              label={`Editar pasta ${node.name}`}
              onClick={() => props.onEditFolder(node.id)}
            />
          )}
        </div>
        {open &&
          node.children.map((child) => (
            <TreeItem key={child.id} {...props} node={child} depth={depth + 1} />
          ))}
      </div>
    )
  }

  const { connection } = node
  const selected = selectedId === node.id
  const status = statuses[node.id]
  return (
    <div className="row-wrap">
      <button
        type="button"
        role="treeitem"
        aria-selected={selected}
        className={`row row-host${selected ? ' selected' : ''}`}
        style={indent}
        onClick={() => onSelect(node.id)}
        onDoubleClick={() => onOpen(connection)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            // Sem isto o Enter tambem "clicaria" no botao que ganhar o foco no dialogo.
            e.preventDefault()
            onOpen(connection)
          }
          if (e.key === 'F2' && props.canEdit) props.onEdit(connection)
        }}
        title={`${connection.username}@${connection.host}:${connection.port}`}
      >
        <span
          className={`dot ${status ?? ''}`}
          aria-label={status ? STATUS_LABEL[status] : 'Sem sessão'}
        />
        <span className="row-name">{connection.name}</span>
        <span className="row-addr">{connection.host}</span>
      </button>
      {props.canEdit && (
        <EditButton label={`Editar ${connection.name}`} onClick={() => props.onEdit(connection)} />
      )}
    </div>
  )
}
