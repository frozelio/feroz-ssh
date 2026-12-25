/**
 * Conexoes salvas: tipos e validacao do contrato entre renderer e main.
 * Tudo que vem do renderer (e tudo que vem de um arquivo em disco) e nao confiavel.
 *
 * Os segredos (senha, senha da chave) NAO fazem parte destes tipos: o renderer so os envia ao salvar
 * e depois so ve se existem (`hasPassword` / `hasPassphrase`). Quem os usa para conectar e o main.
 */
import {
  LIMITS as SSH_LIMITS,
  isIntInRange,
  isRecord,
  isValidId,
  parseHost,
  parsePort,
  type Parsed,
} from './ssh'

export const CONNECTION_LIMITS = {
  nameMax: 100,
  notesMax: 2000,
  foldersMax: 1000,
  connectionsMax: 5000,
  /** Quantos niveis de pastas, contando a pasta mais funda. */
  folderDepthMax: 8,
} as const

/** Como a conexao salva se autentica. O segredo correspondente fica no cofre, nunca aqui. */
export type SavedAuth =
  { method: 'password' } | { method: 'key'; keyPath: string } | { method: 'agent' }

export interface Folder {
  id: string
  name: string
  parentId: string | null
}

export interface ConnectionFields {
  name: string
  host: string
  port: number
  username: string
  auth: SavedAuth
  folderId: string | null
  favorite: boolean
  notes: string
}

/** O que vai para o arquivo de conexoes (sem nenhum segredo). */
export interface ConnectionRecord extends ConnectionFields {
  id: string
  createdAt: string
  updatedAt: string
}

/** O que o renderer enxerga: o registro mais a informacao de que ha segredo guardado. */
export interface SavedConnection extends ConnectionRecord {
  hasPassword: boolean
  hasPassphrase: boolean
}

/**
 * Para onde e como se entra. Um segredo guardado so vale para o mesmo destino: servidor, porta,
 * usuario e metodo (com o mesmo arquivo de chave).
 */
export function sameTarget(
  a: Pick<ConnectionFields, 'host' | 'port' | 'username' | 'auth'>,
  b: Pick<ConnectionFields, 'host' | 'port' | 'username' | 'auth'>,
): boolean {
  const key = (c: typeof a) =>
    JSON.stringify([
      c.host,
      c.port,
      c.username,
      c.auth.method,
      c.auth.method === 'key' ? c.auth.keyPath : '',
    ])
  return key(a) === key(b)
}

export interface ConnectionsSnapshot {
  folders: Folder[]
  connections: SavedConnection[]
  /** Falso se o Windows nao permite cifrar senhas neste computador (senhas nao podem ser salvas). */
  encryptionAvailable: boolean
  /** Se preenchido, o arquivo nao pode ser alterado (por exemplo, e de uma versao mais nova do app). */
  readOnlyReason?: string
  /** Aviso sobre algo que o app teve de consertar ao abrir os dados. */
  notice?: string
}

export type ConnectionsResult =
  | {
      ok: true
      snapshot: ConnectionsSnapshot
      /** Id da conexao ou pasta criada/alterada. */
      id?: string
      /** A conexao foi salva, mas algo secundario nao (por exemplo, a senha). */
      warning?: string
    }
  | { ok: false; error: string }

/**
 * Alteracao de segredos ao salvar: ausente = manter como esta; `null` ou texto vazio = apagar;
 * texto = guardar.
 */
export interface SecretPatch {
  password?: string | null
  passphrase?: string | null
}

export interface BackupPreview {
  folders: number
  /** Quantas conexoes trazem segredo guardado no arquivo. */
  passwords: number
  connections: { id: string; name: string; address: string; exists: boolean }[]
}

type BackupFailure = { ok: false; canceled: true } | { ok: false; canceled?: false; error: string }

export type BackupSaveResult = { ok: true; path: string } | BackupFailure

export type BackupOpenResult =
  | { ok: true; needsPassword: true }
  | { ok: true; needsPassword: false; preview: BackupPreview }
  | BackupFailure

export interface ConnectionInput extends Partial<
  Pick<ConnectionFields, 'port' | 'favorite' | 'notes'>
> {
  /** Presente = alterar a conexao existente; ausente = criar. */
  id?: string
  name: string
  host: string
  username: string
  auth: SavedAuth
  folderId: string | null
  secrets?: SecretPatch
  /** So ao criar: copiar os segredos desta conexao, se o destino for o mesmo. */
  copySecretsFrom?: string
}

