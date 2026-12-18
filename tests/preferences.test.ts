import { describe, expect, it } from 'vitest'
import { getLocale, setLocale } from '../src/main/locale'
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/renderer/src/preferences'

describe('preferencias', () => {
  it('armazenamento vazio ou estragado vira o padrao', () => {
    for (const raw of [null, 'x{', '[]', '{"font":"comic"}']) {
      expect(parsePreferences(raw)).toEqual(DEFAULT_PREFERENCES)
    }
  })

  it('numeros fora do limite sao trazidos para dentro', () => {
    expect(parsePreferences({ fontSize: 2, scrollback: 9e9 })).toMatchObject({
      fontSize: 10,
      scrollback: 100000,
    })
  })

  it('mantem o que e valido', () => {
    const value = { font: 'consolas', fontSize: 16, scrollback: 20000, language: 'en' as const }
    expect(parsePreferences(JSON.stringify(value))).toEqual(value)
  })

  it('idioma desconhecido volta para pt-BR e main/locale valida', () => {
    expect(parsePreferences({ language: 'fr' }).language).toBe('pt-BR')
    expect(setLocale('en')).toBe('en')
    expect(getLocale()).toBe('en')
    expect(setLocale('invalid')).toBe('pt-BR')
    expect(getLocale()).toBe('pt-BR')
  })
})
