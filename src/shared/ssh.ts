/** Tipos e validacao do contrato SSH entre renderer e main. Tudo que vem do renderer e nao confiavel. */

import { DEFAULT_LOCALE, t, type Locale } from './i18n'

export type SessionState = 'connecting' | 'connected' | 'closed' | 'error'

/** Como o usuario se autentica. Os segredos viajam so do renderer para o main, uma vez. */
export type AuthRequest =
  | { method: 'password'; password: string }
  | { method: 'key'; keyPath: string; passphrase?: string }
  | { method: 'agent' }

export type AuthMethod = AuthRequest['method']

export interface ConnectRequest {
  host: string
  port: number
  username: string
  auth: AuthRequest
  cols: number
  rows: number
}

/** Motivo da falha quando a interface precisa reagir de um jeito especifico. */
export type ConnectErrorCode =
  | 'host-key-changed'
  | 'host-key-rejected'
  | 'passphrase-required'
  | 'passphrase-wrong'
  | 'key-invalid'
  | 'agent-unavailable'
  | 'auth-cancelled'
  | 'secret-missing'

/** A chave do servidor mudou desde a ultima vez. As impressoes digitais sao publicas. */
export interface HostKeyChange {
  stored: string
  received: string
  keyType: string
}

export type ConnectResult =
  | { ok: true; id: string }
  | { ok: false; error: string; code?: ConnectErrorCode; hostKeyChange?: HostKeyChange }

export interface SshStateEvent {
  id: string
  state: SessionState
  /** Mensagem legivel (pt-BR) quando o estado e "error" ou "closed". Nunca contem senha. */
  message?: string
  /** Impressao digital SHA256 da chave do servidor, quando conhecida. */
  fingerprint?: string
}

export interface SshDataEvent {
  id: string
  data: string
}

/** Pergunta que o main faz ao usuario no meio da conexao. */
export type PromptEvent =
  | {
      requestId: string
      kind: 'host-key'
      host: string
      port: number
      keyType: string
      fingerprint: string
    }
  | {
      requestId: string
      kind: 'interactive'
      host: string
      name: string
      instructions: string
      prompts: { text: string; echo: boolean }[]
    }

export const LIMITS = {
  hostMax: 253,
  usernameMax: 128,
  passwordMax: 1024,
  pathMax: 1024,
  promptAnswerMax: 1024,
  promptCountMax: 20,
  colsMax: 500,
  rowsMax: 200,
  writeMax: 1024 * 1024,
} as const

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
}

export function isValidId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 64 && /^[\w-]+$/.test(v)
}

export function parseHost(raw: unknown, locale: Locale = DEFAULT_LOCALE): Parsed<string> {
  const host = typeof raw === 'string' ? raw.trim() : ''
  if (host.length === 0 || host.length > LIMITS.hostMax || /\s/.test(host)) {
    return { ok: false, error: t(locale, 'ssh.validation.hostRequired') }
  }
  return { ok: true, value: host }
}

export function parsePort(raw: unknown, locale: Locale = DEFAULT_LOCALE): Parsed<number> {
  const port = raw ?? 22
  if (!isIntInRange(port, 1, 65535)) {
    return { ok: false, error: t(locale, 'ssh.validation.portRange') }
  }
  return { ok: true, value: port }
}

