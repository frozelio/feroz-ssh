import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import {
  sameTarget,
  type ConnectionInput,
  type ConnectionRecord,
  type ConnectionsResult,
  type ConnectionsSnapshot,
  type DeleteFolderRequest,
  type FolderInput,
  type SavedConnection,
  type SecretPatch,
} from '@shared/connections'
import { t } from '@shared/i18n'
import type { ConnectErrorCode, ConnectRequest } from '@shared/ssh'
import { getLocale } from '../locale'
import { expandHome } from '../ssh/auth'
import { BACKUP_PASSWORD_MIN, createBackup, type BackupData, type BackupSecret } from './backup'
import { ConnectionStore, StoreError } from './store'
import { SecretVault, SecretsUnavailableError } from './vault'

export type BuildRequestResult =
  { ok: true; request: ConnectRequest } | { ok: false; error: string; code?: ConnectErrorCode }

function joinWarnings(...parts: (string | undefined)[]): string | undefined {
  return parts.filter(Boolean).join(' ') || undefined
}

/** `C:\\...`, `\\\\servidor\\...` ou `~\\...`: caminhos que so existem no Windows. */
function isWindowsPath(path: string): boolean {
  return /^([a-z]:[\\/]|\\\\|~\\)/i.test(path)
}

/** Algum bit de grupo ou de outros. Arquivo ausente ou ilegivel aparece ao conectar. */
function isOpenToOthers(path: string): boolean {
  try {
    return (statSync(path).mode & 0o077) !== 0
  } catch {
    return false
  }
}

/**
 * Junta o arquivo de conexoes (sem segredos) e o cofre de senhas. E o unico lugar que sabe usar
 * os dois: o renderer nunca recebe um segredo de volta, so a informacao de que ele existe.
 */
export class ConnectionService {
  private pruned = false

  constructor(
    private readonly store: ConnectionStore,
    private readonly vault: SecretVault,
    private readonly platform: string = process.platform,
  ) {}

  list(): ConnectionsResult {
    return { ok: true, snapshot: this.snapshot() }
  }

  saveConnection(input: ConnectionInput): ConnectionsResult {
    try {
      const { id, secrets, copySecretsFrom, ...fields } = input
      const record = this.store.upsertConnection(
        { port: 22, favorite: false, notes: '', ...fields },
        id,
      )
      // Um segredo que nao serve ao metodo escolhido nao fica guardado a toa.
      const patch: SecretPatch = { ...this.copiedSecrets(copySecretsFrom, record), ...secrets }
      if (record.auth.method !== 'password') patch.password = null
      if (record.auth.method !== 'key') patch.passphrase = null
      let warning: string | undefined
      try {
        this.vault.set(record.id, patch)
      } catch (err) {
        const locale = getLocale()
        warning =
          err instanceof SecretsUnavailableError
            ? t(locale, 'connections.savedWithoutSecretDetail', {
                detail: locale === 'pt-BR' ? lowerFirst(err.message) : err.message,
              })
            : t(locale, 'connections.savedWithoutSecret')
      }
      warning = joinWarnings(warning, this.keyWarnings([record]))
      return { ok: true, snapshot: this.snapshot(), id: record.id, ...(warning ? { warning } : {}) }
    } catch (err) {
      return this.fail(err)
    }
  }

  deleteConnection(id: string): ConnectionsResult {
    try {
      if (!this.store.deleteConnection(id)) {
        return { ok: false, error: t(getLocale(), 'connections.notFound') }
      }
      this.removeSecrets([id])
      return { ok: true, snapshot: this.snapshot() }
    } catch (err) {
      return this.fail(err)
    }
  }

  saveFolder(input: FolderInput): ConnectionsResult {
    try {
      const { id, ...fields } = input
      const folder = this.store.upsertFolder(fields, id)
      return { ok: true, snapshot: this.snapshot(), id: folder.id }
    } catch (err) {
      return this.fail(err)
    }
  }

  deleteFolder(request: DeleteFolderRequest): ConnectionsResult {
    try {
      const removed = this.store.deleteFolder(request.id, request.cascade)
      this.removeSecrets(removed.connectionIds)
      return { ok: true, snapshot: this.snapshot() }
    } catch (err) {
      return this.fail(err)
    }
  }

  /** Texto do arquivo de backup. Sem senha de backup, vai sem nenhum segredo. */
  exportBackup(password?: string): { ok: true; text: string } | { ok: false; error: string } {
    if (password && password.length < BACKUP_PASSWORD_MIN) {
      return {
        ok: false,
        error: t(getLocale(), 'backup.passwordTooShort', { min: BACKUP_PASSWORD_MIN }),
      }
    }
    const connections = this.store.connections()
    const secrets: BackupSecret[] = password
      ? connections
          .map((c) => ({ id: c.id, ...this.vault.get(c.id) }))
          .filter((s) => s.password !== undefined || s.passphrase !== undefined)
      : []
    const folders = this.store.folders()
    return { ok: true, text: createBackup({ folders, connections, secrets }, password) }
  }

