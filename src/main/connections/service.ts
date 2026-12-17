import type {
  ConnectionInput,
  ConnectionsResult,
  ConnectionsSnapshot,
  DeleteFolderRequest,
  FolderInput,
  SavedConnection,
  SecretPatch,
} from '@shared/connections'
import type { ConnectErrorCode, ConnectRequest } from '@shared/ssh'
import { ConnectionStore, StoreError } from './store'
import { SecretVault, SecretsUnavailableError } from './vault'

export type BuildRequestResult =
  { ok: true; request: ConnectRequest } | { ok: false; error: string; code?: ConnectErrorCode }

const GENERIC_WRITE_ERROR = 'Não foi possível gravar as conexões. Tente de novo.'

/**
 * Junta o arquivo de conexoes (sem segredos) e o cofre de senhas. E o unico lugar que sabe usar
 * os dois: o renderer nunca recebe um segredo de volta, so a informacao de que ele existe.
 */
export class ConnectionService {
  private pruned = false

  constructor(
    private readonly store: ConnectionStore,
    private readonly vault: SecretVault,
  ) {}

  list(): ConnectionsResult {
    return { ok: true, snapshot: this.snapshot() }
  }

  saveConnection(input: ConnectionInput): ConnectionsResult {
    try {
      const { id, secrets, ...fields } = input
      const record = this.store.upsertConnection(
        { port: 22, favorite: false, notes: '', ...fields },
        id,
      )
      // Um segredo que nao serve ao metodo escolhido nao fica guardado a toa.
      const patch: SecretPatch = { ...secrets }
      if (record.auth.method !== 'password') patch.password = null
      if (record.auth.method !== 'key') patch.passphrase = null
      let warning: string | undefined
      try {
        this.vault.set(record.id, patch)
      } catch (err) {
        warning =
          err instanceof SecretsUnavailableError
            ? `A conexão foi salva, mas ${lowerFirst(err.message)}`
            : 'A conexão foi salva, mas não foi possível gravar a senha.'
      }
      return { ok: true, snapshot: this.snapshot(), id: record.id, ...(warning ? { warning } : {}) }
    } catch (err) {
      return this.fail(err)
    }
  }

  deleteConnection(id: string): ConnectionsResult {
    try {
      if (!this.store.deleteConnection(id)) return { ok: false, error: 'Conexão não encontrada.' }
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

  /**
   * Monta o pedido de conexao de uma conexao salva, com os segredos vindos do cofre.
   * O resultado fica no main: nunca atravessa para o renderer.
   */
  buildConnectRequest(id: string, cols: number, rows: number): BuildRequestResult {
    const c = this.store.getConnection(id)
    if (!c) return { ok: false, error: 'Conexão não encontrada.' }
    const base = { host: c.host, port: c.port, username: c.username, cols, rows }
    switch (c.auth.method) {
      case 'password': {
        const { password } = this.vault.get(c.id)
        if (password === undefined) {
          return {
            ok: false,
            code: 'secret-missing',
            error:
              'Esta conexão não tem senha salva neste computador. Informe a senha para conectar.',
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
    return { ok: false, error: GENERIC_WRITE_ERROR }
  }
}

function lowerFirst(text: string): string {
  return text.length > 0 ? text.charAt(0).toLowerCase() + text.slice(1) : text
}
