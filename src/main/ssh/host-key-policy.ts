import type { ConnectErrorCode, HostKeyChange } from '@shared/ssh'
import type { KnownHosts } from './known-hosts'
import type { Prompter } from './prompter'

export type HostKeyDecision =
  | true
  | {
      accept: false
      message: string
      code: Extract<ConnectErrorCode, 'host-key-changed' | 'host-key-rejected'>
      hostKeyChange?: HostKeyChange
    }

export interface HostKeyContext {
  host: string
  port: number
  keyType: string
}

/**
 * Regra de confianca na chave do servidor:
 * - ja conhecida e igual: segue;
 * - desconhecida: pergunta ao usuario (primeira conexao) e, se ele confiar, guarda;
 * - diferente da guardada: BLOQUEIA. Nao ha "aceitar mesmo assim" na hora; e preciso remover
 *   a chave antiga de proposito (assim ninguem aceita um ataque num clique distraido).
 */
export function createHostKeyPolicy(
  knownHosts: KnownHosts,
  prompter: Prompter,
): (fingerprint: string, ctx: HostKeyContext) => Promise<HostKeyDecision> {
  return async (fingerprint, ctx) => {
    const status = knownHosts.check(ctx.host, ctx.port, fingerprint)

    if (status.status === 'trusted') return true

    if (status.status === 'changed') {
      return {
        accept: false,
        code: 'host-key-changed',
        message:
          'ATENÇÃO: a chave deste servidor mudou desde a última conexão. ' +
          'Isso pode ser uma reinstalação legítima do servidor ou alguém se passando por ele. ' +
          'A conexão foi bloqueada.',
        hostKeyChange: {
          stored: status.stored,
          received: fingerprint,
          keyType: ctx.keyType,
        },
      }
    }

    const trusted = await prompter.askHostKey({
      host: ctx.host,
      port: ctx.port,
      keyType: ctx.keyType,
      fingerprint,
    })
    if (!trusted) {
      return {
        accept: false,
        code: 'host-key-rejected',
        message: 'Conexão cancelada: a chave do servidor não foi aceita.',
      }
    }
    try {
      knownHosts.trust(ctx.host, ctx.port, fingerprint, ctx.keyType)
    } catch {
      // O usuario confiou, mas nao deu para gravar: a conexao segue e ele sera perguntado de novo.
    }
    return true
  }
}