  /** Grava um backup ja lido por `readBackup` (e confirmado pelo usuario). */
  importBackup(data: BackupData): ConnectionsResult {
    try {
      // Se o destino de uma conexao mudou, a senha guardada aqui nao pode ir para o novo.
      const moved = data.connections.filter((c) => {
        const old = this.store.getConnection(c.id)
        return old !== undefined && !sameTarget(old, c)
      })
      this.store.merge(data.folders, data.connections)
      this.removeSecrets(moved.map((c) => c.id))
      let failed = 0
      for (const { id, ...patch } of data.secrets) {
        if (!data.connections.some((c) => c.id === id)) continue
        try {
          this.vault.set(id, patch)
        } catch {
          failed++
        }
      }
      const warning = joinWarnings(
        failed > 0 ? t(getLocale(), 'connections.importedPartialSecrets') : undefined,
        this.keyWarnings(data.connections),
      )
      return { ok: true, snapshot: this.snapshot(), ...(warning ? { warning } : {}) }
    } catch (err) {
      return this.fail(err)
    }
  }

  /**
   * Monta o pedido de conexao de uma conexao salva, com os segredos vindos do cofre.
   * O resultado fica no main: nunca atravessa para o renderer.
   */
  buildConnectRequest(id: string, cols: number, rows: number): BuildRequestResult {
    const c = this.store.getConnection(id)
    if (!c) return { ok: false, error: t(getLocale(), 'connections.notFound') }
    const base = { host: c.host, port: c.port, username: c.username, cols, rows }
    switch (c.auth.method) {
      case 'password': {
        const { password } = this.vault.get(c.id)
        if (password === undefined) {
          return {
            ok: false,
            code: 'secret-missing',
            error: t(getLocale(), 'connections.secretMissing'),
          }
        }
        return { ok: true, request: { ...base, auth: { method: 'password', password } } }
      }
      case 'key': {
        const { passphrase } = this.vault.get(c.id)
        return {
          ok: true,
          request: {
            ...base,
            auth: {
              method: 'key',
              keyPath: c.auth.keyPath,
              ...(passphrase !== undefined ? { passphrase } : {}),
            },
          },
        }
      }
      case 'agent':
        return { ok: true, request: { ...base, auth: { method: 'agent' } } }
    }
  }

  /** Segredos da conexao de origem de uma copia; nada se o destino mudou. */
  private copiedSecrets(from: string | undefined, record: ConnectionRecord): SecretPatch {
    const source = from ? this.store.getConnection(from) : undefined
    return source && sameTarget(source, record) ? this.vault.get(source.id) : {}
  }

  /** Fora do Windows: avisa sobre chaves que nao vao servir ou que estao expostas. Nada e alterado. */
  private keyWarnings(connections: readonly Pick<ConnectionRecord, 'name' | 'auth'>[]): string {
    if (this.platform === 'win32') return ''
    const windowsPaths: string[] = []
    const openKeys: string[] = []
    for (const { name, auth } of connections) {
      if (auth.method !== 'key') continue
      if (isWindowsPath(auth.keyPath)) windowsPaths.push(name)
      else if (isOpenToOthers(expandHome(auth.keyPath, homedir()))) openKeys.push(name)
    }
    const locale = getLocale()
    return [
      windowsPaths.length > 0
        ? t(locale, 'connections.windowsKeyPaths', { names: windowsPaths.join(', ') })
        : '',
      openKeys.length > 0
        ? t(locale, 'connections.keyOpenPermissions', { names: openKeys.join(', ') })
        : '',
    ]
      .filter(Boolean)
      .join(' ')
  }

  private snapshot(): ConnectionsSnapshot {
    this.pruneOnce()
    const connections: SavedConnection[] = this.store.connections().map((c) => {
      const has = this.vault.has(c.id)
      return { ...c, hasPassword: has.password, hasPassphrase: has.passphrase }
    })
    const notices = [this.store.notice, this.vault.notice].filter((n): n is string => n !== null)
    const readOnlyReason = this.store.readOnlyReason
    return {
      folders: this.store.folders(),
      connections,
      encryptionAvailable: this.vault.cipherAvailable,
      ...(readOnlyReason ? { readOnlyReason } : {}),
      ...(notices.length > 0 ? { notice: notices.join(' ') } : {}),
    }
  }

  /** Na primeira leitura, apaga segredos de conexoes que nao existem mais (sobras de falhas antigas). */
  private pruneOnce(): void {
    if (this.pruned) return
    this.pruned = true
    if (this.store.readOnlyReason) return
    try {
      this.vault.prune(new Set(this.store.connections().map((c) => c.id)))
    } catch {
      // sobras nao atrapalham; tenta de novo na proxima abertura
    }
  }

  private removeSecrets(ids: string[]): void {
    for (const id of ids) {
      try {
        this.vault.remove(id)
      } catch {
        // sobra no cofre; e apagada na proxima abertura
      }
    }
  }

  private fail(err: unknown): ConnectionsResult {
    if (err instanceof StoreError) return { ok: false, error: err.message }
    return { ok: false, error: t(getLocale(), 'connections.writeError') }
  }
}

function lowerFirst(text: string): string {
  return text.length > 0 ? text.charAt(0).toLowerCase() + text.slice(1) : text
}
