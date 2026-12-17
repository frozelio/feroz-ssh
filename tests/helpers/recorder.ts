import type { SessionInfo, SshSessionListeners } from '../../src/main/ssh/ssh-session'
import type { SessionState } from '../../src/shared/ssh'

export interface RecordedState extends SessionInfo {
  state: SessionState
}

export interface SessionRecorder {
  listeners: SshSessionListeners
  states: RecordedState[]
  readonly data: string
  last(): RecordedState | undefined
  waitFor(predicate: () => boolean, ms?: number): Promise<void>
  /** Espera a sessao terminar de conectar ou de falhar. */
  settled(ms?: number): Promise<RecordedState>
}

/** Anota o que uma SshSession informa, para os testes conferirem depois. */
export function recordSession(): SessionRecorder {
  const states: RecordedState[] = []
  let data = ''
  const waitFor = async (predicate: () => boolean, ms = 5000) => {
    const start = Date.now()
    while (!predicate()) {
      if (Date.now() - start > ms) throw new Error('tempo esgotado esperando a condicao')
      await new Promise((r) => setTimeout(r, 15))
    }
  }
  return {
    states,
    get data() {
      return data
    },
    last: () => states[states.length - 1],
    waitFor,
    settled: async (ms) => {
      await waitFor(() => states.some((s) => s.state !== 'connecting'), ms)
      return states.find((s) => s.state !== 'connecting') as RecordedState
    },
    listeners: {
      onData: (text) => void (data += text),
      onState: (state, info) => void states.push({ state, ...info }),
    },
  }
}
