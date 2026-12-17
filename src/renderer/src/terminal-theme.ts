import type { ITheme } from '@xterm/xterm'

export interface TerminalColors {
  background: string
  foreground: string
  accent: string
  accentSoft: string
}

const ANSI_DARK = {
  black: '#3b3d45',
  red: '#ff7480',
  green: '#5ccf8e',
  yellow: '#f0c15a',
  blue: '#6ea8ff',
  magenta: '#d38cf0',
  cyan: '#5fd3e0',
  white: '#d7d8dc',
  brightBlack: '#6b6e79',
  brightRed: '#ff9aa3',
  brightGreen: '#85e3ab',
  brightYellow: '#f7d98a',
  brightBlue: '#9cc3ff',
  brightMagenta: '#e3b2f7',
  brightCyan: '#8fe3ec',
  brightWhite: '#ffffff',
}

const ANSI_LIGHT = {
  black: '#1c1c1e',
  red: '#c0283a',
  green: '#17754a',
  yellow: '#8a5a00',
  blue: '#1f5fbf',
  magenta: '#9b3f9b',
  cyan: '#0e7490',
  white: '#5b5b60',
  brightBlack: '#55565c',
  brightRed: '#a31f30',
  brightGreen: '#0f5e3a',
  brightYellow: '#6e4700',
  brightBlue: '#184c99',
  brightMagenta: '#7e2f7e',
  brightCyan: '#0a5a70',
  brightWhite: '#1c1c1e',
}

/** Monta o tema do xterm a partir das cores do app (variaveis CSS) e da paleta ANSI do tema. */
export function buildTerminalTheme(colors: TerminalColors, theme: 'dark' | 'light'): ITheme {
  return {
    ...(theme === 'dark' ? ANSI_DARK : ANSI_LIGHT),
    background: colors.background,
    foreground: colors.foreground,
    cursor: colors.accent,
    cursorAccent: colors.background,
    selectionBackground: colors.accentSoft,
  }
}

/** Le as variaveis CSS atuais do documento. */
export function readTerminalTheme(root: HTMLElement = document.documentElement): ITheme {
  const css = getComputedStyle(root)
  const get = (name: string) => css.getPropertyValue(name).trim()
  const theme = root.dataset['theme'] === 'light' ? 'light' : 'dark'
  return buildTerminalTheme(
    {
      background: get('--term-bg'),
      foreground: get('--term-fg'),
      accent: get('--accent'),
      accentSoft: get('--accent-soft'),
    },
    theme,
  )
}
