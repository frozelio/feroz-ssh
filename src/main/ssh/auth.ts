import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { utils, type BaseAgent } from 'ssh2'
import { platformKey, t, type Locale } from '@shared/i18n'
import type { AuthRequest, ConnectErrorCode } from '@shared/ssh'
import { getLocale } from '../locale'
import { AgentTimeoutError, CombinedAgent, systemAgents } from './agent'
import { convertPpk } from './ppk'

/** Maior arquivo de chave que aceitamos ler. Chaves reais tem poucos KB. */
export const MAX_KEY_BYTES = 256 * 1024

/** O que a sessao entrega ao ssh2 para autenticar. */
export interface AuthConfig {
  password?: string
  privateKey?: Buffer
  passphrase?: string
  agent?: BaseAgent
}

export type AuthPlan =
  { ok: true; config: AuthConfig } | { ok: false; error: string; code?: ConnectErrorCode }

export interface AuthDeps {
  readKey?: (path: string) => Promise<Buffer>
  home?: () => string
  agents?: () => BaseAgent[]
  agentTimeoutMs?: number
  locale?: Locale
  platform?: string
}

/** Aceita "~" no comeco do caminho, como no OpenSSH. */
export function expandHome(path: string, home: string): string {
  if (path === '~') return home
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(home, path.slice(2))
  return path
}

async function defaultReadKey(path: string): Promise<Buffer> {
  const stat = await fs.stat(path)
  if (!stat.isFile()) throw Object.assign(new Error('nao e arquivo'), { code: 'ENOTFILE' })
  if (stat.size > MAX_KEY_BYTES) throw Object.assign(new Error('grande demais'), { code: 'E2BIG' })
  return fs.readFile(path)
}

function readError(err: unknown, locale: Locale): string {
  const code = (err as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOENT') return t(locale, 'ssh.key.notFound')
  if (code === 'EACCES' || code === 'EPERM') return t(locale, 'ssh.key.noPermission')
  if (code === 'ENOTFILE') return t(locale, 'ssh.key.notFile')
  if (code === 'E2BIG') return t(locale, 'ssh.key.tooLarge')
  return t(locale, 'ssh.key.readError')
}

/**
 * Prepara a autenticacao. A chave e lida e validada ANTES de conectar, para os erros
 * (senha da chave, arquivo errado, agente fechado) aparecerem claros e sem tocar na rede.
 */
export async function buildAuthConfig(auth: AuthRequest, deps: AuthDeps = {}): Promise<AuthPlan> {
  const locale = deps.locale ?? getLocale()
  if (auth.method === 'password') {
    return { ok: true, config: { password: auth.password } }
  }

  if (auth.method === 'agent') {
    const platform = deps.platform ?? process.platform
    const agents = (deps.agents ?? systemAgents)()
    if (agents.length === 0) {
      return {
        ok: false,
        code: 'agent-unavailable',
        error: t(locale, platformKey('ssh.agent.closed', platform)),
      }
    }
    const agent = new CombinedAgent(agents, deps.agentTimeoutMs)
    const identities = await new Promise<{ error?: Error; count: number }>((resolve) =>
      agent.getIdentities((err, keys) =>
        resolve({ error: err ?? undefined, count: keys?.length ?? 0 }),
      ),
    )
    if (identities.error) {
      const silent = identities.error instanceof AgentTimeoutError
      return {
        ok: false,
        code: 'agent-unavailable',
        error: t(locale, platformKey(silent ? 'ssh.agent.silent' : 'ssh.agent.closed', platform)),
      }
    }
    if (identities.count === 0) {
      return {
        ok: false,
        code: 'agent-unavailable',
        error: t(locale, platformKey('ssh.agent.empty', platform)),
      }
    }
    return { ok: true, config: { agent } }
  }

  const home = (deps.home ?? homedir)()
  const path = expandHome(auth.keyPath, home)
  let raw: Buffer
  try {
    raw = await (deps.readKey ?? defaultReadKey)(path)
  } catch (err) {
    return { ok: false, code: 'key-invalid', error: readError(err, locale) }
  }

  const ppk = await convertPpk(raw, auth.passphrase)
  if (ppk) {
    if (ppk.ok) return { ok: true, config: { privateKey: ppk.key } }
    if (ppk.reason === 'passphrase-required') {
      return {
        ok: false,
        code: 'passphrase-required',
        error: t(locale, 'ssh.key.passphraseRequired'),
      }
    }
    if (ppk.reason === 'passphrase-wrong') {
      return { ok: false, code: 'passphrase-wrong', error: t(locale, 'ssh.key.passphraseWrong') }
    }
    return { ok: false, code: 'key-invalid', error: t(locale, 'ssh.key.invalid') }
  }

  const parsed = utils.parseKey(raw, auth.passphrase)
  const first = Array.isArray(parsed) ? parsed[0] : parsed
  if (!(parsed instanceof Error) && first) {
    if (!first.isPrivateKey()) {
      return {
        ok: false,
        code: 'key-invalid',
        error: t(locale, 'ssh.key.isPublic'),
      }
    }
    return {
      ok: true,
      config: { privateKey: raw, ...(auth.passphrase ? { passphrase: auth.passphrase } : {}) },
    }
  }

  // Chaves PEM cifradas (PKCS#8) so dizem "formato nao suportado"; o cabecalho revela a cifra.
  const header = raw.subarray(0, 400).toString('latin1')
  const message = parsed instanceof Error ? parsed.message : ''
  const encrypted = /ENCRYPTED/.test(header) || /no passphrase given|bad passphrase/i.test(message)
  if (encrypted) {
    return auth.passphrase
      ? { ok: false, code: 'passphrase-wrong', error: t(locale, 'ssh.key.passphraseWrong') }
      : {
          ok: false,
          code: 'passphrase-required',
          error: t(locale, 'ssh.key.passphraseRequired'),
        }
  }
  return {
    ok: false,
    code: 'key-invalid',
    error: t(locale, 'ssh.key.invalid'),
  }
}