function parseAuth(raw: unknown): Parsed<AuthRequest> {
  if (!isRecord(raw)) return { ok: false, error: 'Método de autenticação inválido.' }
  switch (raw['method']) {
    case 'password': {
      const password = raw['password']
      if (typeof password !== 'string' || password.length > LIMITS.passwordMax) {
        return { ok: false, error: 'Senha inválida.' }
      }
      return { ok: true, value: { method: 'password', password } }
    }
    case 'key': {
      const keyPath = typeof raw['keyPath'] === 'string' ? raw['keyPath'].trim() : ''
      if (keyPath.length === 0 || keyPath.length > LIMITS.pathMax || keyPath.includes('\0')) {
        return { ok: false, error: 'Informe o arquivo da chave privada.' }
      }
      const passphrase = raw['passphrase']
      if (
        passphrase !== undefined &&
        (typeof passphrase !== 'string' || passphrase.length > LIMITS.passwordMax)
      ) {
        return { ok: false, error: 'Senha da chave inválida.' }
      }
      return {
        ok: true,
        value: passphrase ? { method: 'key', keyPath, passphrase } : { method: 'key', keyPath },
      }
    }
    case 'agent':
      return { ok: true, value: { method: 'agent' } }
    default:
      return { ok: false, error: 'Método de autenticação inválido.' }
  }
}

export function parseConnectRequest(raw: unknown): Parsed<ConnectRequest> {
  if (!isRecord(raw)) return { ok: false, error: 'Pedido de conexão inválido.' }
  const host = parseHost(raw['host'])
  if (!host.ok) return host
  const port = parsePort(raw['port'])
  if (!port.ok) return port
  const username = typeof raw['username'] === 'string' ? raw['username'].trim() : ''
  if (username.length === 0 || username.length > LIMITS.usernameMax) {
    return { ok: false, error: 'Informe o usuário.' }
  }
  const auth = parseAuth(raw['auth'])
  if (!auth.ok) return auth
  const cols = raw['cols'] ?? 80
  const rows = raw['rows'] ?? 24
  if (!isIntInRange(cols, 1, LIMITS.colsMax) || !isIntInRange(rows, 1, LIMITS.rowsMax)) {
    return { ok: false, error: 'Tamanho de terminal inválido.' }
  }
  return {
    ok: true,
    value: { host: host.value, port: port.value, username, auth: auth.value, cols, rows },
  }
}

/** Servidor + porta (usado ao esquecer uma chave de servidor). */
export function parseHostTarget(raw: unknown): Parsed<{ host: string; port: number }> {
  if (!isRecord(raw)) return { ok: false, error: 'Servidor inválido.' }
  const host = parseHost(raw['host'])
  if (!host.ok) return host
  const port = parsePort(raw['port'])
  if (!port.ok) return port
  return { ok: true, value: { host: host.value, port: port.value } }
}

/** Resposta do usuario a uma pergunta do main. O tipo do valor e conferido pelo main, que sabe o que perguntou. */
export function parsePromptAnswer(raw: unknown): Parsed<{ requestId: string; value: unknown }> {
  if (!isRecord(raw) || !isValidId(raw['requestId'])) {
    return { ok: false, error: 'Resposta inválida.' }
  }
  return { ok: true, value: { requestId: raw['requestId'], value: raw['value'] } }
}

export function parseWrite(raw: unknown): Parsed<{ id: string; data: string }> {
  if (!isRecord(raw) || !isValidId(raw['id']) || typeof raw['data'] !== 'string') {
    return { ok: false, error: 'Escrita inválida.' }
  }
  if (raw['data'].length > LIMITS.writeMax) return { ok: false, error: 'Dados grandes demais.' }
  return { ok: true, value: { id: raw['id'], data: raw['data'] } }
}

export function parseResize(raw: unknown): Parsed<{ id: string; cols: number; rows: number }> {
  if (
    !isRecord(raw) ||
    !isValidId(raw['id']) ||
    !isIntInRange(raw['cols'], 1, LIMITS.colsMax) ||
    !isIntInRange(raw['rows'], 1, LIMITS.rowsMax)
  ) {
    return { ok: false, error: 'Redimensionamento inválido.' }
  }
  return { ok: true, value: { id: raw['id'], cols: raw['cols'], rows: raw['rows'] } }
}

export function parseId(raw: unknown): Parsed<{ id: string }> {
  if (!isRecord(raw) || !isValidId(raw['id'])) return { ok: false, error: 'Sessão inválida.' }
  return { ok: true, value: { id: raw['id'] } }
}
