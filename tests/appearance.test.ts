import { describe, expect, it } from 'vitest'
import {
  DEFAULT_APPEARANCE,
  STORAGE_KEY,
  applyAppearance,
  loadAppearance,
  parseAppearance,
  resolveTheme,
  saveAppearance,
} from '../src/renderer/src/appearance'

describe('parseAppearance', () => {
  it('aceita valores validos (objeto ou texto JSON)', () => {
    expect(parseAppearance({ theme: 'dark', style: 'ambar' })).toEqual({
      theme: 'dark',
      style: 'ambar',
    })
    expect(parseAppearance('{"theme":"light","style":"lilas"}')).toEqual({
      theme: 'light',
      style: 'lilas',
    })
  })

  it('cai no padrao com lixo, JSON quebrado ou campos invalidos', () => {
    expect(parseAppearance('{quebrado')).toEqual(DEFAULT_APPEARANCE)
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE)
    expect(parseAppearance(42)).toEqual(DEFAULT_APPEARANCE)
    expect(parseAppearance({ theme: 'neon', style: 'x' })).toEqual(DEFAULT_APPEARANCE)
  })

  it('corrige so o campo invalido', () => {
    expect(parseAppearance({ theme: 'dark', style: 'x' })).toEqual({
      theme: 'dark',
      style: DEFAULT_APPEARANCE.style,
    })
  })
})

describe('resolveTheme e applyAppearance', () => {
  it('"sistema" segue a preferencia do sistema', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
  })

  it('grava estilo e tema resolvido no elemento raiz', () => {
    const root = { dataset: {} as Record<string, string | undefined> }
    applyAppearance({ theme: 'system', style: 'ambar' }, root, false)
    expect(root.dataset).toEqual({ style: 'ambar', theme: 'light' })
  })
})

describe('armazenamento', () => {
  it('salva e recarrega', () => {
    const mem = new Map<string, string>()
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    }
    saveAppearance(storage, { theme: 'dark', style: 'ambar' })
    expect(mem.has(STORAGE_KEY)).toBe(true)
    expect(loadAppearance(storage)).toEqual({ theme: 'dark', style: 'ambar' })
  })

  it('nao quebra se o armazenamento falhar', () => {
    const quebrado = {
      getItem: () => {
        throw new Error('indisponivel')
      },
      setItem: () => {
        throw new Error('cheio')
      },
    }
    expect(loadAppearance(quebrado)).toEqual(DEFAULT_APPEARANCE)
    expect(() => saveAppearance(quebrado, DEFAULT_APPEARANCE)).not.toThrow()
  })
})
