import { randomUUID } from 'node:crypto'
import {
  CONNECTION_LIMITS,
  parseConnectionRecord,
  parseFolderRecord,
  type ConnectionFields,
  type ConnectionRecord,
  type Folder,
} from '@shared/connections'
import { isRecord } from '@shared/ssh'
import { loadJsonFile, saveJsonFile, type ParseOutcome } from '../json-file'

/** Versao do formato do arquivo de conexoes. Ao mudar o formato, some 1 e escreva a migracao. */
export const CURRENT_VERSION = 1

/** `MIGRATIONS[n]` converte os dados da versao n para a versao n + 1. */
export type Migration = (data: Record<string, unknown>) => Record<string, unknown>
export const MIGRATIONS: Readonly<Record<number, Migration>> = {}

export type MigrateOutcome =
  | { kind: 'ok'; data: Record<string, unknown> }
  | { kind: 'invalid' }
  | { kind: 'too-new'; version: number }

/** Leva os dados lidos do arquivo ate a versao atual, uma versao de cada vez. */
export function migrateData(
  raw: unknown,
  current: number = CURRENT_VERSION,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
): MigrateOutcome {
  if (!isRecord(raw)) return { kind: 'invalid' }
  const version = raw['version']
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { kind: 'invalid' }
  }
  if (version > current) return { kind: 'too-new', version }
  let data: Record<string, unknown> = raw
  for (let v = version; v < current; v++) {
    const migrate = migrations[v]
    if (!migrate) return { kind: 'invalid' }
    try {
      data = { ...migrate(data), version: v + 1 }
    } catch {
      return { kind: 'invalid' }
    }
  }
  return { kind: 'ok', data }
}

interface State {
  folders: Folder[]
  connections: ConnectionRecord[]
}

interface Parsed {
  state: State
  /** Quantas referencias quebradas foram consertadas ao ler. */
  repairs: number
}

/** Conserta o que da para consertar sem perder dados: pasta pai inexistente ou ciclo vira "raiz". */
function repairReferences(state: State): Parsed {
  let repairs = 0
  const ids = new Set(state.folders.map((f) => f.id))
  const folders = state.folders.map((f) => {
    if (f.parentId !== null && !ids.has(f.parentId)) {
      repairs++
      return { ...f, parentId: null }
    }
    return f
  })
  const byId = new Map(folders.map((f) => [f.id, f]))
  for (const start of folders) {
    const seen = new Set<string>([start.id])
    let cursor = byId.get(start.id)?.parentId ?? null
    while (cursor !== null) {
      if (seen.has(cursor)) {
        const current = byId.get(start.id)
        if (current) byId.set(start.id, { ...current, parentId: null })
        repairs++
        break
      }
      seen.add(cursor)
      cursor = byId.get(cursor)?.parentId ?? null
    }
  }
  const fixedFolders = folders.map((f) => byId.get(f.id) ?? f)
  const connections = state.connections.map((c) => {
    if (c.folderId !== null && !ids.has(c.folderId)) {
      repairs++
      return { ...c, folderId: null }
    }
    return c
  })
  return { state: { folders: fixedFolders, connections }, repairs }
}

/** Le e confere o texto do arquivo. Qualquer coisa fora do formato e "invalid". */
export function parseConnectionsFile(
  text: string,
  current: number = CURRENT_VERSION,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
): ParseOutcome<Parsed> {
  const migrated = migrateData(JSON.parse(text) as unknown, current, migrations)
  if (migrated.kind !== 'ok') return migrated
  const { folders: rawFolders, connections: rawConnections } = migrated.data
  if (!Array.isArray(rawFolders) || !Array.isArray(rawConnections)) return { kind: 'invalid' }
  if (
    rawFolders.length > CONNECTION_LIMITS.foldersMax ||
    rawConnections.length > CONNECTION_LIMITS.connectionsMax
  ) {
    return { kind: 'invalid' }
  }
  const folders: Folder[] = []
  const connections: ConnectionRecord[] = []
  const used = new Set<string>()
  for (const raw of rawFolders) {
    const f = parseFolderRecord(raw)
    if (!f.ok || used.has(f.value.id)) return { kind: 'invalid' }
    used.add(f.value.id)
    folders.push(f.value)
  }
  for (const raw of rawConnections) {
    const c = parseConnectionRecord(raw)
    if (!c.ok || used.has(c.value.id)) return { kind: 'invalid' }
    used.add(c.value.id)
    connections.push(c.value)
  }
  return { kind: 'ok', value: repairReferences({ folders, connections }) }
}

export type StoreErrorCode = 'not-found' | 'read-only' | 'not-empty' | 'cycle' | 'depth' | 'limit'

/** Erro esperado de uma operacao; a mensagem ja esta em portugues e e segura para mostrar. */
export class StoreError extends Error {
  constructor(
    readonly code: StoreErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'StoreError'
  }
}

