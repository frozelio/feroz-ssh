import { useCallback, useEffect, useRef, useState } from 'react'
import { t, tPlural, type Locale } from '@shared/i18n'
import type {
  ConnectionInput,
  ConnectionsResult,
  ConnectionsSnapshot,
  Folder,
  FolderInput,
  SavedConnection,
} from '@shared/connections'
import type { FerozApi } from '@shared/ipc'
import type { SessionState } from '@shared/ssh'
import { applyAppearance, loadAppearance, saveAppearance, type Appearance } from './appearance'
import {
  activateTab,
  closeNeedsConfirm,
  closeTab,
  cycleTab,
  openTab,
  replaceTab,
  tabByNumber,
  tabShortcut,
  uniqueName,
  type TabsState,
} from './sessions'
import { connectionStatus, usesSavedAuth } from './tree'
import { AboutDialog } from './components/AboutDialog'
import { HelpDialog } from './components/HelpDialog'
import { PreferencesDialog } from './components/PreferencesDialog'
import { loadPreferences, savePreferences, type Preferences } from './preferences'
import { rememberedInput } from './connection-form'
import { LocaleProvider } from './locale'
import { BackupDialog } from './components/BackupDialog'
import { ConnectDialog, type ConnectFailure, type ConnectValues } from './components/ConnectDialog'
import { FolderDialog } from './components/FolderDialog'
import { ContextMenu, type MenuItem } from './components/ContextMenu'
import { ConfirmDelete, MoveDialog } from './components/OrganizeDialogs'
import { Sidebar } from './components/Sidebar'
import type { Item } from './components/TreeItem'
import {
  describeDeletion,
  moveConnection,
  moveFolder,
  toggleFavorite,
  type QuickTarget,
} from './organize'
import { StatusBar } from './components/StatusBar'
import { Tabs } from './components/Tabs'
import { EmptyState, SessionPanel, type LiveState, type SessionInfo } from './components/Workspace'

declare global {
  interface Window {
    feroz?: FerozApi
  }
}

const DARK_QUERY = '(prefers-color-scheme: dark)'

function useAppearance(): [Appearance, (next: Appearance) => void] {
  const [appearance, setAppearance] = useState<Appearance>(() => loadAppearance(localStorage))

  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY)
    const apply = () => applyAppearance(appearance, document.documentElement, media.matches)
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [appearance])

  const update = useCallback((next: Appearance) => {
    setAppearance(next)
    saveAppearance(localStorage, next)
  }, [])

  return [appearance, update]
}

function useConnections(locale: Locale) {
  const [snapshot, setSnapshot] = useState<ConnectionsSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const api = window.feroz
    if (!api) return
    api.connections.list().then(
      (result) => (result.ok ? setSnapshot(result.snapshot) : setError(result.error)),
      () => setError(t(locale, 'connections.loadFailed')),
    )
    // Só na abertura; o idioma vale o do momento da leitura.
  }, [])

  /** Grava pelo main e atualiza a lista. Devolve a mensagem de erro, ou o resultado. */
  const apply = useCallback(
    async (request: Promise<ConnectionsResult>) => {
      try {
        const result = await request
        if (result.ok) setSnapshot(result.snapshot)
        return result
      } catch {
        return { ok: false, error: t(locale, 'connections.saveFailed') } as const
      }
    },
    [locale],
  )

  return { snapshot, error, apply }
}

