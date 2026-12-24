import { describe, expect, it } from 'vitest'
import { getLocale, setLocale } from '../src/main/locale'
import { DEFAULT_PREFERENCES, fontsFor, parsePreferences } from '../src/renderer/src/preferences'
import { placeTooltip } from '../src/renderer/src/tooltips'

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
    const value = {
      font: 'consolas',
      fontSize: 16,
      scrollback: 20000,
      language: 'en' as const,
      checkUpdates: false,
    }
    expect(parsePreferences(JSON.stringify(value))).toEqual(value)
  })

  it('cada sistema oferece so as suas fontes', () => {
    expect(fontsFor('win32')).toContain('consolas')
    expect(fontsFor('linux')).not.toContain('consolas')
    expect(parsePreferences({ font: 'consolas' }, 'linux').font).toBe('system')
    expect(parsePreferences({ font: 'dejavu' }, 'linux').font).toBe('dejavu')
    expect(parsePreferences(null, 'linux').font).toBe('system')
    expect(parsePreferences({ font: 'dejavu' }, 'win32').font).toBe('cascadia')
  })

  it('a dica fica dentro da janela', () => {
    const view = { width: 800, height: 600 }
    const tip = { width: 200, height: 30 }
    expect(placeTooltip({ left: 0, top: 10, bottom: 40, width: 30 }, tip, view)).toEqual({
      left: 6,
      top: 46,
    })
    expect(placeTooltip({ left: 780, top: 560, bottom: 590, width: 20 }, tip, view)).toEqual({
      left: 594,
      top: 524,
    })
  })

  it('idioma desconhecido volta para pt-BR e main/locale valida', () => {
    expect(parsePreferences({ language: 'fr' }).language).toBe('pt-BR')
    expect(setLocale('en')).toBe('en')
    expect(getLocale()).toBe('en')
    expect(setLocale('invalid')).toBe('pt-BR')
    expect(getLocale()).toBe('pt-BR')
  })
})
