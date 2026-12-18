import { BaseAgent, utils, type ParsedKey } from 'ssh2'
import { describe, expect, it } from 'vitest'
import { AgentTimeoutError, CombinedAgent, systemAgents } from '../src/main/ssh/agent'
import { generateReadableKeyPair } from './helpers/ssh-server'

const newKey = (): ParsedKey => utils.parseKey(generateReadableKeyPair().public) as ParsedKey

class FakeAgent extends BaseAgent {
  signCalls = 0
  constructor(
    readonly name: string,
    private readonly keys: ParsedKey[] | Error,
  ) {
    super()
  }
  getIdentities(cb: Parameters<BaseAgent['getIdentities']>[0]): void {
    if (this.keys instanceof Error) cb(this.keys)
    else cb(null, this.keys as never)
  }
  sign(_pub: unknown, _data: Buffer, options: unknown, cb?: unknown): void {
    const done = (typeof options === 'function' ? options : cb) as (
      e: Error | null,
      s?: Buffer,
    ) => void
    this.signCalls++
    done(null, Buffer.from(`assinado-por-${this.name}`))
  }
}

/** Como o ssh2 quando o pagent.exe termina sem responder. */
class SilentAgent extends BaseAgent {
  getIdentities(): void {}
  sign(): void {}
}

describe('CombinedAgent com agente que nao responde', () => {
  it('desiste depois do prazo em vez de esperar para sempre', async () => {
    const broken = new FakeAgent('openssh', new Error('sem servico'))
    const { err } = await identities(new CombinedAgent([new SilentAgent(), broken], 20))
    expect(err).toBeInstanceOf(AgentTimeoutError)
  })

  it('usa as chaves do agente que respondeu', async () => {
    const ok = new FakeAgent('openssh', [newKey()])
    const { err, keys } = await identities(new CombinedAgent([new SilentAgent(), ok], 20))
    expect(err).toBeFalsy()
    expect(keys).toHaveLength(1)
  })
})

const identities = (agent: CombinedAgent) =>
  new Promise<{ err?: Error | null; keys?: unknown[] }>((resolve) =>
    agent.getIdentities((err, keys) => resolve({ err, keys: keys as unknown[] })),
  )

const sign = (agent: CombinedAgent, key: ParsedKey, withOptions: boolean) =>
  new Promise<{ err?: Error | null; sig?: string }>((resolve) => {
    const done = (err?: Error | null, sig?: Buffer) => resolve({ err, sig: sig?.toString() })
    if (withOptions) agent.sign(key, Buffer.from('dados'), {}, done)
    else agent.sign(key, Buffer.from('dados'), done)
  })

describe('CombinedAgent', () => {
  it('junta as chaves de todos os agentes', async () => {
    const [k1, k2] = [newKey(), newKey()]
    const agent = new CombinedAgent([
      new FakeAgent('pageant', [k1]),
      new FakeAgent('openssh', [k2]),
    ])
    const r = await identities(agent)
    expect(r.err).toBeFalsy()
    expect(r.keys).toHaveLength(2)
  })

  it('um agente fechado nao atrapalha: usa so o que respondeu', async () => {
    const k = newKey()
    const agent = new CombinedAgent([
      new FakeAgent('pageant', new Error('fechado')),
      new FakeAgent('openssh', [k]),
    ])
    const r = await identities(agent)
    expect(r.err).toBeFalsy()
    expect(r.keys).toHaveLength(1)
  })

  it('um agente aberto e vazio conta como "respondeu" (lista vazia, sem erro)', async () => {
    const agent = new CombinedAgent([
      new FakeAgent('pageant', new Error('fechado')),
      new FakeAgent('openssh', []),
    ])
    const r = await identities(agent)
    expect(r.err).toBeFalsy()
    expect(r.keys).toHaveLength(0)
  })

  it('todos fechados: erro', async () => {
    const agent = new CombinedAgent([
      new FakeAgent('a', new Error('x')),
      new FakeAgent('b', new Error('y')),
    ])
    expect((await identities(agent)).err).toBeInstanceOf(Error)
  })

  it('sem agentes: erro', async () => {
    expect((await identities(new CombinedAgent([]))).err).toBeInstanceOf(Error)
  })

  it('assina com o agente que tem a chave, com ou sem opcoes', async () => {
    const [k1, k2] = [newKey(), newKey()]
    const pageant = new FakeAgent('pageant', [k1])
    const openssh = new FakeAgent('openssh', [k2])
    const agent = new CombinedAgent([pageant, openssh])
    await identities(agent)

    expect(await sign(agent, k2, true)).toEqual({ err: null, sig: 'assinado-por-openssh' })
    expect(await sign(agent, k1, false)).toEqual({ err: null, sig: 'assinado-por-pageant' })
    expect(pageant.signCalls).toBe(1)
    expect(openssh.signCalls).toBe(1)
  })

  it('chave que nenhum agente listou nao e assinada', async () => {
    const agent = new CombinedAgent([new FakeAgent('pageant', [newKey()])])
    await identities(agent)
    const r = await sign(agent, newKey(), true)
    expect(r.err).toBeInstanceOf(Error)
    expect(r.sig).toBeUndefined()
  })

  it('pedir assinatura antes de listar as chaves tambem falha com clareza', async () => {
    const r = await sign(new CombinedAgent([new FakeAgent('pageant', [])]), newKey(), true)
    expect(r.err).toBeInstanceOf(Error)
  })
})

describe('systemAgents', () => {
  it.runIf(process.platform === 'win32')('no Windows: Pageant e o agente do OpenSSH', () => {
    expect(systemAgents({})).toHaveLength(2)
  })

  it.runIf(process.platform !== 'win32')(
    'fora do Windows: so o socket do ambiente, se houver',
    () => {
      expect(systemAgents({})).toHaveLength(0)
      expect(systemAgents({ SSH_AUTH_SOCK: '/tmp/x' })).toHaveLength(1)
    },
  )
})
