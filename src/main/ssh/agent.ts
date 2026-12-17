import {
  BaseAgent,
  createAgent,
  type IdentityCallback,
  type SignCallback,
  type SigningRequestOptions,
} from 'ssh2'

type Key = Parameters<BaseAgent['sign']>[0]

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

  constructor(private readonly agents: BaseAgent[]) {
    super()
  }

  getIdentities(cb: IdentityCallback): void {
    this.owners.clear()
    const all: Key[] = []
    let lastError: Error | undefined
    let answered = 0
    let index = 0

    const next = (): void => {
      const agent = this.agents[index++]
      if (!agent) {
        // Se NENHUM agente respondeu, e erro; se algum respondeu (mesmo vazio), a lista vale.
        if (answered === 0) cb(lastError ?? new Error('Nenhum agente disponível.'))
        else cb(null, all as never)
        return
      }
      agent.getIdentities((err, keys) => {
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
      })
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
      done(new Error('Chave não encontrada em nenhum agente.'))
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
