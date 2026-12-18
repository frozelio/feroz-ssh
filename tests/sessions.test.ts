import { describe, expect, it } from 'vitest'
import {
  activateTab,
  closeNeedsConfirm,
  closeTab,
  cycleTab,
  openTab,
  replaceTab,
  tabByNumber,
  tabShortcut,
  uniqueName,
  type TabsState,
} from '../src/renderer/src/sessions'

const base: TabsState = { openIds: ['a', 'b', 'c'], activeId: 'b' }

describe('closeNeedsConfirm', () => {
  it('pergunta quando a sessao esta viva e fecha direto quando ja acabou', () => {
    expect(closeNeedsConfirm('connected')).toBe(true)
    expect(closeNeedsConfirm('connecting')).toBe(true)
    expect(closeNeedsConfirm('closed')).toBe(false)
    expect(closeNeedsConfirm('error')).toBe(false)
  })
})

describe('openTab', () => {
  it('abre uma aba nova no fim e a ativa', () => {
    expect(openTab(base, 'd')).toEqual({ openIds: ['a', 'b', 'c', 'd'], activeId: 'd' })
  })

  it('nao duplica: so ativa a aba que ja existe', () => {
    expect(openTab(base, 'a')).toEqual({ openIds: ['a', 'b', 'c'], activeId: 'a' })
  })
})

describe('replaceTab', () => {
  it('reconectar mantem a posicao e a aba ativa', () => {
    expect(replaceTab(base, 'b', 'n')).toEqual({ openIds: ['a', 'n', 'c'], activeId: 'n' })
    expect(replaceTab(base, 'a', 'n')).toEqual({ openIds: ['n', 'b', 'c'], activeId: 'b' })
  })

  it('se a aba sumiu, abre uma nova', () => {
    expect(replaceTab(base, 'zzz', 'n').openIds).toEqual(['a', 'b', 'c', 'n'])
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

describe('cycleTab e tabByNumber', () => {
  it('anda para os dois lados, dando a volta', () => {
    expect(cycleTab(base, 1).activeId).toBe('c')
    expect(cycleTab({ ...base, activeId: 'c' }, 1).activeId).toBe('a')
    expect(cycleTab({ ...base, activeId: 'a' }, -1).activeId).toBe('c')
  })

  it('escolhe pela posicao; 9 e a ultima; numero sem aba nao muda nada', () => {
    expect(tabByNumber(base, 1).activeId).toBe('a')
    expect(tabByNumber(base, 9).activeId).toBe('c')
    expect(tabByNumber(base, 5)).toBe(base)
  })
})

describe('uniqueName', () => {
  it('numera os repetidos', () => {
    expect(uniqueName('web', [])).toBe('web')
    expect(uniqueName('web', ['web', 'web (2)'])).toBe('web (3)')
  })
})

describe('tabShortcut', () => {
  const keys = (key: string, code: string, shiftKey = false, altKey = false) => ({
    key,
    code,
    ctrlKey: true,
    shiftKey,
    altKey,
    metaKey: false,
  })

  it('reconhece os atalhos das abas', () => {
    expect(tabShortcut(keys('Tab', 'Tab'))).toEqual({ action: 'cycle', step: 1 })
    expect(tabShortcut(keys('Tab', 'Tab', true))).toEqual({ action: 'cycle', step: -1 })
    expect(tabShortcut(keys('3', 'Digit3'))).toEqual({ action: 'number', n: 3 })
    expect(tabShortcut(keys('W', 'KeyW', true))).toEqual({ action: 'close' })
    expect(tabShortcut(keys('T', 'KeyT', true))).toEqual({ action: 'new' })
  })

  it('deixa para o terminal o que o shell usa, e ignora AltGr', () => {
    expect(tabShortcut(keys('w', 'KeyW'))).toBeNull()
    expect(tabShortcut(keys('c', 'KeyC'))).toBeNull()
    expect(tabShortcut(keys('@', 'Digit2', false, true))).toBeNull()
    expect(tabShortcut({ ...keys('1', 'Digit1'), ctrlKey: false })).toBeNull()
  })
})
