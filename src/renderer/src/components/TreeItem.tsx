import type { DragEvent, KeyboardEvent, MouseEvent } from 'react'
import { t, type TranslationKey } from '@shared/i18n'
import type { SavedConnection } from '@shared/connections'
import type { SessionState } from '@shared/ssh'
import { useLocale } from '../locale'
import type { TreeNode } from '../tree'
import { Icon } from './Icon'

export interface Item {
  kind: 'folder' | 'connection'
  id: string
}

export interface TreeHandlers {
  statuses: Record<string, SessionState>
  selectedId: string | null
  collapsed: Set<string>
  forceOpen: boolean
  canEdit: boolean
  onToggle(id: string): void
  onSelect(id: string): void
  onOpen(connection: SavedConnection): void
  onEdit(item: Item): void
  onDelete(item: Item): void
  onMenu(item: Item, x: number, y: number): void
  onDropInto(item: Item, folderId: string | null): void
}

export const DRAG_TYPE = 'application/x-feroz-item'

/** Le o que esta sendo arrastado; null se nao for um item da arvore. */
export function draggedItem(e: DragEvent): Item | null {
  const [kind, id] = e.dataTransfer.getData(DRAG_TYPE).split(':')
  return id && (kind === 'folder' || kind === 'connection') ? { kind, id } : null
}

function commonProps(item: Item, h: TreeHandlers) {
  return {
    draggable: h.canEdit,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, `${item.kind}:${item.id}`)
      e.dataTransfer.effectAllowed = 'move'
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault()
      // Pelo teclado (tecla de menu ou Shift+F10) nao ha posicao do mouse: usa a da linha.
      const box = e.currentTarget.getBoundingClientRect()
      const byMouse = e.clientX > 0 || e.clientY > 0
      h.onMenu(item, byMouse ? e.clientX : box.left + 24, byMouse ? e.clientY : box.bottom)
    },
  }
}

function editKeys(e: KeyboardEvent, item: Item, h: TreeHandlers) {
  if (!h.canEdit) return
  if (e.key === 'F2') h.onEdit(item)
  else if (e.key === 'Delete') h.onDelete(item)
  else return
  e.preventDefault()
}

function EditButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button
      type="button"
      className="icon-btn row-edit"
      title={label}
      aria-label={label}
      tabIndex={-1}
      onClick={onClick}
    >
      <Icon name="edit" size={14} />
    </button>
  )
}

const STATUS_LABEL_KEY: Record<SessionState, TranslationKey> = {
  connecting: 'tree.status.connecting',
  connected: 'tree.status.connected',
  closed: 'tree.status.closed',
  error: 'tree.status.error',
}

export function ConnectionRow({
  connection,
  depth,
  h,
}: {
  connection: SavedConnection
  depth: number
  h: TreeHandlers
}) {
  const locale = useLocale()
  const item: Item = { kind: 'connection', id: connection.id }
  const selected = h.selectedId === connection.id
  const status = h.statuses[connection.id]
  return (
    <div className="row-wrap">
      <button
        type="button"
        role="treeitem"
        aria-selected={selected}
        className={`row row-host${selected ? ' selected' : ''}`}
        style={{ ['--depth' as string]: depth }}
        onClick={() => h.onSelect(connection.id)}
        onDoubleClick={() => h.onOpen(connection)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            // Sem isto o Enter tambem "clicaria" no botao que ganhar o foco no dialogo.
            e.preventDefault()
            h.onOpen(connection)
          }
          editKeys(e, item, h)
        }}
        title={`${connection.username}@${connection.host}:${connection.port}`}
        {...commonProps(item, h)}
      >
        <span
          className={`dot ${status ?? ''}`}
          aria-label={t(locale, status ? STATUS_LABEL_KEY[status] : 'tree.status.none')}
        />
        <span className="row-name">{connection.name}</span>
        <span className="row-addr">{connection.host}</span>
      </button>
      {h.canEdit && (
        <EditButton
          label={t(locale, 'tree.editConnection', { name: connection.name })}
          onClick={() => h.onEdit(item)}
        />
      )}
    </div>
  )
}

export function TreeItem({ node, depth, h }: { node: TreeNode; depth: number; h: TreeHandlers }) {
  const locale = useLocale()
  if (node.kind === 'connection') {
    return <ConnectionRow connection={node.connection} depth={depth} h={h} />
  }
  const item: Item = { kind: 'folder', id: node.id }
  const open = h.forceOpen || !h.collapsed.has(node.id)
  return (
    <div role="group">
      <div className="row-wrap">
        <button
          type="button"
          role="treeitem"
          aria-expanded={open}
          className="row row-folder"
          style={{ ['--depth' as string]: depth }}
          onClick={() => h.onToggle(node.id)}
          onKeyDown={(e) => editKeys(e, item, h)}
          onDragOver={(e) => {
            if (h.canEdit && e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault()
          }}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            const dragged = draggedItem(e)
            if (dragged) h.onDropInto(dragged, node.id)
          }}
          {...commonProps(item, h)}
        >
          <span className={`chevron${open ? ' open' : ''}`}>
            <Icon name="chevron" size={14} />
          </span>
          <Icon name={open ? 'folder-open' : 'folder'} size={16} />
          <span className="row-name">{node.name}</span>
          <span className="row-count">{node.count}</span>
        </button>
        {h.canEdit && (
          <EditButton
            label={t(locale, 'tree.editFolder', { name: node.name })}
            onClick={() => h.onEdit(item)}
          />
        )}
      </div>
      {open &&
        node.children.map((child) => (
          <TreeItem key={child.id} node={child} depth={depth + 1} h={h} />
        ))}
    </div>
  )
}
