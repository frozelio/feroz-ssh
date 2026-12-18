import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { utils, type BaseAgent } from 'ssh2'
import type { AuthRequest, ConnectErrorCode } from '@shared/ssh'
import { AgentTimeoutError, CombinedAgent, systemAgents } from './agent'

const AGENT_SILENT =
  'O agente não respondeu. Feche e abra o Pageant, carregue a sua chave e tente de novo.'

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

function readError(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOENT') return 'Arquivo de chave não encontrado. Confira o caminho.'
  if (code === 'EACCES' || code === 'EPERM') return 'Sem permissão para ler o arquivo da chave.'
  if (code === 'ENOTFILE') return 'O caminho informado não é um arquivo.'
  if (code === 'E2BIG') return 'Esse arquivo é grande demais para ser uma chave privada.'
  return 'Não foi possível ler o arquivo da chave.'
}

/**
 * Prepara a autenticacao. A chave e lida e validada ANTES de conectar, para os erros
 * (senha da chave, arquivo errado, agente fechado) aparecerem claros e sem tocar na rede.
 */
export async function buildAuthConfig(auth: AuthRequest, deps: AuthDeps = {}): Promise<AuthPlan> {
  if (auth.method === 'password') {
    return { ok: true, config: { password: auth.password } }
  }

  if (auth.method === 'agent') {
    const agents = (deps.agents ?? systemAgents)()
    if (agents.length === 0) {
      return { ok: false, code: 'agent-unavailable', error: AGENT_CLOSED }
    }
    const agent = new CombinedAgent(agents, deps.agentTimeoutMs)
    const identities = await new Promise<{ error?: Error; count: number }>((resolve) =>
      agent.getIdentities((err, keys) =>
        resolve({ error: err ?? undefined, count: keys?.length ?? 0 }),
      ),
    )
    if (identities.error) {
      const silent = identities.error instanceof AgentTimeoutError
      return { ok: false, code: 'agent-unavailable', error: silent ? AGENT_SILENT : AGENT_CLOSED }
    }
    if (identities.count === 0) {
      return {
        ok: false,
        code: 'agent-unavailable',
        error:
          'O agente está aberto, mas sem nenhuma chave carregada. Carregue a chave no Pageant.',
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
    return { ok: false, code: 'key-invalid', error: readError(err) }
  }

  const parsed = utils.parseKey(raw, auth.passphrase)
  const first = Array.isArray(parsed) ? parsed[0] : parsed
  if (!(parsed instanceof Error) && first) {
    if (!first.isPrivateKey()) {
      return {
        ok: false,
        code: 'key-invalid',
        error: 'Esse arquivo é uma chave pública. Selecione a chave privada.',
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
      ? { ok: false, code: 'passphrase-wrong', error: 'Senha da chave incorreta.' }
      : {
          ok: false,
          code: 'passphrase-required',
          error: 'Esta chave é protegida por senha. Informe a senha da chave.',
        }
  }
  return {
    ok: false,
    code: 'key-invalid',
    error: 'O arquivo não é uma chave privada válida (aceitamos OpenSSH, PEM e PuTTY .ppk).',
  }
}

const AGENT_CLOSED =
  'Nenhum agente de chaves encontrado. Abra o Pageant (ou inicie o serviço ssh-agent) e carregue a chave.'
