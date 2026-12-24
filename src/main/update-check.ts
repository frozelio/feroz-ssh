import { newerVersion, type UpdateInfo } from '@shared/update'

export const LATEST_RELEASE_URL = 'https://api.github.com/repos/frozelio/feroz-ssh/releases/latest'

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * Consulta a release mais recente. Nada do usuario vai no pedido. Qualquer falha (sem
 * internet, limite do GitHub, resposta estranha) devolve null: o aviso e so um extra.
 */
export async function checkForUpdate(
  current: string,
  fetchFn: Fetch,
  timeoutMs = 10_000,
): Promise<UpdateInfo | null> {
  try {
    const response = await fetchFn(LATEST_RELEASE_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'feroz-ssh' },
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { tag_name?: unknown } | null
    const version = newerVersion(current, body?.tag_name)
    return version ? { version } : null
  } catch {
    return null
  }
}
