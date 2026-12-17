import { randomUUID } from 'node:crypto'
import { LIMITS, type PromptEvent } from '@shared/ssh'

type HostKeySpec = Omit<Extract<PromptEvent, { kind: 'host-key' }>, 'requestId' | 'kind'>
type InteractiveSpec = Omit<Extract<PromptEvent, { kind: 'interactive' }>, 'requestId' | 'kind'>

type Pending =
  | { kind: 'host-key'; resolve(value: boolean): void; timer: NodeJS.Timeout }
  | {
      kind: 'interactive'
      count: number
      resolve(value: string[] | null): void
      timer: NodeJS.Timeout
    }

/**
 * Faz perguntas ao usuario durante a conexao e espera a resposta.
 * Sem resposta no prazo, vale "nao" (chave recusada / verificacao cancelada).
 */
export class Prompter {
  private readonly pending = new Map<string, Pending>()

  constructor(
    private readonly send: (event: PromptEvent) => void,
    private readonly timeoutMs = 120_000,
  ) {}

  get size(): number {
    return this.pending.size
  }

  askHostKey(spec: HostKeySpec): Promise<boolean> {
    return new Promise((resolve) => {
      const requestId = randomUUID()
      const timer = setTimeout(() => this.settle(requestId, false), this.timeoutMs)
      this.pending.set(requestId, { kind: 'host-key', resolve, timer })
      this.send({ requestId, kind: 'host-key', ...spec })
    })
  }

  askInteractive(spec: InteractiveSpec): Promise<string[] | null> {
    return new Promise((resolve) => {
      const requestId = randomUUID()
      const timer = setTimeout(() => this.settle(requestId, null), this.timeoutMs)
      this.pending.set(requestId, {
        kind: 'interactive',
        count: spec.prompts.length,
        resolve,
        timer,
      })
      this.send({ requestId, kind: 'interactive', ...spec })
    })
  }

  /**
   * Recebe a resposta do renderer (nao confiavel). Devolve se foi aceita; resposta de tipo
   * errado ou para um pedido que nao existe e ignorada e o pedido continua esperando.
   */
  answer(requestId: string, value: unknown): boolean {
    const p = this.pending.get(requestId)
    if (!p) return false
    if (p.kind === 'host-key') {
      if (typeof value !== 'boolean') return false
      this.settle(requestId, value)
      return true
    }
    if (value === null) {
      this.settle(requestId, null)
      return true
    }
    if (
      !Array.isArray(value) ||
      value.length !== p.count ||
      value.length > LIMITS.promptCountMax ||
      !value.every((v) => typeof v === 'string' && v.length <= LIMITS.promptAnswerMax)
    ) {
      return false
    }
    this.settle(requestId, value as string[])
    return true
  }

  /** Janela fechando ou app saindo: tudo o que esta esperando vira "nao". */
  cancelAll(): void {
    for (const id of [...this.pending.keys()]) {
      const p = this.pending.get(id)
      this.settle(id, p?.kind === 'host-key' ? false : null)
    }
  }

  private settle(requestId: string, value: boolean | string[] | null): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    clearTimeout(p.timer)
    if (p.kind === 'host-key') p.resolve(value === true)
    else p.resolve(Array.isArray(value) ? value : null)
  }
}
