import {
  BaseAgent,
  createAgent,
  type IdentityCallback,
  type SignCallback,
  type SigningRequestOptions,
} from 'ssh2'
import { t } from '@shared/i18n'
import { getLocale } from '../locale'

type Key = Parameters<BaseAgent['sign']>[0]

/** Quanto esperar cada agente listar as chaves. O ssh2 as vezes nunca responde. */
export const AGENT_TIMEOUT_MS = 10_000

export class AgentTimeoutError extends Error {
  constructor() {
    super(t(getLocale(), 'ssh.agent.timeout'))
  }
}

/** Bytes da chave publica, seja qual for a forma em que o ssh2 a entrega. */
function publicBlob(key: unknown): Buffer | null {
  if (Buffer.isBuffer(key)) return key
  const k = key as { getPublicSSH?: () => Buffer } | null
  return typeof k?.getPublicSSH === 'function' ? k.getPublicSSH() : null
}

/**
 * Junta varios agentes (Pageant e agente do OpenSSH) em um so: lista as chaves de todos
 * e assina com o agente que tem a chave pedida. Quem nao esta aberto e simplesmente ignorado.
 */
export class CombinedAgent extends BaseAgent {
  private readonly owners = new Map<string, BaseAgent>()

  constructor(
    private readonly agents: BaseAgent[],
    private readonly timeoutMs = AGENT_TIMEOUT_MS,
  ) {
    super()
  }

  getIdentities(cb: IdentityCallback): void {
    this.owners.clear()
    const all: Key[] = []
    let lastError: Error | undefined
    let answered = 0
    let timedOut = false
    let index = 0

    const next = (): void => {
      const agent = this.agents[index++]
      if (!agent) {
        // Se NENHUM agente respondeu, e erro; se algum respondeu (mesmo vazio), a lista vale.
        // Um agente mudo explica melhor a falha do que o outro que nem esta instalado.
        if (answered === 0 && timedOut) cb(new AgentTimeoutError())
        else if (answered === 0)
          cb(lastError ?? new Error(t(getLocale(), 'ssh.agent.noneAvailable')))
        else cb(null, all as never)
        return
      }
      let done = false
      const reply = (err?: Error | null, keys?: unknown): void => {
        if (done) return // resposta atrasada de um agente que ja desistimos de esperar
        done = true
        clearTimeout(timer)
        if (err) {
          lastError = err
        } else {
          answered++
          for (const key of (keys ?? []) as Key[]) {
            const blob = publicBlob(key)
            if (blob) {
              this.owners.set(blob.toString('base64'), agent)
              all.push(key)
            }
          }
        }
        next()
      }
      const timer = setTimeout(() => {
        timedOut = true
        reply(new AgentTimeoutError())
      }, this.timeoutMs)
      agent.getIdentities(reply)
    }
    next()
  }

  sign(pubKey: Key, data: Buffer, options: SigningRequestOptions, cb?: SignCallback): void
  sign(pubKey: Key, data: Buffer, cb: SignCallback): void
  sign(
    pubKey: Key,
    data: Buffer,
    options: SigningRequestOptions | SignCallback,
    cb?: SignCallback,
  ): void {
    const done = (typeof options === 'function' ? options : cb) as SignCallback
    const opts = typeof options === 'function' ? {} : options
    const blob = publicBlob(pubKey)
    const owner = blob ? this.owners.get(blob.toString('base64')) : undefined
    if (!owner) {
      done(new Error(t(getLocale(), 'ssh.agent.keyNotFound')))
      return
    }
    owner.sign(pubKey, data, opts, done)
  }
}

/** Os agentes que existem no Windows: Pageant e o servico ssh-agent do OpenSSH. */
export function systemAgents(env: NodeJS.ProcessEnv = process.env): BaseAgent[] {
  if (process.platform === 'win32') {
    return [createAgent('pageant'), createAgent('\\\\.\\pipe\\openssh-ssh-agent')]
  }
  const sock = env['SSH_AUTH_SOCK']
  return sock ? [createAgent(sock)] : []
}
