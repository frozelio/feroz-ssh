import { describe, expect, it } from 'vitest'
import { checkForUpdate, LATEST_RELEASE_URL } from '../src/main/update-check'
import { newerVersion } from '../src/shared/update'

const reply =
  (body: unknown, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), { status })

describe('aviso de versao nova', () => {
  it('so avisa quando a versao publicada e maior', () => {
    expect(newerVersion('0.3.2', 'v0.3.3')).toBe('0.3.3')
    expect(newerVersion('0.3.2', 'v0.10.0')).toBe('0.10.0')
    expect(newerVersion('0.9.9', '1.0.0')).toBe('1.0.0')
    for (const latest of ['v0.3.2', 'v0.3.1', 'v0.2.9', 'v0.4.0-beta', 'nova', '', null, 4]) {
      expect(newerVersion('0.3.2', latest)).toBeNull()
    }
  })

  it('consulta o endereco fixo do projeto e devolve a versao', async () => {
    let asked = ''
    const result = await checkForUpdate('0.3.2', async (url) => {
      asked = url
      return new Response('{"tag_name":"v0.4.0"}')
    })
    expect(asked).toBe(LATEST_RELEASE_URL)
    expect(result).toEqual({ version: '0.4.0' })
  })

  it('qualquer falha vira "sem aviso"', async () => {
    const failures = [
      reply({ tag_name: 'v9.0.0' }, 403),
      reply(null),
      reply({}),
      async () => new Response('<html>'),
      async () => {
        throw new Error('sem rede')
      },
    ]
    for (const fetchFn of failures) {
      expect(await checkForUpdate('0.3.2', fetchFn)).toBeNull()
    }
  })

  it('desiste quando o GitHub nao responde', async () => {
    const mute = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('prazo')))
      })
    expect(await checkForUpdate('0.3.2', mute, 20)).toBeNull()
  })
})