export interface FolderInput {
  id?: string
  name: string
  parentId: string | null
}

export interface DeleteFolderRequest {
  id: string
  /** Falso (padrao): recusa se a pasta nao estiver vazia. Verdadeiro: apaga tambem tudo o que ha dentro. */
  cascade: boolean
}

export interface SavedConnectRequest {
  id: string
  cols: number
  rows: number
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

function parseName(raw: unknown, what: string): Parsed<string> {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name.length === 0) return { ok: false, error: `Informe o nome ${what}.` }
  if (name.length > CONNECTION_LIMITS.nameMax) {
    return {
      ok: false,
      error: `O nome ${what} pode ter até ${CONNECTION_LIMITS.nameMax} caracteres.`,
    }
  }
  if (hasControlChars(name)) {
    return { ok: false, error: `O nome ${what} tem caracteres inválidos.` }
  }
  return { ok: true, value: name }
}

function parseNullableId(raw: unknown, what: string): Parsed<string | null> {
  if (raw === null || raw === undefined) return { ok: true, value: null }
  if (!isValidId(raw)) return { ok: false, error: `${what} inválida.` }
  return { ok: true, value: raw }
}

function parseSavedAuth(raw: unknown): Parsed<SavedAuth> {
  if (!isRecord(raw)) return { ok: false, error: 'Método de autenticação inválido.' }
  switch (raw['method']) {
    case 'password':
      return { ok: true, value: { method: 'password' } }
    case 'agent':
      return { ok: true, value: { method: 'agent' } }
    case 'key': {
      const keyPath = typeof raw['keyPath'] === 'string' ? raw['keyPath'].trim() : ''
      if (keyPath.length === 0 || keyPath.length > SSH_LIMITS.pathMax || keyPath.includes('\0')) {
        return { ok: false, error: 'Informe o arquivo da chave privada.' }
      }
      return { ok: true, value: { method: 'key', keyPath } }
    }
    default:
      return { ok: false, error: 'Método de autenticação inválido.' }
  }
}

/** Os campos de uma conexao (sem id, datas nem segredos). Valores omitidos recebem o padrao. */
export function parseConnectionFields(raw: unknown): Parsed<ConnectionFields> {
  if (!isRecord(raw)) return { ok: false, error: 'Conexão inválida.' }
  const name = parseName(raw['name'], 'da conexão')
  if (!name.ok) return name
  const host = parseHost(raw['host'])
  if (!host.ok) return host
  const port = parsePort(raw['port'])
  if (!port.ok) return port
  const username = typeof raw['username'] === 'string' ? raw['username'].trim() : ''
  if (username.length === 0 || username.length > SSH_LIMITS.usernameMax) {
    return { ok: false, error: 'Informe o usuário.' }
  }
  const auth = parseSavedAuth(raw['auth'])
  if (!auth.ok) return auth
  const folderId = parseNullableId(raw['folderId'], 'Pasta')
  if (!folderId.ok) return folderId
  const favorite = raw['favorite'] ?? false
  if (typeof favorite !== 'boolean') return { ok: false, error: 'Favorito inválido.' }
  const notes = raw['notes'] ?? ''
  if (typeof notes !== 'string' || notes.length > CONNECTION_LIMITS.notesMax) {
    return {
      ok: false,
      error: `As anotações podem ter até ${CONNECTION_LIMITS.notesMax} caracteres.`,
    }
  }
  return {
    ok: true,
    value: {
      name: name.value,
      host: host.value,
      port: port.value,
      username,
      auth: auth.value,
      folderId: folderId.value,
      favorite,
      notes,
    },
  }
}

function parseSecretValue(raw: unknown, what: string): Parsed<string | null | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: raw }
  if (typeof raw !== 'string' || raw.length > SSH_LIMITS.passwordMax) {
    return { ok: false, error: `${what} inválida.` }
  }
  return { ok: true, value: raw }
}

