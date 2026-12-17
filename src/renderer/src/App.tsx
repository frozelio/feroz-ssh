import { useCallback, useEffect, useState } from 'react'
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
import { activateTab, closeTab, openTab, type TabsState } from './sessions'
import { connectionStatus, usesSavedAuth } from './tree'
import { ConnectDialog, type ConnectFailure, type ConnectValues } from './components/ConnectDialog'
import { FolderDialog } from './components/FolderDialog'
import { Sidebar } from './components/Sidebar'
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

function useConnections() {
  const [snapshot, setSnapshot] = useState<ConnectionsSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const api = window.feroz
    if (!api) return
    api.connections.list().then(
      (result) => (result.ok ? setSnapshot(result.snapshot) : setError(result.error)),
      () => setError('Não foi possível ler as conexões salvas.'),
    )
  }, [])

  /** Grava pelo main e atualiza a lista. Devolve a mensagem de erro, ou o resultado. */
  const apply = useCallback(async (request: Promise<ConnectionsResult>) => {
    try {
      const result = await request
      if (result.ok) setSnapshot(result.snapshot)
      return result
    } catch {
      return { ok: false, error: 'Não foi possível gravar. Tente de novo.' } as const
    }
  }, [])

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
  } | null>(null)
  const [folderDialog, setFolderDialog] = useState<{ folder?: Folder } | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const { snapshot, error, apply } = useConnections()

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

  async function connect(values: ConnectValues): Promise<ConnectFailure | null> {
    const api = window.feroz
    if (!api) return { error: 'A conexão só funciona dentro do aplicativo.' }
    const saved = dialog?.saved
    const result =
      saved && usesSavedAuth(saved.auth, values.auth)
        ? await api.ssh.connectSaved(saved.id, 100, 30)
        : await api.ssh.connect({ ...values, cols: 100, rows: 30 })
    if (!result.ok) {
      return {
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
        ...(result.hostKeyChange ? { hostKeyChange: result.hostKeyChange } : {}),
      }
    }
    const address = values.port === 22 ? values.host : `${values.host}:${values.port}`
    const name = saved?.name ?? address
    setInfos((prev) => ({
      ...prev,
      [result.id]: {
        id: result.id,
        name,
        host: values.host,
        username: values.username,
        ...(saved ? { connectionId: saved.id } : {}),
      },
    }))
    setTabState((s) => openTab(s, result.id))
    setDialog(null)
    return null
  }

  async function saveConnection(input: ConnectionInput): Promise<string | null> {
    const api = window.feroz
    if (!api) return 'Só é possível salvar dentro do aplicativo.'
    const result = await apply(api.connections.save(input))
    if (!result.ok) return result.error
    setWarning(result.warning ?? null)
    if (result.id) setSelectedId(result.id)
    setDialog(null)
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

  function openSaved(connection: SavedConnection) {
    setSelectedId(connection.id)
    setDialog({ saved: connection })
  }

  const hasTabs = tabs.length > 0

  return (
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
          onEdit={(connection) => setDialog({ editing: connection })}
          onEditFolder={(folder) => setFolderDialog({ folder })}
        />
        <main className="panel main">
          {hasTabs && (
            <Tabs
              tabs={tabs}
              activeId={tabState.activeId}
              onActivate={(id) => setTabState((s) => activateTab(s, id))}
              onClose={close}
            />
          )}
          {hasTabs ? (
            tabs.map((tab) => (
              <SessionPanel
                key={tab.id}
                info={infos[tab.id] as SessionInfo}
                live={live[tab.id] ?? { state: 'connecting' }}
                active={tab.id === tabState.activeId}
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
      <StatusBar sessions={tabs.length} appearance={appearance} onChange={setAppearance} />
      {dialog && (
        <ConnectDialog
          saved={dialog.saved}
          editing={dialog.editing}
          folders={snapshot?.folders ?? []}
          canSave={!!snapshot && !snapshot.readOnlyReason}
          encryptionAvailable={snapshot?.encryptionAvailable ?? true}
          onSave={saveConnection}
          onSubmit={connect}
          onClose={() => setDialog(null)}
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
  )
}
