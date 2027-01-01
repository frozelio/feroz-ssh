import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import type { FileTransferProtocol, RemoteEntry } from '@shared/sftp'
import { useLocale } from '../locale'
import {
  applyListError,
  beginList,
  canGoBack,
  canGoForward,
  findUploadConflicts,
  formatBytes,
  formatOctalMode,
  joinRemotePath,
  parentRemotePath,
  selectEntry,
  setFilter,
  setSort,
  stepHistory,
  stepSelection,
  toggleHidden,
  visibleEntries,
  type SftpPanelState,
  type SftpSortField,
  type TransferItem,
  type UploadConflicts,
  type UploadTarget,
} from '../sftp'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { Icon } from './Icon'
import { Modal } from './Modal'
import { TransferQueue } from './TransferQueue'

interface SftpPanelProps {
  sessionId: string
  state: SftpPanelState
  transfers: TransferItem[]
  onChange(next: SftpPanelState): void
  onNavigate(path?: string, recordHistory?: boolean): void
  onCancelTransfer(transferId: string): void
  onClearCompleted(): void
  onClose(): void
}

type ActiveModal =
  | { kind: 'mkdir' }
  | { kind: 'rename'; entry: RemoteEntry }
  | { kind: 'chmod'; entry: RemoteEntry }
  | { kind: 'delete'; entry: RemoteEntry }
  | { kind: 'scp' }
  | { kind: 'overwrite'; conflicts: UploadConflicts; protocol: FileTransferProtocol | undefined }

function localBasename(localPath: string): string {
  const parts = localPath.split(/[\\/]/)
  return parts[parts.length - 1] || localPath
}

function remoteBasename(remotePath: string): string {
  const parts = remotePath.trim().replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || ''
}

function resolveScpUploadTarget(remoteInput: string, localPath: string, multiple: boolean): string {
  const trimmed = remoteInput.trim()
  if (trimmed.endsWith('/') || multiple) {
    return joinRemotePath(trimmed || '/', localBasename(localPath))
  }
  return trimmed
}