export function App() {
  const [appearance, setAppearance] = useAppearance()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tabState, setTabState] = useState<TabsState>({ openIds: [], activeId: null })
  const [infos, setInfos] = useState<Record<string, SessionInfo>>({})
  // Estado vindo do main. Fica separado porque o primeiro evento pode chegar antes da aba existir.
  const [live, setLive] = useState<Record<string, LiveState>>({})
  const [dialog, setDialog] = useState<{
    saved?: SavedConnection
    editing?: SavedConnection
    duplicating?: SavedConnection
    prefill?: QuickTarget
    /** Aba que esta sendo reconectada. */
    replaceId?: string
  } | null>(null)
  const [menu, setMenu] = useState<{ item: Item; x: number; y: number } | null>(null)
  const [deleting, setDeleting] = useState<Item | null>(null)
  const [moving, setMoving] = useState<Item | null>(null)
  const [folderDialog, setFolderDialog] = useState<{ folder?: Folder } | null>(null)
  const [preferences, setPreferences] = useState(() => loadPreferences(localStorage))
  const [panel, setPanel] = useState<'preferences' | 'about' | 'help' | null>(null)
  const [backupOpen, setBackupOpen] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)
  // Aba esperando a confirmacao para fechar; `focus` devolve o teclado a quem o tinha.
  const [closing, setClosing] = useState<{ id: string; focus: HTMLElement | null } | null>(null)
  const { snapshot, error, apply } = useConnections(preferences.language)

  useEffect(() => {
    document.documentElement.lang = preferences.language
    window.feroz?.app.setLanguage(preferences.language)
  }, [preferences.language])

  const [update, setUpdate] = useState<string | null>(null)
  useEffect(() => {
    if (!preferences.checkUpdates) return
    let current = true
    void window.feroz?.app.checkUpdate().then((found) => {
      if (current) setUpdate(found?.version ?? null)
    })
    return () => {
      current = false
    }
  }, [preferences.checkUpdates])

  useEffect(() => {
    const api = window.feroz
    if (!api) return
    return api.ssh.onState((event) => {
      setLive((prev) => ({
        ...prev,
        [event.id]: {
          state: event.state,
          message: event.message,
          fingerprint: event.fingerprint ?? prev[event.id]?.fingerprint,
        },
      }))
    })
  }, [])

  const tabs = tabState.openIds.flatMap((id) => {
    const info = infos[id]
    return info ? [{ id, name: info.name, status: live[id]?.state ?? 'connecting' }] : []
  })

  const statesByConnection: Record<string, SessionState[]> = {}
  for (const tab of tabs) {
    const connectionId = infos[tab.id]?.connectionId
    if (connectionId) (statesByConnection[connectionId] ??= []).push(tab.status)
  }
  const statuses: Record<string, SessionState> = {}
  for (const [connectionId, states] of Object.entries(statesByConnection)) {
    const status = connectionStatus(states)
    if (status) statuses[connectionId] = status
  }

  // Numero da tentativa em andamento: cancelar ou tentar de novo torna a anterior sem efeito.
  const attempt = useRef(0)

  // O dialogo continua aberto, para trocar a autenticacao e tentar de novo.
  function cancelConnect() {
    attempt.current += 1
    window.feroz?.ssh.cancelConnect()
  }

  async function connect(values: ConnectValues): Promise<ConnectFailure | null> {
    const api = window.feroz
    if (!api) return { error: 'A conexão só funciona dentro do aplicativo.' }
    const saved = dialog?.saved
    const replaceId = dialog?.replaceId
    const mine = ++attempt.current
    // A sessao antiga ja terminou: libera o lugar dela antes de abrir a nova.
    if (replaceId) api.ssh.close(replaceId)
    const result =
      saved && usesSavedAuth(saved.auth, values.auth)
        ? await api.ssh.connectSaved(saved.id, 100, 30)
        : await api.ssh.connect({ ...values, cols: 100, rows: 30 })
    if (mine !== attempt.current) {
      // Conectou no mesmo instante em que o usuario desistiu: fecha sem abrir aba.
      if (result.ok) api.ssh.close(result.id)
      return null
    }
    if (!result.ok) {
      return {
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
        ...(result.hostKeyChange ? { hostKeyChange: result.hostKeyChange } : {}),
      }
    }
    const address = values.port === 22 ? values.host : `${values.host}:${values.port}`
    const name = saved?.name ?? address
    setInfos((prev) => {
      const { [replaceId ?? '']: old, ...rest } = prev
      return {
        ...rest,
        [result.id]: {
          id: result.id,
          key: old?.key ?? result.id,
          name:
            old?.name ??
            uniqueName(
              name,
              Object.values(rest).map((i) => i.name),
            ),
          host: values.host,
          port: values.port,
          username: values.username,
          ...(saved ? { connectionId: saved.id } : {}),
        },
      }
    })
    if (replaceId) {
      setLive((prev) => {
        const { [replaceId]: _removed, ...rest } = prev
        return rest
      })
      setTabState((s) => replaceTab(s, replaceId, result.id))
    } else setTabState((s) => openTab(s, result.id))
    setDialog(null)
    // So depois de conectar: um metodo que falhou nunca substitui o que esta salvo.
    if (saved && values.remember) {
      const input = rememberedInput(saved, values.auth)
      if (input.ok) void change(api.connections.save(input.value))
      else setWarning(input.error)
    }
    return null
  }

  async function saveConnection(input: ConnectionInput, thenConnect = false) {
    const api = window.feroz
    if (!api) return 'Só é possível salvar dentro do aplicativo.'
    const result = await apply(api.connections.save(input))
    if (!result.ok) return result.error
    setWarning(result.warning ?? null)
    if (result.id) setSelectedId(result.id)
    // "Salvar e conectar": o dialogo da conexao salva conecta sozinho e pede so o que faltar.
    const saved = thenConnect
      ? result.snapshot.connections.find((c) => c.id === result.id)
      : undefined
    setDialog((d) =>
      saved ? { saved, ...(d?.replaceId ? { replaceId: d.replaceId } : {}) } : null,
    )
    return null
  }

  async function saveFolder(input: FolderInput): Promise<string | null> {
    const api = window.feroz
    if (!api) return 'Só é possível salvar dentro do aplicativo.'
    const result = await apply(api.connections.saveFolder(input))
    if (!result.ok) return result.error
    setFolderDialog(null)
    return null
  }

  const findConnection = (id: string) => snapshot?.connections.find((c) => c.id === id)
  const findFolder = (id: string) => snapshot?.folders.find((f) => f.id === id)

  /** Gravacao sem dialogo proprio: a falha aparece na barra lateral. */
  async function change(request: Promise<ConnectionsResult>) {
    const result = await apply(request)
    setWarning(result.ok ? (result.warning ?? null) : result.error)
  }

  function moveItem(item: Item, folderId: string | null) {
    const api = window.feroz
    if (!api || !snapshot) return
    if (item.kind === 'folder') {
      const input = moveFolder(snapshot.folders, item.id, folderId)
      if (input) void change(api.connections.saveFolder(input))
    } else {
      const connection = findConnection(item.id)
      const input = connection && moveConnection(connection, folderId)
      if (input) void change(api.connections.save(input))
    }
  }

  function deleteItem(item: Item) {
    const api = window.feroz
    setDeleting(null)
    if (!api) return
    void change(
      item.kind === 'folder'
        ? api.connections.removeFolder({ id: item.id, cascade: true })
        : api.connections.remove(item.id),
    )
  }

  function editItem(item: Item) {
    if (item.kind === 'folder') {
      const folder = findFolder(item.id)
      if (folder) setFolderDialog({ folder })
    } else {
      const editing = findConnection(item.id)
      if (editing) setDialog({ editing })
    }
  }

  function menuItems(item: Item): MenuItem[] {
    const locale = preferences.language
    const canEdit = !!snapshot && !snapshot.readOnlyReason
    const connection = item.kind === 'connection' ? findConnection(item.id) : undefined
    const items: MenuItem[] = []
    if (connection)
      items.push({ label: t(locale, 'menu.connect'), run: () => openSaved(connection) })
    if (!canEdit) return items
    items.push({ label: t(locale, 'menu.edit'), run: () => editItem(item) })
    if (connection) {
      items.push({
        label: t(locale, 'menu.duplicate'),
        run: () => setDialog({ duplicating: connection }),
      })
      items.push({
        label: t(locale, connection.favorite ? 'menu.unfavorite' : 'menu.favorite'),
        run: () => {
          const api = window.feroz
          if (api) void change(api.connections.save(toggleFavorite(connection)))
        },
      })
    }
    items.push({ label: t(locale, 'menu.moveTo'), run: () => setMoving(item) })
    items.push({ label: t(locale, 'menu.delete'), danger: true, run: () => setDeleting(item) })
    return items
  }

  function deletionText(item: Item): { title: string; message: string; action: string } {
    const locale = preferences.language
    if (item.kind === 'connection') {
      return {
        title: t(locale, 'delete.connectionTitle'),
        message: t(locale, 'delete.connectionMessage', {
          name: findConnection(item.id)?.name ?? '',
        }),
        action: t(locale, 'common.delete'),
      }
    }
    const name = findFolder(item.id)?.name ?? ''
    const inside = describeDeletion(item.id, snapshot?.folders ?? [], snapshot?.connections ?? [])
    const parts = [
      inside.connections > 0
        ? tPlural(locale, 'delete.connections.one', 'delete.connections.other', inside.connections)
        : null,
      inside.folders > 0
        ? tPlural(locale, 'delete.subfolders.one', 'delete.subfolders.other', inside.folders)
        : null,
    ].filter(Boolean)
    return parts.length === 0
      ? {
          title: t(locale, 'delete.folderTitle'),
          message: t(locale, 'delete.folderEmptyMessage', { name }),
          action: t(locale, 'common.delete'),
        }
      : {
          title: t(locale, 'delete.folderAllTitle'),
          message: t(locale, 'delete.folderAllMessage', {
            name,
            contents: parts.join(t(locale, 'delete.and')),
          }),
          action: t(locale, 'delete.folderAllAction'),
        }
  }

  const movingFolder = moving?.kind === 'folder' ? findFolder(moving.id) : undefined
  const movingConnection = moving?.kind === 'connection' ? findConnection(moving.id) : undefined

  function close(id: string) {
    window.feroz?.ssh.close(id)
    setTabState((s) => closeTab(s, id))
    setInfos((prev) => {
      const { [id]: _removed, ...rest } = prev
      return rest
    })
    setLive((prev) => {
      const { [id]: _removed, ...rest } = prev
      return rest
    })
  }

  function reconnect(id: string) {
    const info = infos[id]
    if (!info) return
    // Conexao salva que ainda existe usa a senha guardada; o resto pede os dados de novo.
    const saved = info.connectionId ? findConnection(info.connectionId) : undefined
    const prefill = { username: info.username, host: info.host, port: String(info.port) }
    setDialog(saved ? { saved, replaceId: id } : { prefill, replaceId: id })
  }

  function requestClose(id: string) {
    if (!closeNeedsConfirm(live[id]?.state ?? 'connecting')) return close(id)
    const focus = document.activeElement
    setClosing({ id, focus: focus instanceof HTMLElement ? focus : null })
  }

  function cancelClose() {
    closing?.focus?.focus()
    setClosing(null)
  }

  function openSaved(connection: SavedConnection) {
    setSelectedId(connection.id)
    setDialog({ saved: connection })
  }

  const hasTabs = tabs.length > 0
  const modalOpen = !!(
    dialog ||
    folderDialog ||
    deleting ||
    moving ||
    menu ||
    backupOpen ||
    panel ||
    closing
  )

  // Na fase de captura, antes do terminal: senao o xterm mandaria a tecla para o servidor.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const shortcut = tabShortcut(e)
      if (!shortcut || modalOpen) return
      e.preventDefault()
      e.stopPropagation()
      if (shortcut.action === 'new') setDialog({})
      else if (shortcut.action === 'cycle') setTabState((s) => cycleTab(s, shortcut.step))
      else if (shortcut.action === 'number') setTabState((s) => tabByNumber(s, shortcut.n))
      else if (tabState.activeId) requestClose(tabState.activeId)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <LocaleProvider value={preferences.language}>
      <div className="app">
        <div className="workspace">
          <Sidebar
            snapshot={snapshot}
            error={error}
            warning={warning}
            statuses={statuses}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onOpen={openSaved}
            onNew={() => setDialog({})}
            onNewFolder={() => setFolderDialog({})}
            onBackup={() => setBackupOpen(true)}
            onQuickConnect={(prefill) => setDialog({ prefill })}
            onEdit={editItem}
            onDelete={setDeleting}
            onMenu={(item, x, y) => setMenu({ item, x, y })}
            onDropInto={moveItem}
          />
          <main className="panel main">
            {hasTabs && (
              <Tabs
                tabs={tabs}
                activeId={tabState.activeId}
                onActivate={(id) => setTabState((s) => activateTab(s, id))}
                onClose={requestClose}
              />
            )}
            {hasTabs ? (
              tabs.map((tab) => (
                <SessionPanel
                  // Chave estavel: reconectar troca a sessao sem perder o historico do terminal.
                  key={infos[tab.id]?.key}
                  info={infos[tab.id] as SessionInfo}
                  live={live[tab.id] ?? { state: 'connecting' }}
                  active={tab.id === tabState.activeId}
                  preferences={preferences}
                  onReconnect={() => reconnect(tab.id)}
                />
              ))
            ) : (
              <EmptyState
                hasSaved={(snapshot?.connections.length ?? 0) > 0}
                onNew={() => setDialog({})}
              />
            )}
          </main>
        </div>
        <StatusBar
          sessions={tabs.length}
          update={preferences.checkUpdates ? update : null}
          appearance={appearance}
          onChange={setAppearance}
          onPreferences={() => setPanel('preferences')}
          onAbout={() => setPanel('about')}
          onHelp={() => setPanel('help')}
        />
        {panel === 'help' && <HelpDialog onClose={() => setPanel(null)} />}
        {panel === 'about' && <AboutDialog onClose={() => setPanel(null)} />}
        {panel === 'preferences' && (
          <PreferencesDialog
            value={preferences}
            onSave={(next: Preferences) => {
              setPreferences(next)
              savePreferences(localStorage, next)
            }}
            onClose={() => setPanel(null)}
          />
        )}
        {dialog && (
          <ConnectDialog
            key={dialog.saved?.id ?? 'form'}
            saved={dialog.saved}
            editing={dialog.editing}
            duplicating={dialog.duplicating}
            takenNames={snapshot?.connections.map((c) => c.name)}
            prefill={dialog.prefill}
            folders={snapshot?.folders ?? []}
            canSave={!!snapshot && !snapshot.readOnlyReason}
            encryptionAvailable={snapshot?.encryptionAvailable ?? true}
            onSave={saveConnection}
            onSubmit={connect}
            onClose={() => setDialog(null)}
            onCancelConnect={cancelConnect}
          />
        )}
        {menu && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            items={menuItems(menu.item)}
            onClose={() => setMenu(null)}
          />
        )}
        {deleting && (
          <ConfirmDelete
            {...deletionText(deleting)}
            onConfirm={() => deleteItem(deleting)}
            onClose={() => setDeleting(null)}
          />
        )}
        {closing && (
          <ConfirmDelete
            title={t(preferences.language, 'tab.closeTitle')}
            message={t(preferences.language, 'tab.closeMessage', {
              name: infos[closing.id]?.name ?? '',
            })}
            action={t(preferences.language, 'tab.closeTitle')}
            onConfirm={() => {
              setClosing(null)
              close(closing.id)
            }}
            onClose={cancelClose}
          />
        )}
        {moving && (
          <MoveDialog
            name={movingFolder?.name ?? movingConnection?.name ?? ''}
            folders={snapshot?.folders ?? []}
            current={movingFolder?.parentId ?? movingConnection?.folderId ?? null}
            excludeId={movingFolder?.id}
            onMove={(folderId) => {
              moveItem(moving, folderId)
              setMoving(null)
            }}
            onClose={() => setMoving(null)}
          />
        )}
        {backupOpen && (
          <BackupDialog
            onImport={() => apply(window.feroz!.backup.apply())}
            onClose={() => setBackupOpen(false)}
          />
        )}
        {folderDialog && (
          <FolderDialog
            folder={folderDialog.folder}
            folders={snapshot?.folders ?? []}
            onSave={saveFolder}
            onClose={() => setFolderDialog(null)}
          />
        )}
      </div>
    </LocaleProvider>
  )
}
