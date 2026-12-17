import { describe, expect, it } from 'vitest'
import { activateTab, closeTab, openTab, type TabsState } from '../src/renderer/src/sessions'

const base: TabsState = { openIds: ['a', 'b', 'c'], activeId: 'b' }

describe('openTab', () => {
  it('abre uma aba nova no fim e a ativa', () => {
    expect(openTab(base, 'd')).toEqual({ openIds: ['a', 'b', 'c', 'd'], activeId: 'd' })
  })

  it('nao duplica: so ativa a aba que ja existe', () => {
    expect(openTab(base, 'a')).toEqual({ openIds: ['a', 'b', 'c'], activeId: 'a' })
  })
})

describe('activateTab', () => {
  it('ativa uma aba aberta e ignora uma inexistente', () => {
    expect(activateTab(base, 'c').activeId).toBe('c')
    expect(activateTab(base, 'zzz')).toBe(base)
  })
})

describe('closeTab', () => {
  it('fechar a ativa passa para a vizinha da direita', () => {
    expect(closeTab(base, 'b')).toEqual({ openIds: ['a', 'c'], activeId: 'c' })
  })

  it('fechar a ultima ativa passa para a anterior', () => {
    expect(closeTab({ openIds: ['a', 'b'], activeId: 'b' }, 'b')).toEqual({
      openIds: ['a'],
      activeId: 'a',
    })
  })

  it('fechar uma aba que nao e a ativa mantem a ativa', () => {
    expect(closeTab(base, 'a')).toEqual({ openIds: ['b', 'c'], activeId: 'b' })
  })

  it('fechar a unica aba deixa o estado vazio', () => {
    expect(closeTab({ openIds: ['a'], activeId: 'a' }, 'a')).toEqual({
      openIds: [],
      activeId: null,
    })
  })

  it('ignora id inexistente', () => {
    expect(closeTab(base, 'zzz')).toBe(base)
  })

  it('fechar varias seguidas, mesmo aplicadas sobre o resultado anterior, termina vazio e coerente', () => {
    // simula dois cliques rapidos: cada um usa o estado devolvido pelo anterior
    let s: TabsState = { openIds: ['web-01', 'db-prod'], activeId: 'web-01' }
    s = closeTab(s, 'web-01')
    s = closeTab(s, 'db-prod')
    expect(s).toEqual({ openIds: [], activeId: null })
  })
})
