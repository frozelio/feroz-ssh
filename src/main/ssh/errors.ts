import { t, type Locale, type TranslationKey } from '@shared/i18n'
import type { AuthMethod } from '@shared/ssh'
import { getLocale } from '../locale'

const AUTH_FAILED_KEY: Record<AuthMethod, TranslationKey> = {
  password: 'ssh.error.authPassword',
  key: 'ssh.error.authKey',
  agent: 'ssh.error.authAgent',
}

/** Converte erros tecnicos do ssh2/Node em mensagens claras no idioma ativo. Nunca repassa segredos. */
export function friendlyError(
  err: unknown,
  method: AuthMethod = 'password',
  locale: Locale = getLocale(),
): string {
  const e = err as { code?: string; level?: string; message?: string } | null
  const code = e?.code
  const message = typeof e?.message === 'string' ? e.message : ''

  if (
    e?.level === 'client-authentication' ||
    /All configured authentication methods failed/i.test(message)
  ) {
    return t(locale, AUTH_FAILED_KEY[method])
  }
  if (code === 'ECONNREFUSED') return t(locale, 'ssh.error.connRefused')
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return t(locale, 'ssh.error.notFound')
  if (code === 'ETIMEDOUT' || /Timed out while waiting for handshake/i.test(message)) {
    return t(locale, 'ssh.error.timeout')
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return t(locale, 'ssh.error.unreachable')
  if (code === 'ECONNRESET') return t(locale, 'ssh.error.connReset')
  if (/Host denied/i.test(message)) return t(locale, 'ssh.error.hostDenied')
  if (/Handshake failed|no matching/i.test(message)) return t(locale, 'ssh.error.handshake')
  return t(locale, 'ssh.error.generic')
}
