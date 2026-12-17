import type { SecretPatch } from '@shared/connections'
import { isValidId } from '@shared/ssh'
import { loadJsonFile, saveJsonFile, type ParseOutcome } from '../json-file'
import { migrateData } from './store'

/**
 * Cofre de segredos (senhas e senhas de chave). Fica num arquivo proprio, separado das conexoes,
 * e tudo o que e gravado passa antes por uma cifra do sistema (no Windows, a DPAPI via safeStorage).
 * Nunca ha um "plano B" em texto puro: sem cifra disponivel, o segredo simplesmente nao e salvo.
 */
export interface SecretCipher {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export class SecretsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SecretsUnavailableError'
  }
}

type Field = 'password' | 'passphrase'
const FIELDS: readonly Field[] = ['password', 'passphrase']

/** Valores cifrados, em base64. */
type Entry = Partial<Record<Field, string>>

const VAULT_VERSION = 1
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
const CIPHERTEXT_MAX = 16384

function parseVaultFile(text: string): ParseOutcome<Map<string, Entry>> {
  const migrated = migrateData(JSON.parse(text) as unknown, VAULT_VERSION, {})
  if (migrated.kind !== 'ok') return migrated
  const list = migrated.data['entries']
  if (!Array.isArray(list)) return { kind: 'invalid' }
  const entries = new Map<string, Entry>()
  for (const raw of list as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return { kind: 'invalid' }
    const r = raw as Record<string, unknown>
    if (!isValidId(r['id']) || entries.has(r['id'])) return { kind: 'invalid' }
    const entry: Entry = {}
    for (const field of FIELDS) {
      const value = r[field]
      if (value === undefined) continue
      if (typeof value !== 'string' || value.length > CIPHERTEXT_MAX || !BASE64.test(value)) {
        return { kind: 'invalid' }
      }
      entry[field] = value
    }
    entries.set(r['id'], entry)
  }
  return { kind: 'ok', value: entries }
}

export class SecretVault {
  // Map (e nao objeto) para um id estranho nao virar problema.
  private entries = new Map<string, Entry>()
  private readable = new Map<string, Record<Field, boolean>>()
  private loaded = false
  private readOnly: string | null = null
  private noticeText: string | null = null

  constructor(
    private readonly filePath: string,
    private readonly cipher: SecretCipher,
  ) {}

  get notice(): string | null {
    this.load()
    return this.noticeText
  }

  get cipherAvailable(): boolean {
    return this.cipher.isAvailable()
  }

  /** Quais segredos existem E podem ser lidos neste computador por este usuario. */
  has(id: string): Record<Field, boolean> {
    this.load()
    return this.readable.get(id) ?? { password: false, passphrase: false }
  }

  get(id: string): Partial<Record<Field, string>> {
    this.load()
    const entry = this.entries.get(id)
    const out: Partial<Record<Field, string>> = {}
    if (!entry) return out
    for (const field of FIELDS) {
      const stored = entry[field]
      if (stored === undefined) continue
      try {
        out[field] = this.cipher.decrypt(Buffer.from(stored, 'base64'))
      } catch {
        // cifrado por outro usuario ou outro computador: fica como "sem segredo"
      }
    }
    return out
  }

  /** Guarda ou apaga segredos de uma conexao. Texto vazio e `null` apagam; `undefined` mantem. */
  set(id: string, patch: SecretPatch): void {
    this.load()
    const next = new Map(this.entries)
    const entry: Entry = { ...next.get(id) }
    const nextReadable = { ...this.has(id) }
    let changed = false
    for (const field of FIELDS) {
      const value = patch[field]
      if (value === undefined) continue
      if (value === null || value.length === 0) {
        if (entry[field] !== undefined) {
          delete entry[field]
          nextReadable[field] = false
          changed = true
        }
        continue
      }
      if (this.readOnly) throw new SecretsUnavailableError(this.readOnly)
      if (!this.cipher.isAvailable()) {
        throw new SecretsUnavailableError(
          'O Windows não permitiu cifrar a senha neste computador, então ela não foi salva.',
        )
      }
      entry[field] = this.cipher.encrypt(value).toString('base64')
      nextReadable[field] = true
      changed = true
    }
    if (!changed) return
    if (this.readOnly) throw new SecretsUnavailableError(this.readOnly)
    if (Object.keys(entry).length === 0) next.delete(id)
    else next.set(id, entry)
    this.persist(next)
    if (Object.keys(entry).length === 0) this.readable.delete(id)
    else this.readable.set(id, nextReadable)
  }

  remove(id: string): void {
    this.load()
    if (!this.entries.has(id) || this.readOnly) return
    const next = new Map(this.entries)
    next.delete(id)
    this.persist(next)
    this.readable.delete(id)
  }

  /** Apaga segredos de conexoes que ja nao existem. Devolve quantos foram apagados. */
  prune(keep: ReadonlySet<string>): number {
    this.load()
    if (this.readOnly) return 0
    const next = new Map([...this.entries].filter(([id]) => keep.has(id)))
    const removed = this.entries.size - next.size
    if (removed === 0) return 0
    this.persist(next)
    for (const id of [...this.readable.keys()]) if (!keep.has(id)) this.readable.delete(id)
    return removed
  }

  private persist(next: Map<string, Entry>): void {
    saveJsonFile(
      this.filePath,
      {
        version: VAULT_VERSION,
        entries: [...next].map(([id, entry]) => ({ id, ...entry })),
      },
      { backup: true },
    )
    this.entries = next
  }

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    const outcome = loadJsonFile(this.filePath, parseVaultFile)
    switch (outcome.kind) {
      case 'missing':
        return
      case 'too-new':
        this.readOnly =
          'As senhas salvas são de uma versão mais nova do feroz-ssh e não podem ser alteradas por esta.'
        return
      case 'io-error':
        this.readOnly = 'Não foi possível ler o arquivo de senhas salvas.'
        return
      case 'reset':
        this.noticeText =
          'O arquivo de senhas salvas estava danificado e não pôde ser recuperado. Será preciso digitar as senhas de novo.'
        return
      case 'ok':
        this.entries = outcome.value
        if (outcome.recoveredFromBackup) {
          this.noticeText =
            'O arquivo de senhas salvas estava danificado. Foi restaurada a cópia anterior.'
        }
        this.computeReadable()
    }
  }

  private computeReadable(): void {
    const available = this.cipher.isAvailable()
    for (const [id, entry] of this.entries) {
      const state: Record<Field, boolean> = { password: false, passphrase: false }
      for (const field of FIELDS) {
        const stored = entry[field]
        if (stored === undefined || !available) continue
        try {
          this.cipher.decrypt(Buffer.from(stored, 'base64'))
          state[field] = true
        } catch {
          state[field] = false
        }
      }
      this.readable.set(id, state)
    }
  }
}
