import { t, type TranslationKey } from '@shared/i18n'
import type { SessionState } from '@shared/ssh'
import { useLocale } from '../locale'
import { Icon } from './Icon'
import type { Preferences } from '../preferences'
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
      <TerminalView sessionId={info.id} active={active} preferences={preferences} />
    </div>
  )
}
