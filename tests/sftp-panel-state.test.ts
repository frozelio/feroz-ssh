import { describe, expect, it } from 'vitest'
import type { RemoteEntry, SftpTransferEvent } from '@shared/sftp'
import {
  activeTransferCount,
  applyListError,
  applyListSuccess,
  beginList,
  canGoBack,
  canGoForward,
  clearCompletedTransfers,
  createPanelState,
  formatBytes,
  formatOctalMode,
  joinRemotePath,
  parentRemotePath,
  selectEntry,
  setFilter,
  setPanelOpen,
  setSort,
  stepHistory,
  stepSelection,
  toggleHidden,
  transferProgressPercent,
  upsertTransfer,
  visibleEntries,
} from '../src/renderer/src/sftp'

const entries: RemoteEntry[] = [
  { name: '.env', path: '/app/.env', kind: 'file', size: 120, mtime: 1000, mode: 0o600 },
  { name: 'zebra.log', path: '/app/zebra.log', kind: 'file', size: 5000, mtime: 3000, mode: 0o644 },
  { name: 'alpha.txt', path: '/app/alpha.txt', kind: 'file', size: 200, mtime: 2000, mode: 0o644 },
  { name: 'docs', path: '/app/docs', kind: 'dir', size: 0, mtime: 1500, mode: 0o755 },
  { name: 'bin', path: '/app/bin', kind: 'dir', size: 0, mtime: 2500, mode: 0o755 },
]

describe('sftp panel state', () => {
  it('calcula caminhos pai e juncoes POSIX', () => {
    expect(parentRemotePath('')).toBe('/')
    expect(parentRemotePath('/')).toBe('/')
    expect(parentRemotePath('/home')).toBe('/')
    expect(parentRemotePath('/home/ana/docs/')).toBe('/home/ana')

    expect(joinRemotePath('/', 'etc')).toBe('/etc')
    expect(joinRemotePath('/home/ana/', '/notes.txt')).toBe('/home/ana/notes.txt')
  })

  it('controla historico de navegacao (voltar e avancar) e erros', () => {
    let state = setPanelOpen(createPanelState(), true)
    expect(state.open).toBe(true)

    state = beginList(state)
    expect(state.loading).toBe(true)

    state = applyListSuccess(state, '/home', entries)
    state = applyListSuccess(state, '/app', entries)
    expect(canGoBack(state)).toBe(true)
    expect(canGoForward(state)).toBe(false)

    const back = stepHistory(state, -1)
    expect(back?.path).toBe('/home')
    if (!back) return
    state = applyListSuccess(back.state, back.path, entries, false)
    expect(canGoBack(state)).toBe(false)
    expect(canGoForward(state)).toBe(true)

    const fwd = stepHistory(state, 1)
    expect(fwd?.path).toBe('/app')

    const errState = applyListError(state, 'Sem SFTP', true)
    expect(errState.loading).toBe(false)
    expect(errState.error).toBe('Sem SFTP')
    expect(errState.sftpUnsupported).toBe(true)
  })

  it('filtra ocultos, busca por nome e ordena mantendo pastas no topo', () => {
    let state = applyListSuccess(createPanelState(), '/app', entries)

    // Padrao: ocultos fora, pastas primeiro por nome asc
    expect(visibleEntries(state).map((e) => e.name)).toEqual([
      'bin',
      'docs',
      'alpha.txt',
      'zebra.log',
    ])

    // Mostrar ocultos
    state = toggleHidden(state)
    expect(visibleEntries(state).map((e) => e.name)).toEqual([
      'bin',
      'docs',
      '.env',
      'alpha.txt',
      'zebra.log',
    ])

    // Ordenar por tamanho desc (pastas continuam no topo)
    state = setSort(state, 'size')
    state = setSort(state, 'size')
    expect(visibleEntries(state).map((e) => e.name)).toEqual([
      'docs',
      'bin',
      'zebra.log',
      'alpha.txt',
      '.env',
    ])

    // Filtro por texto
    state = setFilter(state, 'ALPHA')
    expect(visibleEntries(state).map((e) => e.name)).toEqual(['alpha.txt'])
  })

  it('navega selecao por teclado sem sair dos limites', () => {
    let state = applyListSuccess(createPanelState(), '/app', entries)
    state = stepSelection(state, 1)
    expect(state.selectedPath).toBe('/app/bin')

    state = stepSelection(state, 1)
    expect(state.selectedPath).toBe('/app/docs')

    state = stepSelection(state, -1)
    expect(state.selectedPath).toBe('/app/bin')

    state = stepSelection(state, -1)
    expect(state.selectedPath).toBe('/app/bin')

    state = selectEntry(state, null)
    state = stepSelection(state, -1)
    expect(state.selectedPath).toBe('/app/zebra.log')
  })
})

describe('sftp transfer queue helpers', () => {
  const baseEvent: SftpTransferEvent = {
    transferId: 't1',
    sessionId: 's1',
    direction: 'upload',
    protocol: 'sftp',
    localPath: 'C:\\a.bin',
    remotePath: '/a.bin',
    state: 'queued',
    transferred: 0,
    total: 1000,
  }

  it('atualiza fila, conta ativas, limpa concluidas e formata progresso', () => {
    let items = upsertTransfer([], baseEvent)
    items = upsertTransfer(items, { ...baseEvent, state: 'active', transferred: 500 })
    items = upsertTransfer(items, {
      ...baseEvent,
      transferId: 't2',
      protocol: 'scp',
      state: 'done',
      transferred: 100,
      total: 100,
    })

    expect(items).toHaveLength(2)
    expect(activeTransferCount(items)).toBe(1)
    expect(transferProgressPercent(items[0]!)).toBe(50)
    expect(transferProgressPercent(items[1]!)).toBe(100)

    const remaining = clearCompletedTransfers(items)
    expect(remaining.map((i) => i.transferId)).toEqual(['t1'])

    expect(formatOctalMode(0o100755)).toBe('755')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB')
  })
})
