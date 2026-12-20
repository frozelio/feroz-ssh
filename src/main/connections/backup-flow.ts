/**
 * Exportar e importar backup pela tela. O arquivo lido e os segredos ficam so aqui no main; o
 * renderer recebe uma previa, e nada e gravado antes de `apply`.
 */
import { chmodSync, statSync, readFileSync, writeFileSync } from 'node:fs'
import { t } from '@shared/i18n'
import type { BackupOpenResult, BackupSaveResult, ConnectionsResult } from '@shared/connections'
import { getLocale } from '../locale'
import { readBackup, type BackupData } from './backup'
import type { ConnectionService } from './service'

export interface BackupPickers {
  /** Caminho escolhido, ou null se o usuario cancelou. */
  save(): Promise<string | null>
  open(): Promise<string | null>
}

const FILE_MAX = 32 * 1024 * 1024

export class BackupFlow {
  private text: string | null = null
  private data: BackupData | null = null

  constructor(
    private readonly service: ConnectionService,
    private readonly pickers: BackupPickers,
  ) {}

  async export(password?: string): Promise<BackupSaveResult> {
    const built = this.service.exportBackup(password)
    if (!built.ok) return built
    const path = await this.pickers.save()
    if (path === null) return { ok: false, canceled: true }
    try {
      writeFileSync(path, built.text, { encoding: 'utf8', mode: 0o600 })
    } catch {
      return { ok: false, error: t(getLocale(), 'backup.writeError') }
    }
    // `mode` so vale para arquivo novo; ao sobrescrever, restringe o que ja existia.
    try {
      chmodSync(path, 0o600)
    } catch {
      // sistema de arquivos sem permissoes (ex.: pendrive FAT): o backup ja foi gravado
    }
    return { ok: true, path }
  }

  async open(): Promise<BackupOpenResult> {
    this.discard()
    const path = await this.pickers.open()
    if (path === null) return { ok: false, canceled: true }
    try {
      if (statSync(path).size > FILE_MAX) {
        return { ok: false, error: t(getLocale(), 'backup.tooLarge') }
      }
      this.text = readFileSync(path, 'utf8')
    } catch {
      return { ok: false, error: t(getLocale(), 'backup.readError') }
    }
    return this.read()
  }

  unlock(password: string): BackupOpenResult {
    return this.read(password)
  }

  apply(): ConnectionsResult {
    if (!this.data) return { ok: false, error: t(getLocale(), 'backup.pickAgain') }
    const data = this.data
    this.discard()
    return this.service.importBackup(data)
  }

  discard(): void {
    this.text = null
    this.data = null
  }

  private read(password?: string): BackupOpenResult {
    this.data = null
    if (this.text === null) return { ok: false, error: t(getLocale(), 'backup.pickAgain') }
    const result = readBackup(this.text, password)
    if (!result.ok) {
      if (result.code === 'need-password') return { ok: true, needsPassword: true }
      return { ok: false, error: result.error }
    }
    this.data = result.data
    const current = this.service.list()
    const known = new Set(current.ok ? current.snapshot.connections.map((c) => c.id) : [])
    return {
      ok: true,
      needsPassword: false,
      preview: {
        folders: result.data.folders.length,
        passwords: result.data.secrets.length,
        connections: result.data.connections.map((c) => ({
          id: c.id,
          name: c.name,
          address: `${c.username}@${c.host}:${c.port}`,
          exists: known.has(c.id),
        })),
      },
    }
  }
}