export function SftpPanel({
  sessionId,
  state,
  transfers,
  onChange,
  onNavigate,
  onCancelTransfer,
  onClearCompleted,
  onClose,
}: SftpPanelProps) {
  const locale = useLocale()
  const [pathInput, setPathInput] = useState(state.cwd || '/')
  const [modal, setModal] = useState<ActiveModal | null>(null)
  const [inputVal, setInputVal] = useState('')
  const [modalError, setModalError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [scpPath, setScpPath] = useState('')
  const [scpError, setScpError] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; path: string | null } | null>(null)
  const dragDepth = useRef(0)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (state.cwd) setPathInput(state.cwd)
  }, [state.cwd])

  useEffect(() => {
    if (modal?.kind === 'delete') {
      cancelDeleteRef.current?.focus()
    }
  }, [modal])

  const items = visibleEntries(state)
  const selectedEntry = items.find((e) => e.path === state.selectedPath) ?? null

  const handleBack = () => {
    const stepped = stepHistory(state, -1)
    if (!stepped) return
    onChange(beginList(stepped.state))
    onNavigate(stepped.path, false)
  }

  const handleForward = () => {
    const stepped = stepHistory(state, 1)
    if (!stepped) return
    onChange(beginList(stepped.state))
    onNavigate(stepped.path, false)
  }

  const handleUp = () => {
    const up = parentRemotePath(state.cwd || '/')
    if (up === state.cwd) return
    onNavigate(up, true)
  }

  const handleRefresh = () => {
    onNavigate(state.cwd || undefined, false)
  }

  const handlePathSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const target = pathInput.trim()
    if (target.length > 0) onNavigate(target, true)
  }

  const openMkdir = () => {
    setInputVal('')
    setModalError(null)
    setModal({ kind: 'mkdir' })
  }

  const openRename = (entry: RemoteEntry) => {
    setInputVal(entry.name)
    setModalError(null)
    setModal({ kind: 'rename', entry })
  }

  const openChmod = (entry: RemoteEntry) => {
    setInputVal(formatOctalMode(entry.mode))
    setModalError(null)
    setModal({ kind: 'chmod', entry })
  }

  const openDelete = (entry: RemoteEntry) => {
    setModalError(null)
    setModal({ kind: 'delete', entry })
  }

  const openScpModal = () => {
    setScpError(null)
    setScpPath(selectedEntry ? selectedEntry.path : joinRemotePath(state.cwd || '/', ''))
    setModal({ kind: 'scp' })
  }

  const sendUploads = async (
    targets: UploadTarget[],
    protocol: FileTransferProtocol | undefined,
  ) => {
    if (!window.feroz) return
    for (const target of targets) {
      const res = await window.feroz.sftp.upload({
        sessionId,
        ...target,
        ...(protocol ? { protocol } : {}),
      })
      if (!res.ok) {
        reportUploadError(res.error, protocol)
        return
      }
    }
  }

  const reportUploadError = (error: string, protocol: FileTransferProtocol | undefined) => {
    if (protocol === 'scp') setScpError(error)
    else onChange(applyListError(state, error))
  }

  // Nada que ja exista no servidor e substituido sem o usuario confirmar
  const requestUploads = async (targets: UploadTarget[], protocol?: FileTransferProtocol) => {
    const api = window.feroz
    if (!api) return
    let conflicts: UploadConflicts
    try {
      conflicts = await findUploadConflicts(targets, async (path) => {
        const res = await api.sftp.exists({ sessionId, path, ...(protocol ? { protocol } : {}) })
        if (!res.ok) throw new Error(res.error)
        return res.exists
      })
    } catch (err) {
      reportUploadError((err as Error).message, protocol)
      return
    }
    if (conflicts.taken.length > 0) {
      setModal({ kind: 'overwrite', conflicts, protocol })
      return
    }
    setModal((current) => (current?.kind === 'scp' ? null : current))
    await sendUploads(conflicts.free, protocol)
  }

  const handleScpUpload = async (targetInput: string) => {
    if (!window.feroz) return
    const trimmed = targetInput.trim()
    if (!trimmed) return
    setScpError(null)
    const files = await window.feroz.sftp.pickUploadFiles()
    if (!files || files.length === 0) return
    const targets = files.map((localPath) => ({
      localPath,
      remotePath: resolveScpUploadTarget(trimmed, localPath, files.length > 1),
    }))
    await requestUploads(targets, 'scp')
  }

  const confirmOverwrite = (skipExisting: boolean) => {
    if (modal?.kind !== 'overwrite') return
    const { free, taken } = modal.conflicts
    setModal(null)
    void sendUploads(skipExisting ? free : [...free, ...taken], modal.protocol)
  }

  const handleScpDownload = async (targetInput: string) => {
    if (!window.feroz) return
    const trimmed = targetInput.trim()
    if (!trimmed) return
    setScpError(null)
    const defaultName = remoteBasename(trimmed)
    const localPath = await window.feroz.sftp.pickDownloadPath(
      defaultName ? { defaultName } : undefined,
    )
    if (!localPath) return
    const res = await window.feroz.sftp.download({
      sessionId,
      localPath,
      remotePath: trimmed,
      protocol: 'scp',
    })
    if (!res.ok) {
      setScpError(res.error)
      return
    }
    if (modal?.kind === 'scp') setModal(null)
  }

  const uploadLocalPaths = async (paths: string[]) => {
    if (paths.length === 0) return
    const baseDir = state.cwd || '/'
    await requestUploads(
      paths.map((localPath) => ({
        localPath,
        remotePath: joinRemotePath(baseDir, localBasename(localPath)),
      })),
    )
  }

  const handleUpload = async () => {
    if (!window.feroz) return
    const files = await window.feroz.sftp.pickUploadFiles()
    if (files && files.length > 0) await uploadLocalPaths(files)
  }

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragDepth.current += 1
    setDragActive(true)
  }

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragActive(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepth.current = 0
    setDragActive(false)
    if (!window.feroz || state.sftpUnsupported) return

    const paths: string[] = []
    for (const file of Array.from(e.dataTransfer.files)) {
      const resolved =
        window.feroz.sftp.getDroppedFilePath?.(file) ||
        (file as File & { path?: string }).path ||
        ''
      if (resolved) paths.push(resolved)
    }
    if (paths.length > 0) void uploadLocalPaths(paths)
  }

  const handleDownload = async (entry: RemoteEntry) => {
    if (!window.feroz || entry.kind === 'dir') return
    const localPath = await window.feroz.sftp.pickDownloadPath({ defaultName: entry.name })
    if (!localPath) return
    const res = await window.feroz.sftp.download({
      sessionId,
      localPath,
      remotePath: entry.path,
    })
    if (!res.ok) {
      onChange(applyListError(state, res.error))
    }
  }

  const handleModalSubmit = async () => {
    if (!modal || !window.feroz || busy) return
    setModalError(null)

    if (modal.kind === 'mkdir') {
      const name = inputVal.trim()
      if (!name || name.includes('/')) return
      setBusy(true)
      const res = await window.feroz.sftp.mkdir({
        sessionId,
        path: joinRemotePath(state.cwd || '/', name),
      })
      setBusy(false)
      if (!res.ok) {
        setModalError(res.error)
        return
      }
      setModal(null)
      handleRefresh()
      return
    }

    if (modal.kind === 'rename') {
      const name = inputVal.trim()
      if (!name || name.includes('/')) return
      if (name === modal.entry.name) {
        setModal(null)
        return
      }
      const parentDir = parentRemotePath(modal.entry.path)
      setBusy(true)
      const res = await window.feroz.sftp.rename({
        sessionId,
        oldPath: modal.entry.path,
        newPath: joinRemotePath(parentDir, name),
      })
      setBusy(false)
      if (!res.ok) {
        setModalError(res.error)
        return
      }
      setModal(null)
      handleRefresh()
      return
    }

    if (modal.kind === 'chmod') {
      const trimmed = inputVal.trim()
      if (!/^[0-7]{3,4}$/.test(trimmed)) {
        setModalError(t(locale, 'sftp.dialog.chmodInvalid'))
        return
      }
      const mode = parseInt(trimmed, 8)
      setBusy(true)
      const res = await window.feroz.sftp.chmod({
        sessionId,
        path: modal.entry.path,
        mode,
      })
      setBusy(false)
      if (!res.ok) {
        setModalError(res.error)
        return
      }
      setModal(null)
      handleRefresh()
      return
    }

    if (modal.kind === 'delete') {
      setBusy(true)
      const res = await window.feroz.sftp.remove({
        sessionId,
        path: modal.entry.path,
        isDir: modal.entry.kind === 'dir',
      })
      setBusy(false)
      if (!res.ok) {
        setModalError(res.error)
        return
      }
      setModal(null)
      handleRefresh()
    }
  }

  // Botao direito numa linha: acoes dela. Na area vazia: acoes da pasta.
  const openMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-path]')
    let path = row?.dataset['path'] ?? null
    let { clientX: x, clientY: y } = e
    // Pelo teclado (tecla de menu ou Shift+F10) vale a linha selecionada.
    if (e.button !== 2 && selectedEntry) {
      path = selectedEntry.path
      const box = e.currentTarget.querySelector('[aria-selected="true"]')?.getBoundingClientRect()
      if (box) ({ left: x, bottom: y } = box)
    }
    if (path) onChange(selectEntry(state, path))
    setMenu({ x, y, path })
  }

  const menuItems = (path: string | null): MenuItem[] => {
    const entry = items.find((i) => i.path === path)
    if (!entry) {
      return [
        { label: t(locale, 'sftp.panel.upload'), run: () => void handleUpload() },
        { label: t(locale, 'sftp.panel.newFolder'), run: openMkdir },
        { label: t(locale, 'sftp.panel.refresh'), run: handleRefresh },
      ]
    }
    return [
      entry.kind === 'dir'
        ? { label: t(locale, 'sftp.menu.open'), run: () => onNavigate(entry.path, true) }
        : { label: t(locale, 'sftp.panel.download'), run: () => void handleDownload(entry) },
      { label: t(locale, 'sftp.panel.rename'), run: () => openRename(entry) },
      { label: t(locale, 'sftp.panel.chmod'), run: () => openChmod(entry) },
      {
        label: t(locale, 'sftp.menu.copyPath'),
        run: () => window.feroz?.clipboard.write(entry.path),
      },
      { label: t(locale, 'common.delete'), danger: true, run: () => openDelete(entry) },
    ]
  }

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      onChange(stepSelection(state, 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      onChange(stepSelection(state, -1))
    } else if (e.key === 'Enter' && selectedEntry) {
      e.preventDefault()
      if (selectedEntry.kind === 'dir') onNavigate(selectedEntry.path, true)
      else void handleDownload(selectedEntry)
    } else if (e.key === 'Backspace') {
      e.preventDefault()
      handleUp()
    } else if (e.key === 'F2' && selectedEntry) {
      e.preventDefault()
      openRename(selectedEntry)
    } else if (e.key === 'Delete' && selectedEntry) {
      e.preventDefault()
      openDelete(selectedEntry)
    }
  }

  const renderSortIndicator = (field: SftpSortField) => {
    if (state.sortBy !== field) return null
    return state.sortDir === 'asc' ? ' ↑' : ' ↓'
  }

  return (
    <aside
      className={`sftp-panel${dragActive ? ' drop-active' : ''}`}
      aria-label={t(locale, 'sftp.panel.title')}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="sftp-header">
        <span className="sftp-title">{t(locale, 'sftp.panel.title')}</span>
        <div className="sftp-header-actions">
          <button
            type="button"
            className="icon-btn"
            title={t(locale, 'sftp.panel.back')}
            aria-label={t(locale, 'sftp.panel.back')}
            disabled={!canGoBack(state) || state.loading}
            onClick={handleBack}
          >
            <Icon name="chevron" size={14} />
          </button>
          <button
            type="button"
            className="icon-btn sftp-forward-btn"
            title={t(locale, 'sftp.panel.forward')}
            aria-label={t(locale, 'sftp.panel.forward')}
            disabled={!canGoForward(state) || state.loading}
            onClick={handleForward}
          >
            <Icon name="chevron" size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t(locale, 'sftp.panel.up')}
            aria-label={t(locale, 'sftp.panel.up')}
            disabled={state.loading || !state.cwd || state.cwd === '/'}
            onClick={handleUp}
          >
            <Icon name="arrow-up" size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t(locale, 'sftp.panel.refresh')}
            aria-label={t(locale, 'sftp.panel.refresh')}
            disabled={state.loading}
            onClick={handleRefresh}
          >
            <Icon name="refresh" size={14} />
          </button>
          <button
            type="button"
            className={`icon-btn${state.showHidden ? ' active' : ''}`}
            title={t(locale, 'sftp.panel.hidden')}
            aria-label={t(locale, 'sftp.panel.hidden')}
            aria-pressed={state.showHidden}
            onClick={() => onChange(toggleHidden(state))}
          >
            <Icon name="eye" size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t(locale, 'sftp.panel.close')}
            aria-label={t(locale, 'sftp.panel.close')}
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>

      <form className="sftp-path-bar" onSubmit={handlePathSubmit}>
        <input
          type="text"
          className="sftp-path-input"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          placeholder={t(locale, 'sftp.panel.pathPlaceholder')}
          aria-label={t(locale, 'sftp.panel.pathPlaceholder')}
          spellCheck={false}
        />
      </form>

      <div className="sftp-actions-bar">
        <button
          type="button"
          className="btn sftp-action-btn"
          disabled={state.sftpUnsupported}
          onClick={() => void handleUpload()}
        >
          {t(locale, 'sftp.panel.upload')}
        </button>
        <button
          type="button"
          className="btn sftp-action-btn"
          disabled={!selectedEntry || selectedEntry.kind === 'dir'}
          onClick={() => selectedEntry && void handleDownload(selectedEntry)}
        >
          {t(locale, 'sftp.panel.download')}
        </button>
        <button
          type="button"
          className="btn sftp-action-btn"
          disabled={state.sftpUnsupported}
          onClick={openMkdir}
        >
          {t(locale, 'sftp.panel.newFolder')}
        </button>
        <button
          type="button"
          className="btn sftp-action-btn sftp-scp-btn"
          title={t(locale, 'sftp.scp.title')}
          onClick={openScpModal}
        >
          {t(locale, 'sftp.scp.button')}
        </button>
      </div>

      {!state.sftpUnsupported && (
        <>
          <div className="sftp-filter-bar">
            <input
              type="text"
              className="sftp-filter-input"
              value={state.filter}
              onChange={(e) => onChange(setFilter(state, e.target.value))}
              placeholder={t(locale, 'sftp.panel.filterPlaceholder')}
              aria-label={t(locale, 'sftp.panel.filterPlaceholder')}
              spellCheck={false}
            />
            {state.filter && (
              <button
                type="button"
                className="icon-btn"
                aria-label={t(locale, 'common.close')}
                onClick={() => onChange(setFilter(state, ''))}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>

          {state.error && (
            <div className="sftp-error" role="alert">
              {state.error}
            </div>
          )}

          <div className="sftp-columns">
            <button
              type="button"
              className="sftp-col-btn sftp-col-name"
              onClick={() => onChange(setSort(state, 'name'))}
            >
              {t(locale, 'sftp.panel.colName')}
              {renderSortIndicator('name')}
            </button>
            <button
              type="button"
              className="sftp-col-btn sftp-col-size"
              onClick={() => onChange(setSort(state, 'size'))}
            >
              {t(locale, 'sftp.panel.colSize')}
              {renderSortIndicator('size')}
            </button>
            <span className="sftp-col-mode">{t(locale, 'sftp.panel.colMode')}</span>
          </div>
        </>
      )}

      <div className="sftp-body" onContextMenu={state.sftpUnsupported ? undefined : openMenu}>
        {state.sftpUnsupported ? (
          <div className="sftp-scp-only">
            <p className="sftp-scp-notice" role="status">
              {t(locale, 'sftp.scp.onlyNotice')}
            </p>
            <label className="field">
              <span>{t(locale, 'sftp.scp.remotePath')}</span>
              <input
                type="text"
                value={scpPath}
                onChange={(e) => setScpPath(e.target.value)}
                placeholder={t(locale, 'sftp.scp.remotePathPlaceholder')}
                spellCheck={false}
              />
            </label>
            {scpError && <p className="form-error">{scpError}</p>}
            <div className="sftp-scp-actions">
              <button
                type="button"
                className="btn primary"
                disabled={!scpPath.trim()}
                onClick={() => void handleScpUpload(scpPath)}
              >
                {t(locale, 'sftp.scp.upload')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={!scpPath.trim() || scpPath.trim().endsWith('/')}
                onClick={() => void handleScpDownload(scpPath)}
              >
                {t(locale, 'sftp.scp.download')}
              </button>
            </div>
          </div>
        ) : state.loading && items.length === 0 ? (
          <div className="sftp-empty">{t(locale, 'sftp.panel.loading')}</div>
        ) : items.length === 0 ? (
          <div className="sftp-empty">{t(locale, 'sftp.panel.empty')}</div>
        ) : (
          <ul
            className="sftp-list"
            role="listbox"
            tabIndex={0}
            aria-label={t(locale, 'sftp.panel.title')}
            onKeyDown={handleListKeyDown}
          >
            {items.map((entry) => {
              const selected = state.selectedPath === entry.path
              return (
                <li
                  key={entry.path}
                  data-path={entry.path}
                  className={`sftp-row${selected ? ' selected' : ''}`}
                  role="option"
                  aria-selected={selected}
                  onClick={() => onChange(selectEntry(state, entry.path))}
                  onDoubleClick={() => {
                    if (entry.kind === 'dir') onNavigate(entry.path, true)
                    else void handleDownload(entry)
                  }}
                >
                  <Icon name={entry.kind === 'dir' ? 'folder' : 'file'} size={14} />
                  <span className="sftp-row-name" title={entry.name}>
                    {entry.name}
                  </span>
                  <span className="sftp-row-size">
                    {entry.kind === 'dir' ? '' : formatBytes(entry.size)}
                  </span>
                  <span className="sftp-row-mode">{formatOctalMode(entry.mode)}</span>
                </li>
              )
            })}
          </ul>
        )}
        {dragActive && !state.sftpUnsupported && (
          <div className="sftp-drop-overlay">{t(locale, 'sftp.panel.dropHint')}</div>
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.path)}
          onClose={() => setMenu(null)}
        />
      )}

      <TransferQueue
        items={transfers}
        onCancel={onCancelTransfer}
        onClearCompleted={onClearCompleted}
      />

      {modal?.kind === 'mkdir' && (
        <Modal
          title={t(locale, 'sftp.dialog.newFolderTitle')}
          onClose={() => setModal(null)}
          onSubmit={() => void handleModalSubmit()}
        >
          <label className="field">
            <span>{t(locale, 'sftp.dialog.folderName')}</span>
            <input
              type="text"
              autoFocus
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
            />
          </label>
          {modalError && <p className="form-error">{modalError}</p>}
          <footer className="modal-actions">
            <button type="button" className="btn" onClick={() => setModal(null)}>
              {t(locale, 'common.cancel')}
            </button>
            <button type="submit" className="btn primary" disabled={busy || !inputVal.trim()}>
              {t(locale, 'common.save')}
            </button>
          </footer>
        </Modal>
      )}

      {modal?.kind === 'rename' && (
        <Modal
          title={t(locale, 'sftp.dialog.renameTitle')}
          onClose={() => setModal(null)}
          onSubmit={() => void handleModalSubmit()}
        >
          <label className="field">
            <span>{t(locale, 'sftp.dialog.newName')}</span>
            <input
              type="text"
              autoFocus
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
            />
          </label>
          {modalError && <p className="form-error">{modalError}</p>}
          <footer className="modal-actions">
            <button type="button" className="btn" onClick={() => setModal(null)}>
              {t(locale, 'common.cancel')}
            </button>
            <button type="submit" className="btn primary" disabled={busy || !inputVal.trim()}>
              {t(locale, 'common.save')}
            </button>
          </footer>
        </Modal>
      )}

      {modal?.kind === 'chmod' && (
        <Modal
          title={t(locale, 'sftp.dialog.chmodTitle')}
          onClose={() => setModal(null)}
          onSubmit={() => void handleModalSubmit()}
        >
          <label className="field">
            <span>{t(locale, 'sftp.dialog.chmodOctal')}</span>
            <input
              type="text"
              autoFocus
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
            />
          </label>
          {modalError && <p className="form-error">{modalError}</p>}
          <footer className="modal-actions">
            <button type="button" className="btn" onClick={() => setModal(null)}>
              {t(locale, 'common.cancel')}
            </button>
            <button type="submit" className="btn primary" disabled={busy || !inputVal.trim()}>
              {t(locale, 'common.save')}
            </button>
          </footer>
        </Modal>
      )}

      {modal?.kind === 'delete' && (
        <Modal
          title={t(locale, 'sftp.dialog.deleteTitle')}
          onClose={() => setModal(null)}
          onSubmit={() => void handleModalSubmit()}
        >
          <p>{t(locale, 'sftp.dialog.deleteConfirm', { name: modal.entry.name })}</p>
          {modal.entry.kind === 'dir' && (
            <p className="muted">{t(locale, 'sftp.dialog.deleteDirNote')}</p>
          )}
          {modalError && <p className="form-error">{modalError}</p>}
          <footer className="modal-actions">
            <button
              ref={cancelDeleteRef}
              type="button"
              className="btn"
              onClick={() => setModal(null)}
            >
              {t(locale, 'common.cancel')}
            </button>
            <button type="submit" className="btn danger" disabled={busy}>
              {t(locale, 'common.delete')}
            </button>
          </footer>
        </Modal>
      )}

      {modal?.kind === 'overwrite' && (
        <Modal
          title={t(locale, 'sftp.overwrite.title')}
          onClose={() => setModal(null)}
          onSubmit={() => confirmOverwrite(false)}
        >
          <p>
            {t(
              locale,
              modal.conflicts.unverified ? 'sftp.overwrite.unknown' : 'sftp.overwrite.exists',
            )}
          </p>
          <ul className="muted">
            {modal.conflicts.taken.map((target) => (
              <li key={target.localPath}>{target.remotePath}</li>
            ))}
          </ul>
          <footer className="modal-actions">
            <button type="button" className="btn" autoFocus onClick={() => setModal(null)}>
              {t(locale, 'common.cancel')}
            </button>
            {modal.conflicts.free.length > 0 && (
              <button type="button" className="btn" onClick={() => confirmOverwrite(true)}>
                {t(locale, 'sftp.overwrite.skip')}
              </button>
            )}
            <button type="submit" className="btn danger">
              {t(locale, 'sftp.overwrite.replace')}
            </button>
          </footer>
        </Modal>
      )}

      {modal?.kind === 'scp' && (
        <Modal
          title={t(locale, 'sftp.scp.title')}
          onClose={() => setModal(null)}
          onSubmit={() => void handleScpUpload(scpPath)}
        >
          <label className="field">
            <span>{t(locale, 'sftp.scp.remotePath')}</span>
            <input
              type="text"
              autoFocus
              value={scpPath}
              onChange={(e) => setScpPath(e.target.value)}
              placeholder={t(locale, 'sftp.scp.remotePathPlaceholder')}
              spellCheck={false}
            />
          </label>
          {scpError && <p className="form-error">{scpError}</p>}
          <footer className="modal-actions">
            <button type="button" className="btn" onClick={() => setModal(null)}>
              {t(locale, 'common.cancel')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!scpPath.trim() || scpPath.trim().endsWith('/')}
              onClick={() => void handleScpDownload(scpPath)}
            >
              {t(locale, 'sftp.scp.download')}
            </button>
            <button type="submit" className="btn primary" disabled={!scpPath.trim()}>
              {t(locale, 'sftp.scp.upload')}
            </button>
          </footer>
        </Modal>
      )}
    </aside>
  )
}
