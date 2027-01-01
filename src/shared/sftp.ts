/** Tipos e validacao do contrato SFTP/SCP entre renderer e main. Tudo que vem do renderer e nao confiavel. */

import { DEFAULT_LOCALE, t, type Locale } from './i18n'
import { isIntInRange, isRecord, isValidId, type Parsed } from './ssh'

export type FileTransferProtocol = 'sftp' | 'scp'

export type RemoteEntryKind = 'file' | 'dir' | 'symlink' | 'other'

export interface RemoteEntry {
  name: string
  path: string
  kind: RemoteEntryKind
  size: number
  /** Timestamp de modificacao em milissegundos (epoch). */
  mtime: number
  /** Bits de permissao POSIX (ex.: 0o755). */
  mode: number
}

export type SftpListResult =
  | { ok: true; path: string; entries: RemoteEntry[] }
  | { ok: false; error: string; sftpUnsupported?: boolean }

export type SftpStatResult =
  { ok: true; entry: RemoteEntry } | { ok: false; error: string; sftpUnsupported?: boolean }

export type SftpOpResult = { ok: true } | { ok: false; error: string; sftpUnsupported?: boolean }

export type SftpTransferDirection = 'upload' | 'download'

export type SftpTransferState = 'queued' | 'active' | 'done' | 'error' | 'cancelled'

export interface SftpTransferRequest {
  sessionId: string
  direction: SftpTransferDirection
  localPath: string
  remotePath: string
  protocol?: FileTransferProtocol
}

export type SftpTransferStartResult =
  { ok: true; transferId: string; protocol: FileTransferProtocol } | { ok: false; error: string }

export interface SftpTransferEvent {
  transferId: string
  sessionId: string
  direction: SftpTransferDirection
  protocol: FileTransferProtocol
  localPath: string
  remotePath: string
  state: SftpTransferState
  transferred: number
  total: number
  error?: string
}

export interface SftpListRequest {
  sessionId: string
  path?: string
}

export interface SftpStatRequest {
  sessionId: string
  path: string
}

export interface SftpExistsRequest {
  sessionId: string
  path: string
  protocol?: FileTransferProtocol
}

/** `exists: null` quando o servidor nao permite verificar. */
export type SftpExistsResult = { ok: true; exists: boolean | null } | { ok: false; error: string }

export interface SftpMkdirRequest {
  sessionId: string
  path: string
}

export interface SftpRenameRequest {
  sessionId: string
  oldPath: string
  newPath: string
}

export interface SftpDeleteRequest {
  sessionId: string
  path: string
  isDir?: boolean
}

export interface SftpChmodRequest {
  sessionId: string
  path: string
  mode: number
}

export interface SftpCancelTransferRequest {
  transferId: string
}

export interface SftpPickSaveRequest {
  defaultName?: string
}

export const SFTP_LIMITS = {
  pathMax: 4096,
  modeMin: 0,
  modeMax: 0o7777,
} as const

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export function parseRemotePath(raw: unknown, locale: Locale = DEFAULT_LOCALE): Parsed<string> {
  const path = typeof raw === 'string' ? raw.trim() : ''
  if (path.length === 0 || path.length > SFTP_LIMITS.pathMax || hasControlChars(path)) {
    return { ok: false, error: t(locale, 'sftp.validation.remotePathRequired') }
  }
  return { ok: true, value: path }
}

export function parseLocalPath(raw: unknown, locale: Locale = DEFAULT_LOCALE): Parsed<string> {
  const path = typeof raw === 'string' ? raw.trim() : ''
  if (path.length === 0 || path.length > SFTP_LIMITS.pathMax || path.includes('\0')) {
    return { ok: false, error: t(locale, 'sftp.validation.localPathRequired') }
  }
  return { ok: true, value: path }
}

