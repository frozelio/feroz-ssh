/** Formulario de conexao e de pasta, em funcoes puras. A validacao e a mesma do main. */
import {
  CONNECTION_LIMITS,
  parseConnectionInput,
  type ConnectionInput,
  type Folder,
  type SavedAuth,
  type SavedConnection,
  type SecretPatch,
} from '@shared/connections'
import type { AuthMethod, AuthRequest, Parsed } from '@shared/ssh'
import { uniqueName } from './sessions'
import { buildTree, type TreeNode } from './tree'

export interface ConnectionForm {
  name: string
  host: string
  port: string
  username: string
  method: AuthMethod
  password: string
  keyPath: string
  passphrase: string
  forgetPassword: boolean
  forgetPassphrase: boolean
  /** Vazio = raiz. */
  folderId: string
  notes: string
}

export function emptyForm(): ConnectionForm {
  return {
    name: '',
    host: '',
    port: '22',
    username: '',
    method: 'password',
    password: '',
    keyPath: '',
    passphrase: '',
    forgetPassword: false,
    forgetPassphrase: false,
    folderId: '',
    notes: '',
  }
}

/** Os segredos comecam sempre vazios: o renderer nunca os recebe de volta. */
export function formFromSaved(c: SavedConnection): ConnectionForm {
  return {
    ...emptyForm(),
    name: c.name,
    host: c.host,
    port: String(c.port),
    username: c.username,
    method: c.auth.method,
    keyPath: c.auth.method === 'key' ? c.auth.keyPath : '',
    folderId: c.folderId ?? '',
    notes: c.notes,
  }
}

/** Uma conexao nova com os dados de outra. O nome recebe `suffix` e nao repete os existentes. */
export function duplicateForm(
  source: SavedConnection,
  takenNames: string[],
  suffix: string,
): ConnectionForm {
  // Sobra espaco para o sufixo e para um eventual " (2)".
  const room = CONNECTION_LIMITS.nameMax - suffix.length - 7
  const name = uniqueName(`${source.name.slice(0, room).trim()} (${suffix})`, takenNames)
  return { ...formFromSaved(source), name }
}

/** Vazio = manter o que esta guardado; marcado para apagar = null. */
function secretPatch(form: ConnectionForm): SecretPatch | undefined {
  if (form.method === 'password') {
    if (form.forgetPassword) return { password: null }
    return form.password ? { password: form.password } : undefined
  }
  if (form.method === 'key') {
    if (form.forgetPassphrase) return { passphrase: null }
    return form.passphrase ? { passphrase: form.passphrase } : undefined
  }
  return undefined
}

export function buildConnectionInput(
  form: ConnectionForm,
  existing?: SavedConnection,
  copySecretsFrom?: string,
): Parsed<ConnectionInput> {
  const port = form.port.trim() === '' ? Number.NaN : Number(form.port)
  const host = form.host.trim()
  const auth: SavedAuth =
    form.method === 'key' ? { method: 'key', keyPath: form.keyPath } : { method: form.method }
  const secrets = secretPatch(form)
  return parseConnectionInput({
    ...(existing ? { id: existing.id } : {}),
    name: form.name.trim() || (port === 22 || !host ? host || '-' : `${host}:${form.port.trim()}`),
    host,
    port,
    username: form.username,
    auth,
    folderId: form.folderId || null,
    favorite: existing?.favorite ?? false,
    notes: form.notes,
    ...(secrets ? { secrets } : {}),
    ...(copySecretsFrom ? { copySecretsFrom } : {}),
  })
}

/**
 * A conexao salva passando a usar a autenticacao com que acabou de conectar. O segredo digitado
 * vai junto; o do metodo antigo e apagado pelo main.
 */
export function rememberedInput(
  saved: SavedConnection,
  auth: AuthRequest,
): Parsed<ConnectionInput> {
  return buildConnectionInput(
    {
      ...formFromSaved(saved),
      method: auth.method,
      password: auth.method === 'password' ? auth.password : '',
      keyPath: auth.method === 'key' ? auth.keyPath : '',
      passphrase: auth.method === 'key' ? (auth.passphrase ?? '') : '',
    },
    saved,
  )
}

export interface FolderOption {
  id: string
  name: string
  depth: number
}

/** Pastas na ordem da arvore. `excludeId` tira uma pasta e tudo o que esta dentro dela. */
export function folderOptions(folders: Folder[], excludeId?: string): FolderOption[] {
  const out: FolderOption[] = []
  function walk(nodes: TreeNode[], depth: number) {
    for (const node of nodes) {
      if (node.kind !== 'folder' || node.id === excludeId) continue
      out.push({ id: node.id, name: node.name, depth })
      walk(node.children, depth + 1)
    }
  }
  walk(buildTree(folders, []), 0)
  return out
}