function parseSecretPatch(raw: unknown): Parsed<SecretPatch | undefined> {
  if (raw === undefined) return { ok: true, value: undefined }
  if (!isRecord(raw)) return { ok: false, error: 'Segredos inválidos.' }
  const password = parseSecretValue(raw['password'], 'Senha')
  if (!password.ok) return password
  const passphrase = parseSecretValue(raw['passphrase'], 'Senha da chave')
  if (!passphrase.ok) return passphrase
  const patch: SecretPatch = {}
  if (password.value !== undefined) patch.password = password.value
  if (passphrase.value !== undefined) patch.passphrase = passphrase.value
  return { ok: true, value: patch }
}

/** Pedido para criar ou alterar uma conexao (vindo do renderer). */
export function parseConnectionInput(raw: unknown): Parsed<ConnectionInput> {
  if (!isRecord(raw)) return { ok: false, error: 'Conexão inválida.' }
  if (raw['id'] !== undefined && !isValidId(raw['id'])) {
    return { ok: false, error: 'Conexão inválida.' }
  }
  const fields = parseConnectionFields(raw)
  if (!fields.ok) return fields
  const secrets = parseSecretPatch(raw['secrets'])
  if (!secrets.ok) return secrets
  const from = raw['copySecretsFrom']
  if (from !== undefined && !isValidId(from)) return { ok: false, error: 'Conexão inválida.' }
  const input: ConnectionInput = { ...fields.value }
  if (typeof raw['id'] === 'string') input.id = raw['id']
  else if (typeof from === 'string') input.copySecretsFrom = from
  if (secrets.value) input.secrets = secrets.value
  return { ok: true, value: input }
}

export function parseFolderInput(raw: unknown): Parsed<FolderInput> {
  if (!isRecord(raw)) return { ok: false, error: 'Pasta inválida.' }
  if (raw['id'] !== undefined && !isValidId(raw['id'])) {
    return { ok: false, error: 'Pasta inválida.' }
  }
  const name = parseName(raw['name'], 'da pasta')
  if (!name.ok) return name
  const parentId = parseNullableId(raw['parentId'], 'Pasta')
  if (!parentId.ok) return parentId
  const input: FolderInput = { name: name.value, parentId: parentId.value }
  if (typeof raw['id'] === 'string') input.id = raw['id']
  return { ok: true, value: input }
}

export function parseDeleteFolder(raw: unknown): Parsed<DeleteFolderRequest> {
  if (!isRecord(raw) || !isValidId(raw['id'])) return { ok: false, error: 'Pasta inválida.' }
  const cascade = raw['cascade'] ?? false
  if (typeof cascade !== 'boolean') return { ok: false, error: 'Pedido inválido.' }
  return { ok: true, value: { id: raw['id'], cascade } }
}

export function parseSavedConnect(raw: unknown): Parsed<SavedConnectRequest> {
  if (!isRecord(raw) || !isValidId(raw['id'])) return { ok: false, error: 'Conexão inválida.' }
  const cols = raw['cols'] ?? 80
  const rows = raw['rows'] ?? 24
  if (!isIntInRange(cols, 1, SSH_LIMITS.colsMax) || !isIntInRange(rows, 1, SSH_LIMITS.rowsMax)) {
    return { ok: false, error: 'Tamanho de terminal inválido.' }
  }
  return { ok: true, value: { id: raw['id'], cols, rows } }
}

/** Registro vindo de um arquivo: os campos mais id e datas, todos conferidos. */
export function parseConnectionRecord(raw: unknown): Parsed<ConnectionRecord> {
  if (!isRecord(raw) || !isValidId(raw['id'])) return { ok: false, error: 'Registro inválido.' }
  const fields = parseConnectionFields(raw)
  if (!fields.ok) return fields
  const createdAt = raw['createdAt']
  const updatedAt = raw['updatedAt']
  if (
    typeof createdAt !== 'string' ||
    typeof updatedAt !== 'string' ||
    createdAt.length > 40 ||
    updatedAt.length > 40
  ) {
    return { ok: false, error: 'Registro inválido.' }
  }
  return { ok: true, value: { id: raw['id'], ...fields.value, createdAt, updatedAt } }
}

export function parseFolderRecord(raw: unknown): Parsed<Folder> {
  if (!isRecord(raw) || !isValidId(raw['id'])) return { ok: false, error: 'Registro inválido.' }
  const name = parseName(raw['name'], 'da pasta')
  if (!name.ok) return name
  const parentId = parseNullableId(raw['parentId'], 'Pasta')
  if (!parentId.ok) return parentId
  return { ok: true, value: { id: raw['id'], name: name.value, parentId: parentId.value } }
}
