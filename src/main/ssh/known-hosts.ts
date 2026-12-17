import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Chaves de servidor ja confiadas (equivalente ao known_hosts do OpenSSH, em JSON proprio). */

export type HostKeyStatus =
  | { status: 'trusted' }
  | { status: 'unknown' }
  | { status: 'changed'; stored: string; storedType: string }

export interface KnownHostEntry {
  fingerprint: string
  keyType: string
  addedAt: string
}

interface StoredHost extends KnownHostEntry {
  id: string
}

interface FileShape {
  version: 1
  hosts: StoredHost[]
}

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/

/** Identificador estavel de um servidor: endereco em minusculas + porta. */
export function hostId(host: string, port: number): string {
  return `${host.trim().toLowerCase()}:${port}`
}

function isStoredHost(v: unknown): v is StoredHost {
  if (typeof v !== 'object' || v === null) return false
  const e = v as Record<string, unknown>
  return (
    typeof e['id'] === 'string' &&
    typeof e['fingerprint'] === 'string' &&
    FINGERPRINT.test(e['fingerprint']) &&
    typeof e['keyType'] === 'string' &&
    typeof e['addedAt'] === 'string'
  )
}

export class KnownHosts {
  // Map (e nao objeto) para um servidor chamado "__proto__" nao virar problema.
  private readonly hosts = new Map<string, KnownHostEntry>()
  private loaded = false
  /** Se o arquivo estava ilegivel, para onde foi movido (para avisar o usuario). */
  recoveredFrom: string | null = null

  constructor(private readonly filePath: string) {}

  check(host: string, port: number, fingerprint: string): HostKeyStatus {
    this.load()
    const stored = this.hosts.get(hostId(host, port))
    if (!stored) return { status: 'unknown' }
    if (stored.fingerprint === fingerprint) return { status: 'trusted' }
    return { status: 'changed', stored: stored.fingerprint, storedType: stored.keyType }
  }

  /** Passa a confiar nesta chave. Lanca erro se nao conseguir gravar. */
  trust(host: string, port: number, fingerprint: string, keyType: string): void {
    this.load()
    if (!FINGERPRINT.test(fingerprint)) throw new Error('impressao digital invalida')
    this.hosts.set(hostId(host, port), {
      fingerprint,
      keyType,
      addedAt: new Date().toISOString(),
    })
    this.save()
  }

  /** Esquece a chave de um servidor. Devolve se havia algo para esquecer. */
  forget(host: string, port: number): boolean {
    this.load()
    const had = this.hosts.delete(hostId(host, port))
    if (had) this.save()
    return had
  }

  list(): { id: string; entry: KnownHostEntry }[] {
    this.load()
    return [...this.hosts].map(([id, entry]) => ({ id, entry }))
  }

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    let text: string
    try {
      text = readFileSync(this.filePath, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
      this.quarantine()
      return
    }
    try {
      const data = JSON.parse(text) as Partial<FileShape>
      if (data.version !== 1 || !Array.isArray(data.hosts)) throw new Error('formato')
      for (const h of data.hosts) {
        if (!isStoredHost(h)) throw new Error('entrada invalida')
        this.hosts.set(h.id, { fingerprint: h.fingerprint, keyType: h.keyType, addedAt: h.addedAt })
      }
    } catch {
      this.hosts.clear()
      this.quarantine()
    }
  }

  /**
   * Arquivo ilegivel: guarda uma copia ao lado em vez de apagar, e recomeca vazio.
   * O efeito e perguntar de novo na proxima conexao, nunca aceitar em silencio uma chave trocada.
   */
  private quarantine(): void {
    const target = `${this.filePath}.ilegivel-${Date.now()}`
    try {
      renameSync(this.filePath, target)
      this.recoveredFrom = target
    } catch {
      // sem permissao para mover: segue vazio mesmo assim
    }
  }

  private save(): void {
    const data: FileShape = {
      version: 1,
      hosts: [...this.hosts].map(([id, e]) => ({ id, ...e })),
    }
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, this.filePath)
  }
}
