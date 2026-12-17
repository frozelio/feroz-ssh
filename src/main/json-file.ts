import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

/**
 * Leitura e gravacao segura de arquivos JSON do app: gravacao atomica, copia de seguranca da
 * versao anterior e, se o arquivo estiver ilegivel, uma copia guardada ao lado em vez de apagar.
 */

/** O que uma funcao de leitura conclui sobre o texto de um arquivo. */
export type ParseOutcome<T> =
  { kind: 'ok'; value: T } | { kind: 'invalid' } | { kind: 'too-new'; version: number }

export type LoadOutcome<T> =
  | { kind: 'missing' }
  | {
      kind: 'ok'
      value: T
      /** O arquivo principal estava danificado e foi usada a copia de seguranca. */
      recoveredFromBackup: boolean
      /** Para onde foi movido o arquivo danificado, se houve. */
      quarantinedTo: string | null
    }
  /** O arquivo e de uma versao mais nova do app: nao pode ser lido nem sobrescrito. */
  | { kind: 'too-new'; version: number }
  /** Nao foi possivel ler o arquivo (permissao, antivirus...): nao pode ser sobrescrito. */
  | { kind: 'io-error' }
  /** Principal e copia danificados: recomecou vazio, com o arquivo guardado ao lado. */
  | { kind: 'reset'; quarantinedTo: string | null }

type ReadOutcome<T> = ParseOutcome<T> | { kind: 'missing' } | { kind: 'io-error' }

function readAndParse<T>(path: string, parse: (text: string) => ParseOutcome<T>): ReadOutcome<T> {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT'
      ? { kind: 'missing' }
      : { kind: 'io-error' }
  }
  try {
    return parse(text)
  } catch {
    return { kind: 'invalid' }
  }
}

function quarantine(path: string): string | null {
  const target = `${path}.ilegivel-${Date.now()}`
  try {
    renameSync(path, target)
    return target
  } catch {
    return null
  }
}

export function loadJsonFile<T>(
  path: string,
  parse: (text: string) => ParseOutcome<T>,
): LoadOutcome<T> {
  const main = readAndParse(path, parse)
  switch (main.kind) {
    case 'missing':
    case 'io-error':
    case 'too-new':
      return main
    case 'ok':
      return { kind: 'ok', value: main.value, recoveredFromBackup: false, quarantinedTo: null }
    case 'invalid': {
      const backup = readAndParse(`${path}.bak`, parse)
      const quarantinedTo = quarantine(path)
      if (backup.kind === 'ok') {
        return { kind: 'ok', value: backup.value, recoveredFromBackup: true, quarantinedTo }
      }
      return { kind: 'reset', quarantinedTo }
    }
  }
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** No Windows, antivirus e indexadores seguram o arquivo por instantes: tenta de novo antes de desistir. */
function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      const transient = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES'
      if (!transient || attempt >= 5) throw err
      sleepMs(25 * (attempt + 1))
    }
  }
}

export function saveJsonFile(path: string, data: unknown, options: { backup: boolean }): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
    if (options.backup && existsSync(path)) {
      try {
        copyFileSync(path, `${path}.bak`)
      } catch {
        // sem a copia, a gravacao em si ainda e atomica
      }
    }
    renameWithRetry(tmp, path)
  } catch (err) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // nada a limpar
    }
    throw err
  }
}
