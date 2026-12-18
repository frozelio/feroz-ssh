import { useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { t } from '@shared/i18n'
import type { ConnectionsSnapshot, SavedConnection } from '@shared/connections'
import type { SessionState } from '@shared/ssh'
import { useLocale } from '../locale'
import { favoritesOf, parseQuickConnect, type QuickTarget } from '../organize'
import { buildTree, connectionsOf, filterTree } from '../tree'
import { Icon } from './Icon'
import {
  ConnectionRow,
  DRAG_TYPE,
  draggedItem,
  TreeItem,
  type Item,
  type TreeHandlers,
} from './TreeItem'

interface SidebarProps {
  /** null enquanto a lista ainda nao chegou. */
  snapshot: ConnectionsSnapshot | null
  error: string | null
  /** Aviso da ultima gravacao (por exemplo, a senha nao pode ser guardada). */
  warning: string | null
  /** Estado das sessoes abertas, por id de conexao. */
  statuses: Record<string, SessionState>
  selectedId: string | null
  onSelect(id: string): void
  onOpen(connection: SavedConnection): void
  onNew(): void
  onNewFolder(): void
  onBackup(): void
  onQuickConnect(target: QuickTarget): void
  onEdit(item: Item): void
  onDelete(item: Item): void
  onMenu(item: Item, x: number, y: number): void
  onDropInto(item: Item, folderId: string | null): void
}

/** Setas andam pela lista; esquerda e direita recolhem, abrem e sobem para a pasta. */
function onTreeKeys(e: KeyboardEvent<HTMLElement>) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')]
  const current = document.activeElement as HTMLElement
  const i = rows.indexOf(current)
  if (i < 0) return
  const expanded = current.getAttribute('aria-expanded')
  if (e.key === 'ArrowDown') rows[i + 1]?.focus()
  else if (e.key === 'ArrowUp') rows[i - 1]?.focus()
  else if (e.key === 'Home') rows[0]?.focus()
  else if (e.key === 'End') rows[rows.length - 1]?.focus()
  else if (e.key === 'ArrowRight') {
    if (expanded === 'false') current.click()
    else if (expanded === 'true') rows[i + 1]?.focus()
  } else if (e.key === 'ArrowLeft') {
    if (expanded === 'true') current.click()
    else {
      const own = current.closest('[role="group"]')
      const group = expanded === null ? own : own?.parentElement?.closest('[role="group"]')
      group?.querySelector<HTMLElement>('[role="treeitem"]')?.focus()
    }
  } else return
  e.preventDefault()
}