export interface StoreDeps {
  now?: () => Date
  newId?: () => string
}

export class ConnectionStore {
  private state: State = { folders: [], connections: [] }
  private loaded = false
  private readOnly: string | null = null
  private noticeText: string | null = null
  private readonly now: () => Date
  private readonly newId: () => string

  constructor(
    private readonly filePath: string,
    deps: StoreDeps = {},
  ) {
    this.now = deps.now ?? (() => new Date())
    this.newId = deps.newId ?? (() => randomUUID())
  }

  get readOnlyReason(): string | null {
    this.load()
    return this.readOnly
  }

  get notice(): string | null {
    this.load()
    return this.noticeText
  }

  folders(): Folder[] {
    this.load()
    return this.state.folders
  }

  connections(): ConnectionRecord[] {
    this.load()
    return this.state.connections
  }

  getConnection(id: string): ConnectionRecord | undefined {
    return this.connections().find((c) => c.id === id)
  }

  upsertConnection(fields: ConnectionFields, id?: string): ConnectionRecord {
    this.assertWritable()
    if (fields.folderId !== null && !this.state.folders.some((f) => f.id === fields.folderId)) {
      throw new StoreError('not-found', 'Pasta não encontrada.')
    }
    const stamp = this.now().toISOString()
    if (id !== undefined) {
      const old = this.getConnection(id)
      if (!old) throw new StoreError('not-found', 'Conexão não encontrada.')
      const record: ConnectionRecord = { ...old, ...fields, updatedAt: stamp }
      this.commit({
        ...this.state,
        connections: this.state.connections.map((c) => (c.id === id ? record : c)),
      })
      return record
    }
    if (this.state.connections.length >= CONNECTION_LIMITS.connectionsMax) {
      throw new StoreError('limit', 'Há conexões demais salvas.')
    }
    const record: ConnectionRecord = {
      id: this.newId(),
      ...fields,
      createdAt: stamp,
      updatedAt: stamp,
    }
    this.commit({ ...this.state, connections: [...this.state.connections, record] })
    return record
  }

  deleteConnection(id: string): boolean {
    this.assertWritable()
    if (!this.getConnection(id)) return false
    this.commit({
      ...this.state,
      connections: this.state.connections.filter((c) => c.id !== id),
    })
    return true
  }

  upsertFolder(input: { name: string; parentId: string | null }, id?: string): Folder {
    this.assertWritable()
    const { folders } = this.state
    if (input.parentId !== null && !folders.some((f) => f.id === input.parentId)) {
      throw new StoreError('not-found', 'Pasta de destino não encontrada.')
    }
    if (id !== undefined) {
      const old = folders.find((f) => f.id === id)
      if (!old) throw new StoreError('not-found', 'Pasta não encontrada.')
      if (input.parentId === id || this.descendantIds(id).has(input.parentId ?? '')) {
        throw new StoreError('cycle', 'Não dá para mover uma pasta para dentro dela mesma.')
      }
      this.assertDepth(input.parentId, this.height(id))
      const record: Folder = { ...old, name: input.name, parentId: input.parentId }
      this.commit({ ...this.state, folders: folders.map((f) => (f.id === id ? record : f)) })
      return record
    }
    if (folders.length >= CONNECTION_LIMITS.foldersMax) {
      throw new StoreError('limit', 'Há pastas demais.')
    }
    this.assertDepth(input.parentId, 1)
    const record: Folder = { id: this.newId(), name: input.name, parentId: input.parentId }
    this.commit({ ...this.state, folders: [...folders, record] })
    return record
  }

  /**
   * Apaga uma pasta. Sem `cascade`, recusa se houver algo dentro. Devolve os ids das conexoes
   * que foram apagadas junto (para o chamador limpar os segredos delas).
   */
  deleteFolder(id: string, cascade: boolean): { folders: number; connectionIds: string[] } {
    this.assertWritable()
    if (!this.state.folders.some((f) => f.id === id)) {
      throw new StoreError('not-found', 'Pasta não encontrada.')
    }
    const doomed = this.descendantIds(id)
    doomed.add(id)
    const inside = this.state.connections.filter(
      (c) => c.folderId !== null && doomed.has(c.folderId),
    )
    const itemCount = doomed.size - 1 + inside.length
    if (!cascade && itemCount > 0) {
      throw new StoreError(
        'not-empty',
        `A pasta não está vazia (${itemCount} ${itemCount === 1 ? 'item' : 'itens'}). Mova ou apague o conteúdo, ou escolha apagar tudo.`,
      )
    }
    this.commit({
      folders: this.state.folders.filter((f) => !doomed.has(f.id)),
      connections: this.state.connections.filter(
        (c) => c.folderId === null || !doomed.has(c.folderId),
      ),
    })
    return { folders: doomed.size, connectionIds: inside.map((c) => c.id) }
  }

