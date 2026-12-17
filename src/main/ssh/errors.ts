import type { AuthMethod } from '@shared/ssh'

const AUTH_FAILED: Record<AuthMethod, string> = {
  password: 'Usuário ou senha incorretos.',
  key: 'O servidor recusou a chave. Confira o usuário e se a chave pública está autorizada lá.',
  agent:
    'O servidor não aceitou nenhuma chave do agente. Confira o usuário e as chaves carregadas.',
}

/** Converte erros tecnicos do ssh2/Node em mensagens claras em pt-BR. Nunca repassa segredos. */
export function friendlyError(err: unknown, method: AuthMethod = 'password'): string {
  const e = err as { code?: string; level?: string; message?: string } | null
  const code = e?.code
  const message = typeof e?.message === 'string' ? e.message : ''

  if (
    e?.level === 'client-authentication' ||
    /All configured authentication methods failed/i.test(message)
  ) {
    return AUTH_FAILED[method]
  }
  if (code === 'ECONNREFUSED') {
    return 'Conexão recusada. Confira o endereço, a porta e se o servidor SSH está ativo.'
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'Servidor não encontrado. Confira o endereço digitado.'
  }
  if (code === 'ETIMEDOUT' || /Timed out while waiting for handshake/i.test(message)) {
    return 'Tempo esgotado ao conectar. O servidor não respondeu.'
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return 'Servidor inacessível. Confira a rede ou a VPN.'
  }
  if (code === 'ECONNRESET') return 'A conexão foi interrompida pelo servidor.'
  if (/Host denied/i.test(message)) return 'A chave do servidor não foi aceita.'
  if (/Handshake failed|no matching/i.test(message)) {
    return 'Não foi possível negociar a criptografia com o servidor.'
  }
  return 'Não foi possível conectar ao servidor.'
}
