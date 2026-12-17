import { describe, expect, it } from 'vitest'
import { buildTerminalTheme } from '../src/renderer/src/terminal-theme'

const colors = {
  background: '#0e0f11',
  foreground: '#e2e3e6',
  accent: '#f0a43a',
  accentSoft: 'rgba(240, 164, 58, 0.14)',
}

function luminance(hex: string): number {
  const n = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number)
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((hi as number) + 0.05) / ((lo as number) + 0.05)
}

describe('buildTerminalTheme', () => {
  it('usa as cores do app para fundo, texto e cursor', () => {
    const t = buildTerminalTheme(colors, 'dark')
    expect(t.background).toBe(colors.background)
    expect(t.foreground).toBe(colors.foreground)
    expect(t.cursor).toBe(colors.accent)
    expect(t.selectionBackground).toBe(colors.accentSoft)
  })

  it('as cores ANSI de texto sao legiveis (>= 4,5) sobre o fundo de cada tema', () => {
    const casos = [
      ['dark', '#0e0f11'],
      ['light', '#fbfbfa'],
    ] as const
    for (const [tema, fundo] of casos) {
      const t = buildTerminalTheme({ ...colors, background: fundo }, tema)
      const nomes = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const
      for (const nome of nomes) {
        expect(contrast(t[nome] as string, fundo), `${tema}/${nome}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