  /**
   * Junta o que veio de um backup, numa gravacao so: mesmo id atualiza, id novo acrescenta,
   * nada e apagado.
   */
  merge(folders: readonly Folder[], connections: readonly ConnectionRecord[]): void {
    this.assertWritable()
    const join = <T extends { id: string }>(old: T[], incoming: readonly T[]): T[] => [
      ...new Map([...old, ...incoming].map((item) => [item.id, item])).values(),
    ]
    const next: State = {
      folders: join(this.state.folders, folders),
      connections: join(this.state.connections, connections),
    }
    if (
      next.folders.length > CONNECTION_LIMITS.foldersMax ||
      next.connections.length > CONNECTION_LIMITS.connectionsMax
    ) {
      throw new StoreError('limit', 'O backup passaria do limite de pastas ou conexões.')
    }
    const folderIds = new Set(next.folders.map((f) => f.id))
    if (next.connections.some((c) => folderIds.has(c.id))) {
      throw new StoreError('limit', 'O backup tem identificadores que conflitam com os atuais.')
    }
    const { state } = repairReferences(next)
    const byId = new Map(state.folders.map((f) => [f.id, f]))
    for (const folder of state.folders) {
      let depth = 0
      for (let f: Folder | undefined = folder; f; f = byId.get(f.parentId ?? '')) depth++
      if (depth > CONNECTION_LIMITS.folderDepthMax) {
        throw new StoreError(
          'depth',
          `As pastas passariam de ${CONNECTION_LIMITS.folderDepthMax} níveis.`,
        )
      }
    }
    this.commit(state)
  }

  /** Ids de todas as pastas dentro de `id` (sem incluir ela mesma). */
  private descendantIds(id: string): Set<string> {
    const out = new Set<string>()
    const queue = [id]
    while (queue.length > 0) {
      const current = queue.pop() as string
      for (const f of this.state.folders) {
        if (f.parentId === current && !out.has(f.id)) {
          out.add(f.id)
          queue.push(f.id)
        }
      }
    }
    return out
  }

  /** Niveis de pastas da raiz ate `id`, contando ele (0 para a raiz). */
  private depthOf(id: string | null): number {
    let depth = 0
    let cursor = id
    const byId = new Map(this.state.folders.map((f) => [f.id, f]))
    while (cursor !== null && depth <= CONNECTION_LIMITS.folderDepthMax * 2) {
      depth++
      cursor = byId.get(cursor)?.parentId ?? null
    }
    return depth
  }

  /** Quantos niveis a pasta ocupa com tudo o que tem dentro (uma pasta sozinha = 1). */
  private height(id: string): number {
    const children = this.state.folders.filter((f) => f.parentId === id)
    return 1 + children.reduce((max, c) => Math.max(max, this.height(c.id)), 0)
  }

  private assertDepth(parentId: string | null, subtreeHeight: number): void {
    if (this.depthOf(parentId) + subtreeHeight > CONNECTION_LIMITS.folderDepthMax) {
      throw new StoreError(
        'depth',
        `As pastas podem ter até ${CONNECTION_LIMITS.folderDepthMax} níveis.`,
      )
    }
  }

  private assertWritable(): void {
    this.load()
    if (this.readOnly) throw new StoreError('read-only', this.readOnly)
  }

  /** Grava primeiro; so depois de gravar a memoria passa a valer. Se a gravacao falhar, nada muda. */
  private commit(next: State): void {
    saveJsonFile(
      this.filePath,
      { version: CURRENT_VERSION, folders: next.folders, connections: next.connections },
      { backup: true },
    )
    this.state = next
  }

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    const outcome = loadJsonFile(this.filePath, (text) => parseConnectionsFile(text))
    switch (outcome.kind) {
      case 'missing':
        return
      case 'too-new':
        this.readOnly =
          'Estas conexões foram salvas por uma versão mais nova do feroz-ssh. Atualize o app; nada será alterado enquanto isso.'
        return
      case 'io-error':
        this.readOnly =
          'Não foi possível ler o arquivo de conexões (outro programa pode estar usando). Nada será alterado; feche e abra o app de novo.'
        return
      case 'reset':
        this.noticeText =
          'O arquivo de conexões estava danificado e não pôde ser recuperado. Uma cópia dele foi guardada ao lado, e a lista começou vazia.'
        return
      case 'ok': {
        this.state = outcome.value.state
        const notes: string[] = []
        if (outcome.recoveredFromBackup) {
          notes.push(
            'O arquivo de conexões estava danificado. Foi restaurada a cópia anterior; as últimas alterações podem ter sido perdidas.',
          )
        }
        if (outcome.value.repairs > 0) {
          notes.push(
            'Algumas pastas ou conexões apontavam para pastas que não existem e foram movidas para o início da lista.',
          )
        }
        this.noticeText = notes.length > 0 ? notes.join(' ') : null
      }
    }
  }
}
