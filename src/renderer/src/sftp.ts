/** Estado e logica pura do painel SFTP/SCP e da fila de transferencias. */

import type { RemoteEntry, SftpTransferEvent } from '@shared/sftp'

export type SftpSortField = 'name' | 'size' | 'mtime'
export type SftpSortDir = 'asc' | 'desc'

export interface SftpPanelState {
  open: boolean
  cwd: string
  entries: RemoteEntry[]
  loading: boolean
  error: string | null
  sftpUnsupported: boolean
  showHidden: boolean
  filter: string
  sortBy: SftpSortField
  sortDir: SftpSortDir
  selectedPath: string | null
  history: string[]
  historyIndex: number
}

const MAX_HISTORY = 50

export function createPanelState(): SftpPanelState {
  return {
    open: false,
    cwd: '',
    entries: [],
    loading: false,
    error: null,
    sftpUnsupported: false,
    showHidden: false,
    filter: '',
    sortBy: 'name',
    sortDir: 'asc',
    selectedPath: null,
    history: [],
    historyIndex: -1,
  }
}

export function parentRemotePath(cwd: string): string {
  const cleaned = cwd.trim().replace(/\/+$/, '')
  if (cleaned === '' || cleaned === '/') return '/'
  const idx = cleaned.lastIndexOf('/')
  if (idx <= 0) return '/'
  return cleaned.slice(0, idx)
}

export function joinRemotePath(cwd: string, name: string): string {
  const base = cwd.trim().replace(/\/+$/, '')
  const cleanName = name.replace(/^\/+/, '')
  if (base === '' || base === '/') return `/${cleanName}`
  return `${base}/${cleanName}`
}

export function setPanelOpen(state: SftpPanelState, open: boolean): SftpPanelState {
  return state.open === open ? state : { ...state, open }
}

export function beginList(state: SftpPanelState): SftpPanelState {
  return { ...state, loading: true, error: null }
}

export function applyListSuccess(
  state: SftpPanelState,
  path: string,
  entries: RemoteEntry[],
  recordHistory = true,
): SftpPanelState {
  let history = state.history
  let historyIndex = state.historyIndex

  if (recordHistory && history[historyIndex] !== path) {
    const next = [...history.slice(0, historyIndex + 1), path]
    history = next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next
    historyIndex = history.length - 1
  }

  const stillSelected =
    state.selectedPath !== null && entries.some((e) => e.path === state.selectedPath)

  return {
    ...state,
    cwd: path,
    entries,
    loading: false,
    error: null,
    sftpUnsupported: false,
    history,
    historyIndex,
    selectedPath: stillSelected ? state.selectedPath : null,
  }
}

export function applyListError(
  state: SftpPanelState,
  error: string,
  sftpUnsupported = false,
): SftpPanelState {
  return {
    ...state,
    loading: false,
    error,
    sftpUnsupported,
  }
}

export function canGoBack(state: SftpPanelState): boolean {
  return state.historyIndex > 0
}

export function canGoForward(state: SftpPanelState): boolean {
  return state.historyIndex >= 0 && state.historyIndex < state.history.length - 1
}

export function stepHistory(
  state: SftpPanelState,
  delta: -1 | 1,
): { state: SftpPanelState; path: string } | null {
  const nextIndex = state.historyIndex + delta
  const target = state.history[nextIndex]
  if (nextIndex < 0 || target === undefined) return null
  return {
    state: { ...state, historyIndex: nextIndex },
    path: target,
  }
}

export function setFilter(state: SftpPanelState, filter: string): SftpPanelState {
  return state.filter === filter ? state : { ...state, filter }
}

export function toggleHidden(state: SftpPanelState): SftpPanelState {
  return { ...state, showHidden: !state.showHidden }
}

export function setSort(state: SftpPanelState, field: SftpSortField): SftpPanelState {
  if (state.sortBy === field) {
    return { ...state, sortDir: state.sortDir === 'asc' ? 'desc' : 'asc' }
  }
  return { ...state, sortBy: field, sortDir: 'asc' }
}

export function selectEntry(state: SftpPanelState, path: string | null): SftpPanelState {
  return state.selectedPath === path ? state : { ...state, selectedPath: path }
}

export function visibleEntries(state: SftpPanelState): RemoteEntry[] {
  const query = state.filter.trim().toLowerCase()
  const filtered = state.entries.filter((entry) => {
    if (!state.showHidden && entry.name.startsWith('.')) return false
    if (query.length > 0 && !entry.name.toLowerCase().includes(query)) return false
    return true
  })

  const factor = state.sortDir === 'asc' ? 1 : -1
  return [...filtered].sort((a, b) => {
    if (a.kind === 'dir' && b.kind !== 'dir') return -1
    if (a.kind !== 'dir' && b.kind === 'dir') return 1

    let cmp = 0
    if (state.sortBy === 'size') {
      cmp = a.size - b.size
    } else if (state.sortBy === 'mtime') {
      cmp = a.mtime - b.mtime
    }
    if (cmp !== 0) return cmp * factor
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * factor
  })
}

export function stepSelection(state: SftpPanelState, delta: 1 | -1): SftpPanelState {
  const list = visibleEntries(state)
  if (list.length === 0) return state
  const currentIdx =
    state.selectedPath === null ? -1 : list.findIndex((e) => e.path === state.selectedPath)
  const nextIdx =
    currentIdx === -1
      ? delta > 0
        ? 0
        : list.length - 1
      : Math.max(0, Math.min(list.length - 1, currentIdx + delta))
  const next = list[nextIdx]
  return next ? { ...state, selectedPath: next.path } : state
}

export type TransferItem = SftpTransferEvent

export function upsertTransfer(items: TransferItem[], event: SftpTransferEvent): TransferItem[] {
  const idx = items.findIndex((item) => item.transferId === event.transferId)
  if (idx === -1) return [...items, event]
  return items.map((item, i) => (i === idx ? event : item))
}

export function clearCompletedTransfers(items: TransferItem[]): TransferItem[] {
  return items.filter((item) => item.state === 'queued' || item.state === 'active')
}

export function activeTransferCount(items: TransferItem[]): number {
  return items.filter((item) => item.state === 'queued' || item.state === 'active').length
}

export function transferProgressPercent(
  item: Pick<SftpTransferEvent, 'transferred' | 'total' | 'state'>,
): number {
  if (item.state === 'done') return 100
  if (item.total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((item.transferred / item.total) * 100)))
}

export function formatOctalMode(mode: number): string {
  return (mode & 0o7777).toString(8).padStart(3, '0')
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10
  return `${rounded} ${units[idx]}`
}

export interface UploadTarget {
  localPath: string
  remotePath: string
}

export interface UploadConflicts {
  /** Podem ser enviados sem perguntar. */
  free: UploadTarget[]
  /** Existem no servidor, ou nao foi possivel verificar. */
  taken: UploadTarget[]
  unverified: boolean
}

/** Separa os envios que substituiriam algo no servidor. `exists` lanca se a consulta falhar. */
export async function findUploadConflicts(
  targets: UploadTarget[],
  exists: (remotePath: string) => Promise<boolean | null>,
): Promise<UploadConflicts> {
  const free: UploadTarget[] = []
  const taken: UploadTarget[] = []
  let unverified = false
  for (const target of targets) {
    const found = await exists(target.remotePath)
    if (found === false) free.push(target)
    else taken.push(target)
    if (found === null) unverified = true
  }
  return { free, taken, unverified }
}
