import { useCallback, useEffect, useRef, useState } from 'react'
import { t, type TranslationKey } from '@shared/i18n'
import type { SessionState } from '@shared/ssh'
import { useLocale } from '../locale'
import { Icon } from './Icon'
import type { Preferences } from '../preferences'
import {
  applyListError,
  applyListSuccess,
  beginList,
  clearCompletedTransfers,
  createPanelState,
  setPanelOpen,
  upsertTransfer,
  type SftpPanelState,
  type TransferItem,
} from '../sftp'
import { SftpPanel } from './SftpPanel'
import { TerminalView } from './TerminalView'

export function EmptyState({ hasSaved, onNew }: { hasSaved: boolean; onNew(): void }) {
  const locale = useLocale()
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name="terminal" size={28} />
      </div>
      <h3>{t(locale, 'workspace.emptyTitle')}</h3>
      <p>{t(locale, hasSaved ? 'workspace.emptyHasSaved' : 'workspace.emptyNoSaved')}</p>
      <button type="button" className="btn primary" onClick={onNew}>
        <Icon name="plus" size={15} />
        {t(locale, 'sidebar.newConnection')}
      </button>
    </div>
  )
}

export interface SessionInfo {
  id: string
  /** Identidade da aba: continua a mesma quando a sessao e reconectada. */
  key: string
  name: string
  host: string
  port: number
  username: string
  /** Conexao salva que abriu a sessao, se foi o caso. */
  connectionId?: string
}

export interface LiveState {
  state: SessionState
  message?: string
  fingerprint?: string
}

function shortFingerprint(fp: string): string {
  return fp.length > 24 ? `${fp.slice(0, 15)}…${fp.slice(-6)}` : fp
}

const STATE_KEY: Record<SessionState, TranslationKey | null> = {
  connecting: 'workspace.connecting',
  connected: null,
  closed: 'workspace.closed',
  error: 'workspace.error',
}

export function SessionPanel({
  info,
  live,
  active,
  preferences,
  onReconnect,
}: {
  info: SessionInfo
  live: LiveState
  active: boolean
  preferences: Preferences
  onReconnect(): void
}) {
  const locale = useLocale()
  const stateKey = STATE_KEY[live.state]
  const notice = live.message ?? (stateKey ? t(locale, stateKey) : null)
  const [sftpState, setSftpState] = useState<SftpPanelState>(() => createPanelState())
  const [transfers, setTransfers] = useState<TransferItem[]>([])
  const listReqSeq = useRef(0)
  const sftpCwdRef = useRef(sftpState.cwd)
  sftpCwdRef.current = sftpState.cwd

  const navigateSftp = useCallback(
    async (targetPath?: string, recordHistory = true) => {
      if (!window.feroz) return
      const seq = ++listReqSeq.current
      setSftpState((prev) => beginList(prev))
      const res = await window.feroz.sftp.list({
        sessionId: info.id,
        ...(targetPath !== undefined ? { path: targetPath } : {}),
      })
      if (seq !== listReqSeq.current) return
      if (res.ok) {
        setSftpState((prev) => applyListSuccess(prev, res.path, res.entries, recordHistory))
      } else {
        setSftpState((prev) => applyListError(prev, res.error, res.sftpUnsupported === true))
      }
    },
    [info.id],
  )

  useEffect(() => {
    if (!window.feroz) return
    return window.feroz.sftp.onTransferEvent((ev) => {
      if (ev.sessionId !== info.id) return
      setTransfers((prev) => upsertTransfer(prev, ev))
      if (ev.state === 'done' && ev.direction === 'upload' && ev.protocol === 'sftp') {
        void navigateSftp(sftpCwdRef.current || undefined, false)
      }
    })
  }, [info.id, navigateSftp])

  useEffect(() => {
    if (
      sftpState.open &&
      live.state === 'connected' &&
      sftpState.cwd === '' &&
      !sftpState.loading
    ) {
      void navigateSftp(undefined, true)
    }
  }, [sftpState.open, sftpState.cwd, sftpState.loading, live.state, navigateSftp])

  const connected = live.state === 'connected'

  return (
    <div className="session" hidden={!active}>
      <div className="session-bar">
        <span className="session-target">
          {info.username}@{info.host}
        </span>
        {live.fingerprint && (
          <span
            className="session-fp"
            title={t(locale, 'workspace.serverKeyFingerprint', { fingerprint: live.fingerprint })}
          >
            {shortFingerprint(live.fingerprint)}
          </span>
        )}
        <span className="session-spacer" />
        <button
          type="button"
          className={`btn sftp-toggle-btn${sftpState.open ? ' active' : ''}`}
          disabled={!connected}
          aria-pressed={sftpState.open}
          onClick={() => setSftpState((prev) => setPanelOpen(prev, !prev.open))}
        >
          <Icon name="folder" size={14} />
          {t(locale, 'sftp.panel.toggle')}
        </button>
      </div>
      {notice && (
        <div className={`session-banner ${live.state}`} role="status">
          <span>{notice}</span>
          {(live.state === 'closed' || live.state === 'error') && (
            <button type="button" className="btn primary" onClick={onReconnect}>
              {t(locale, 'workspace.reconnect')}
            </button>
          )}
        </div>
      )}
      <div className="session-body">
        <TerminalView sessionId={info.id} active={active} preferences={preferences} />
        {sftpState.open && connected && (
          <SftpPanel
            sessionId={info.id}
            state={sftpState}
            transfers={transfers}
            onChange={setSftpState}
            onNavigate={(path, recordHistory) => void navigateSftp(path, recordHistory)}
            onCancelTransfer={(transferId) => window.feroz?.sftp.cancelTransfer(transferId)}
            onClearCompleted={() => setTransfers((prev) => clearCompletedTransfers(prev))}
            onClose={() => setSftpState((prev) => setPanelOpen(prev, false))}
          />
        )}
      </div>
    </div>
  )
}
