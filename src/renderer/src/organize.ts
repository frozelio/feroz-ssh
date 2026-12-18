/** Organizar a lista (mover, favoritar, apagar) e a conexao rapida, em funcoes puras. */
import { DEFAULT_LOCALE, type Locale } from '@shared/i18n'
import type { ConnectionInput, Folder, FolderInput, SavedConnection } from '@shared/connections'
import { parseHost, parsePort, type Parsed } from '@shared/ssh'
import { folderOptions } from './connection-form'

export interface QuickTarget {
  username: string
  host: string
  port: string
}

/** Aceita `usuario@servidor:porta`; usuario e porta sao opcionais. IPv6 com porta usa colchetes. */
export function parseQuickConnect(
  text: string,
  locale: Locale = DEFAULT_LOCALE,
): Parsed<QuickTarget> {
  const trimmed = text.trim()
  const at = trimmed.lastIndexOf('@')
  const username = at >= 0 ? trimmed.slice(0, at) : ''
  let host = trimmed.slice(at + 1)
  let port = '22'
  const bracketed = /^\[([^\]]+)\](?::(.*))?$/.exec(host)
  if (bracketed) {
    host = bracketed[1] as string
    port = bracketed[2] ?? '22'
  } else if (host.split(':').length === 2) {
    ;[host = '', port = ''] = host.split(':')
  }
  const parsedHost = parseHost(host, locale)
  if (!parsedHost.ok) return parsedHost
  const parsedPort = parsePort(port === '' ? Number.NaN : Number(port), locale)
  if (!parsedPort.ok) return parsedPort
  return { ok: true, value: { username, host: parsedHost.value, port: String(parsedPort.value) } }
}

/** A conexao como pedido de gravacao, sem segredos (o main mantem os guardados). */
function asInput(c: SavedConnection): ConnectionInput {
  const { id, name, host, port, username, auth, folderId, favorite, notes } = c
  return { id, name, host, port, username, auth, folderId, favorite, notes }
}

/** null = nao ha o que mudar. */
export function moveConnection(
  c: SavedConnection,
  folderId: string | null,
): ConnectionInput | null {
  return c.folderId === folderId ? null : { ...asInput(c), folderId }
}

export function toggleFavorite(c: SavedConnection): ConnectionInput {
  return { ...asInput(c), favorite: !c.favorite }
}

/** null = nao ha o que mudar, ou o destino e a propria pasta ou uma filha dela. */
export function moveFolder(
  folders: Folder[],
  id: string,
  parentId: string | null,
): FolderInput | null {
  const folder = folders.find((f) => f.id === id)
  if (!folder || folder.parentId === parentId) return null
  if (parentId !== null && !folderOptions(folders, id).some((f) => f.id === parentId)) return null
  return { id, name: folder.name, parentId }
}

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })

export function favoritesOf(connections: SavedConnection[]): SavedConnection[] {
  return connections.filter((c) => c.favorite).sort((a, b) => collator.compare(a.name, b.name))
}

/** Quantas subpastas e conexoes seriam apagadas junto com a pasta. */
export function describeDeletion(
  id: string,
  folders: Folder[],
  connections: SavedConnection[],
): { folders: number; connections: number } {
  const kept = new Set(folderOptions(folders, id).map((f) => f.id))
  const doomed = new Set(folders.filter((f) => !kept.has(f.id)).map((f) => f.id))
  return {
    folders: Math.max(0, doomed.size - 1),
    connections: connections.filter((c) => c.folderId !== null && doomed.has(c.folderId)).length,
  }
}