export function parseTransferProtocol(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<FileTransferProtocol | undefined> {
  if (raw === undefined) return { ok: true, value: undefined }
  if (raw === 'sftp' || raw === 'scp') return { ok: true, value: raw }
  return { ok: false, error: t(locale, 'sftp.validation.protocolInvalid') }
}

function parseSessionField(raw: Record<string, unknown>, locale: Locale): Parsed<string> {
  const sessionId = raw['sessionId']
  if (!isValidId(sessionId)) {
    return { ok: false, error: t(locale, 'sftp.validation.sessionRequired') }
  }
  return { ok: true, value: sessionId }
}

export function parseSftpListRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpListRequest> {
  if (!isRecord(raw)) return { ok: false, error: t(locale, 'sftp.validation.requestInvalid') }
  const sessionId = parseSessionField(raw, locale)
  if (!sessionId.ok) return sessionId

  if (raw['path'] === undefined) {
    return { ok: true, value: { sessionId: sessionId.value } }
  }
  const path = parseRemotePath(raw['path'], locale)
  if (!path.ok) return path
  return { ok: true, value: { sessionId: sessionId.value, path: path.value } }
}

export function parseSftpStatRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpStatRequest> {
  if (!isRecord(raw)) return { ok: false, error: t(locale, 'sftp.validation.requestInvalid') }
  const sessionId = parseSessionField(raw, locale)
  if (!sessionId.ok) return sessionId
  const path = parseRemotePath(raw['path'], locale)
  if (!path.ok) return path
  return { ok: true, value: { sessionId: sessionId.value, path: path.value } }
}

export function parseSftpExistsRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpExistsRequest> {
  const base = parseSftpStatRequest(raw, locale)
  if (!base.ok) return base
  const protocol = parseTransferProtocol((raw as Record<string, unknown>)['protocol'], locale)
  if (!protocol.ok) return protocol
  return {
    ok: true,
    value: { ...base.value, ...(protocol.value ? { protocol: protocol.value } : {}) },
  }
}

export function parseSftpMkdirRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpMkdirRequest> {
  return parseSftpStatRequest(raw, locale)
}

export function parseSftpRenameRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpRenameRequest> {
  if (!isRecord(raw)) return { ok: false, error: t(locale, 'sftp.validation.requestInvalid') }
  const sessionId = parseSessionField(raw, locale)
  if (!sessionId.ok) return sessionId
  const oldPath = parseRemotePath(raw['oldPath'], locale)
  if (!oldPath.ok) return oldPath
  const newPath = parseRemotePath(raw['newPath'], locale)
  if (!newPath.ok) return newPath
  return {
    ok: true,
    value: { sessionId: sessionId.value, oldPath: oldPath.value, newPath: newPath.value },
  }
}

export function parseSftpDeleteRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpDeleteRequest> {
  if (!isRecord(raw)) return { ok: false, error: t(locale, 'sftp.validation.requestInvalid') }
  const sessionId = parseSessionField(raw, locale)
  if (!sessionId.ok) return sessionId
  const path = parseRemotePath(raw['path'], locale)
  if (!path.ok) return path
  const isDir = raw['isDir']
  if (isDir !== undefined && typeof isDir !== 'boolean') {
    return { ok: false, error: t(locale, 'sftp.validation.requestInvalid') }
  }
  return {
    ok: true,
    value:
      isDir === undefined
        ? { sessionId: sessionId.value, path: path.value }
        : { sessionId: sessionId.value, path: path.value, isDir },
  }
}

export function parseSftpChmodRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpChmodRequest> {
  if (!isRecord(raw)) return { ok: false, error: t(locale, 'sftp.validation.requestInvalid') }
  const sessionId = parseSessionField(raw, locale)
  if (!sessionId.ok) return sessionId
  const path = parseRemotePath(raw['path'], locale)
  if (!path.ok) return path
  const mode = raw['mode']
  if (!isIntInRange(mode, SFTP_LIMITS.modeMin, SFTP_LIMITS.modeMax)) {
    return { ok: false, error: t(locale, 'sftp.validation.modeInvalid') }
  }
  return { ok: true, value: { sessionId: sessionId.value, path: path.value, mode } }
}

export function parseSftpTransferRequest(
  raw: unknown,
  direction: SftpTransferDirection,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpTransferRequest> {
  if (!isRecord(raw)) return { ok: false, error: t(locale, 'sftp.validation.requestInvalid') }
  const sessionId = parseSessionField(raw, locale)
  if (!sessionId.ok) return sessionId
  const localPath = parseLocalPath(raw['localPath'], locale)
  if (!localPath.ok) return localPath
  const remotePath = parseRemotePath(raw['remotePath'], locale)
  if (!remotePath.ok) return remotePath
  const protocol = parseTransferProtocol(raw['protocol'], locale)
  if (!protocol.ok) return protocol

  return {
    ok: true,
    value:
      protocol.value === undefined
        ? {
            sessionId: sessionId.value,
            direction,
            localPath: localPath.value,
            remotePath: remotePath.value,
          }
        : {
            sessionId: sessionId.value,
            direction,
            localPath: localPath.value,
            remotePath: remotePath.value,
            protocol: protocol.value,
          },
  }
}

export function parseSftpCancelTransferRequest(
  raw: unknown,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<SftpCancelTransferRequest> {
  if (!isRecord(raw) || !isValidId(raw['transferId'])) {
    return { ok: false, error: t(locale, 'sftp.validation.transferIdRequired') }
  }
  return { ok: true, value: { transferId: raw['transferId'] } }
}

export function parseSftpPickSaveRequest(raw: unknown): Parsed<SftpPickSaveRequest> {
  if (raw === undefined || raw === null) return { ok: true, value: {} }
  if (!isRecord(raw)) return { ok: true, value: {} }
  const defaultName = typeof raw['defaultName'] === 'string' ? raw['defaultName'].trim() : ''
  if (defaultName.length === 0 || defaultName.length > 255 || hasControlChars(defaultName)) {
    return { ok: true, value: {} }
  }
  return { ok: true, value: { defaultName } }
}