export function Sidebar(props: SidebarProps) {
  const { snapshot, error, warning, onNew } = props
  const locale = useLocale()
  const [query, setQuery] = useState('')
  const [quick, setQuick] = useState('')
  const [quickError, setQuickError] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const tree = useMemo(
    () => (snapshot ? buildTree(snapshot.folders, snapshot.connections) : []),
    [snapshot],
  )
  const visible = useMemo(() => filterTree(tree, query), [tree, query])
  const searching = query.trim().length > 0
  // Na busca a lista de favoritos some, para cada resultado aparecer uma vez so.
  const favorites = snapshot && !searching ? favoritesOf(snapshot.connections) : []
  const canEdit = !!snapshot && !snapshot.readOnlyReason

  function toggle(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function quickConnect(e: FormEvent) {
    e.preventDefault()
    const parsed = parseQuickConnect(quick, locale)
    if (!parsed.ok) {
      setQuickError(parsed.error)
      return
    }
    setQuick('')
    setQuickError(null)
    props.onQuickConnect(parsed.value)
  }

  const handlers: TreeHandlers = {
    statuses: props.statuses,
    selectedId: props.selectedId,
    collapsed,
    forceOpen: searching,
    canEdit,
    onToggle: toggle,
    onSelect: props.onSelect,
    onOpen: props.onOpen,
    onEdit: props.onEdit,
    onDelete: props.onDelete,
    onMenu: props.onMenu,
    onDropInto: props.onDropInto,
  }

  return (
    <aside className="panel sidebar" aria-label={t(locale, 'sidebar.connections')}>
      <header className="sidebar-head">
        <h2>{t(locale, 'sidebar.connections')}</h2>
        <span className="sidebar-spacer" />
        <button
          className="icon-btn"
          type="button"
          title={t(locale, 'sidebar.backupTooltip')}
          aria-label={t(locale, 'sidebar.backupTooltip')}
          onClick={props.onBackup}
        >
          <Icon name="backup" />
        </button>
        <button
          className="icon-btn"
          type="button"
          title={t(locale, 'sidebar.newFolder')}
          aria-label={t(locale, 'sidebar.newFolder')}
          onClick={props.onNewFolder}
          disabled={!canEdit}
        >
          <Icon name="folder-plus" />
        </button>
        <button
          className="icon-btn"
          type="button"
          title={t(locale, 'sidebar.newConnection')}
          aria-label={t(locale, 'sidebar.newConnection')}
          onClick={onNew}
        >
          <Icon name="plus" />
        </button>
      </header>

      <form className="search" onSubmit={quickConnect}>
        <Icon name="terminal" size={15} />
        <input
          name="quick"
          placeholder={t(locale, 'sidebar.quickPlaceholder')}
          aria-label={t(locale, 'sidebar.quickLabel')}
          autoComplete="off"
          spellCheck={false}
          value={quick}
          onChange={(e) => {
            setQuick(e.target.value)
            setQuickError(null)
          }}
        />
        {quick.trim() !== '' && (
          <button
            type="submit"
            className="field-btn"
            title={t(locale, 'sidebar.connectEnter')}
            aria-label={t(locale, 'sidebar.connect')}
          >
            <Icon name="arrow" size={15} />
          </button>
        )}
      </form>
      {quickError && (
        <p className="sidebar-note warn" role="alert">
          {quickError}
        </p>
      )}

      <div className="search">
        <Icon name="search" size={15} />
        <input
          type="search"
          placeholder={t(locale, 'sidebar.searchPlaceholder')}
          aria-label={t(locale, 'sidebar.searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
            if (e.key !== 'Enter') return
            // Sobrou uma so: Enter conecta nela.
            const found = connectionsOf(visible)
            if (searching && found.length === 1) {
              e.preventDefault()
              props.onOpen(found[0] as SavedConnection)
            }
          }}
        />
        {query !== '' && (
          <button
            type="button"
            className="field-btn"
            title={t(locale, 'sidebar.clearSearchEsc')}
            aria-label={t(locale, 'sidebar.clearSearch')}
            onClick={(e) => {
              setQuery('')
              e.currentTarget.parentElement?.querySelector('input')?.focus()
            }}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </div>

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

      <nav
        className="tree"
        role="tree"
        aria-label={t(locale, 'sidebar.listLabel')}
        onKeyDown={onTreeKeys}
        // Soltar fora de uma pasta leva o item para a raiz.
        onDragOver={(e) => {
          if (canEdit && e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          const dragged = draggedItem(e)
          if (dragged) props.onDropInto(dragged, null)
        }}
      >
        {favorites.length > 0 && (
          <div role="group" aria-label={t(locale, 'sidebar.favorites')} className="favorites">
            <h3>{t(locale, 'sidebar.favorites')}</h3>
            {favorites.map((c) => (
              <ConnectionRow key={c.id} connection={c} depth={1} h={handlers} />
            ))}
          </div>
        )}
        {snapshot && tree.length === 0 ? (
          <div className="tree-empty">
            <p>{t(locale, 'sidebar.emptySaved')}</p>
            <button type="button" className="btn primary" onClick={onNew}>
              {t(locale, 'sidebar.newConnection')}
            </button>
          </div>
        ) : snapshot && visible.length === 0 ? (
          <p className="tree-empty">{t(locale, 'sidebar.emptySearch', { query: query.trim() })}</p>
        ) : (
          visible.map((node) => <TreeItem key={node.id} node={node} depth={0} h={handlers} />)
        )}
      </nav>
    </aside>
  )
}
