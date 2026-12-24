/** Aviso de versao nova: comparacao de versoes e o que o renderer recebe. */

export interface UpdateInfo {
  version: string
}

const VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/

function parts(version: string): number[] | null {
  const match = VERSION.exec(version)
  return match ? match.slice(1).map(Number) : null
}

/** A versao nova (sem o `v`), ou null se nao for maior que a atual ou vier em outro formato. */
export function newerVersion(current: string, latest: unknown): string | null {
  if (typeof latest !== 'string') return null
  const now = parts(current)
  const next = parts(latest)
  if (!now || !next) return null
  for (let i = 0; i < 3; i++) {
    const diff = (next[i] ?? 0) - (now[i] ?? 0)
    if (diff !== 0) return diff > 0 ? next.join('.') : null
  }
  return null
}
