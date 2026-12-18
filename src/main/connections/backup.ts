/**
 * Arquivo de backup do feroz-ssh: pastas e conexoes em JSON e, so se houver senha de backup,
 * os segredos cifrados (scrypt + AES-256-GCM, sem depender da DPAPI). A lista entra como dado
 * autenticado: trocar um endereco no arquivo faz a leitura falhar, em vez de mandar a senha
 * para outro servidor. Sem senha de backup o arquivo nao tem essa protecao.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { t, type Locale } from '@shared/i18n'
import type { ConnectionRecord, Folder } from '@shared/connections'
import { LIMITS as SSH_LIMITS, isRecord, isValidId } from '@shared/ssh'
import { getLocale } from '../locale'
import { parseConnectionsFile } from './store'

export const BACKUP_PASSWORD_MIN = 8
const FORMAT = 'feroz-ssh-backup'
const VERSION = 1
const TEXT_MAX = 32 * 1024 * 1024
// Parametros fixos por versao: nunca vem do arquivo (um arquivo hostil poderia travar o app).
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export interface BackupSecret {
  id: string
  password?: string
  passphrase?: string
}

export interface BackupData {
  folders: Folder[]
  connections: ConnectionRecord[]
  secrets: BackupSecret[]
}

export type ReadBackupResult =
  | { ok: true; data: BackupData }
  | { ok: false; error: string; code: 'invalid' | 'too-new' | 'need-password' | 'wrong-password' }

const authData = (folders: unknown, connections: unknown): Buffer =>
  Buffer.from(JSON.stringify([FORMAT, VERSION, folders, connections]), 'utf8')

const deriveKey = (password: string, salt: Buffer): Buffer =>
  scryptSync(password.normalize('NFC'), salt, 32, SCRYPT)

/** Sem senha de backup, `data.secrets` e ignorado: segredo nenhum vai para o arquivo. */
export function createBackup(data: BackupData, password?: string): string {
  const { folders, connections } = data
  const file: Record<string, unknown> = { format: FORMAT, version: VERSION, folders, connections }
  if (password) {
    const salt = randomBytes(16)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', deriveKey(password, salt), iv)
    cipher.setAAD(authData(folders, connections))
    const body = Buffer.concat([
      cipher.update(JSON.stringify(data.secrets), 'utf8'),
      cipher.final(),
    ])
    file['secrets'] = {
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: body.toString('base64'),
    }
  }
  return JSON.stringify(file, null, 2)
}

function invalidBackup(locale: Locale): ReadBackupResult {
  return {
    ok: false,
    code: 'invalid',
    error: t(locale, 'backup.invalidFile'),
  }
}

/** Le e confere o backup. Nao grava nada. */
export function readBackup(
  text: string,
  password?: string,
  locale: Locale = getLocale(),
): ReadBackupResult {
  if (text.length > TEXT_MAX) return invalidBackup(locale)
  try {
    const raw = JSON.parse(text) as unknown
    if (!isRecord(raw) || raw['format'] !== FORMAT) return invalidBackup(locale)
    const { version, folders, connections, secrets } = raw
    if (typeof version === 'number' && version > VERSION) {
      return {
        ok: false,
        code: 'too-new',
        error: t(locale, 'backup.newerVersion'),
      }
    }
    if (version !== VERSION) return invalidBackup(locale)
    const list = parseConnectionsFile(JSON.stringify({ version: 1, folders, connections }))
    if (list.kind !== 'ok') return invalidBackup(locale)
    const data: BackupData = { ...list.value.state, secrets: [] }
    if (secrets === undefined) return { ok: true, data }
    if (!isRecord(secrets)) return invalidBackup(locale)
    if (!password) {
      return { ok: false, code: 'need-password', error: t(locale, 'backup.needPassword') }
    }
    const bytes = (name: string): Buffer => Buffer.from(String(secrets[name]), 'base64')
    let plain: string
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        deriveKey(password, bytes('salt')),
        bytes('iv'),
        { authTagLength: 16 },
      )
      decipher.setAAD(authData(folders, connections))
      decipher.setAuthTag(bytes('tag'))
      plain = Buffer.concat([decipher.update(bytes('data')), decipher.final()]).toString('utf8')
    } catch {
      return {
        ok: false,
        code: 'wrong-password',
        error: t(locale, 'backup.wrongPasswordOrTampered'),
      }
    }
    const entries = JSON.parse(plain) as unknown
    if (!Array.isArray(entries)) return invalidBackup(locale)
    for (const entry of entries as unknown[]) {
      if (!isRecord(entry) || !isValidId(entry['id'])) return invalidBackup(locale)
      const secret: BackupSecret = { id: entry['id'] }
      for (const field of ['password', 'passphrase'] as const) {
        const value = entry[field]
        if (value === undefined) continue
        if (typeof value !== 'string' || value.length > SSH_LIMITS.passwordMax) {
          return invalidBackup(locale)
        }
        secret[field] = value
      }
      data.secrets.push(secret)
    }
    return { ok: true, data }
  } catch {
    return invalidBackup(locale)
  }
}
