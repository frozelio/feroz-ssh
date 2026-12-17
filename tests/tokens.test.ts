import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(import.meta.dirname, '../src/renderer/src/tokens.css'), 'utf8')

function parseBlock(style: string, theme: string): Record<string, string> {
  const re = new RegExp(`\\[data-style='${style}'\\]\\[data-theme='${theme}'\\]\\s*\\{([^}]*)\\}`)
  const match = re.exec(css)
  if (!match) throw new Error(`bloco ${style}/${theme} nao encontrado`)
  const vars: Record<string, string> = {}
  for (const [, name, value] of (match[1] ?? '').matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    vars[name as string] = (value as string).trim()
  }
  return vars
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

const COMBOS = [
  ['lilas', 'dark'],
  ['lilas', 'light'],
  ['ambar', 'dark'],
  ['ambar', 'light'],
] as const

const REQUIRED = [
  'bg',
  'surface-1',
  'surface-2',
  'surface-3',
  'border',
  'text',
  'text-muted',
  'text-faint',
  'accent',
  'accent-strong',
  'accent-ink',
  'accent-soft',
  'ok',
  'warn',
  'danger',
  'term-bg',
  'term-fg',
  'shadow',
]

describe.each(COMBOS)('tokens %s / %s', (style, theme) => {
  const t = parseBlock(style, theme)

  it('define todos os tokens obrigatorios', () => {
    for (const name of REQUIRED) expect(t[name], `falta --${name}`).toBeTruthy()
  })

  it('texto principal e secundario passam em AA (4.5) nas superficies', () => {
    for (const surface of ['bg', 'surface-1', 'surface-2', 'surface-3', 'term-bg']) {
      expect(
        contrast(t['text'] as string, t[surface] as string),
        `text/${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
    for (const surface of ['bg', 'surface-1', 'surface-2', 'surface-3']) {
      expect(
        contrast(t['text-muted'] as string, t[surface] as string),
        `muted/${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('texto fraco (so apoio) fica acima de 3 nas superficies', () => {
    for (const surface of ['bg', 'surface-1', 'surface-2']) {
      expect(
        contrast(t['text-faint'] as string, t[surface] as string),
        `faint/${surface}`,
      ).toBeGreaterThanOrEqual(3)
    }
  })

  it('destaque: legivel como texto nas superficies e com tinta legivel sobre ele', () => {
    expect(contrast(t['accent'] as string, t['surface-1'] as string)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t['accent'] as string, t['term-bg'] as string)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t['accent-ink'] as string, t['accent'] as string)).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(t['accent-ink'] as string, t['accent-strong'] as string),
    ).toBeGreaterThanOrEqual(4.5)
  })

  it('cores de estado e terminal sao legiveis', () => {
    for (const c of ['ok', 'warn', 'danger']) {
      expect(contrast(t[c] as string, t['surface-1'] as string), c).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(t['term-fg'] as string, t['term-bg'] as string)).toBeGreaterThanOrEqual(7)
  })
})
