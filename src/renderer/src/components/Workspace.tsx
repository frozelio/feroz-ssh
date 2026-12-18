import type { SessionState } from '@shared/ssh'
import { Icon } from './Icon'
import type { Preferences } from '../preferences'
import { TerminalView } from './TerminalView'

export function EmptyState({ hasSaved, onNew }: { hasSaved: boolean; onNew(): void }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name="terminal" size={28} />
      </div>
      <h3>Nenhuma sessão aberta</h3>
      <p>
        {hasSaved
          ? 'Dê um duplo clique numa conexão ao lado, ou abra uma nova.'
          : 'Crie uma conexão para abrir um terminal SSH.'}
      </p>
      <button type="button" className="btn primary" onClick={onNew}>
        <Icon name="plus" size={15} />
        Nova conexão
      </button>
    </div>
  )
}

export interface SessionInfo {
  id: string
  name: string
  host: string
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

const STATE_TEXT: Record<SessionState, string | null> = {
  connecting: 'Conectando…',
  connected: null,
  closed: 'Conexão encerrada.',
  error: 'Não foi possível manter a conexão.',
}

export function SessionPanel({
  info,
  live,
  active,
  preferences,
}: {
  info: SessionInfo
  live: LiveState
  active: boolean
  preferences: Preferences
}) {
  const notice = live.message ?? STATE_TEXT[live.state]
  return (
    <div className="session" hidden={!active}>
      <div className="session-bar">
        <span className="session-target">
          {info.username}@{info.host}
        </span>
        {live.fingerprint && (
          <span
            className="session-fp"
            title={`Impressão digital da chave do servidor: ${live.fingerprint}`}
          >
            {shortFingerprint(live.fingerprint)}
          </span>
        )}
        <span className="session-spacer" />
      </div>
      {notice && (
        <div className={`session-banner ${live.state}`} role="status">
          {notice}
        </div>
      )}
      <TerminalView sessionId={info.id} active={active} preferences={preferences} />
    </div>
  )
}
