/** Preferencias do terminal e idioma: fonte, tamanho, historico e idioma. Sem dependencia de DOM no import. */

import { DEFAULT_LOCALE, parseLocale, type Locale } from '@shared/i18n'

export const FONT_NAMES = ['cascadia', 'consolas', 'lucida', 'courier'] as const
export type FontName = (typeof FONT_NAMES)[number]

export const FONT_LABELS: Record<FontName, string> = {
  cascadia: 'Cascadia Code',
  consolas: 'Consolas',
  lucida: 'Lucida Console',
  courier: 'Courier New',
}

export const FONT_STACKS: Record<FontName, string> = {
  cascadia: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
  consolas: 'Consolas, monospace',
  lucida: "'Lucida Console', Consolas, monospace",
  courier: "'Courier New', monospace",
}

export const FONT_SIZE = { min: 10, max: 24 } as const
export const SCROLLBACK = { min: 500, max: 100000 } as const

export interface Preferences {
  font: FontName
  fontSize: number
  scrollback: number
  language: Locale
}

export const DEFAULT_PREFERENCES: Preferences = {
  font: 'cascadia',
  fontSize: 13,
  scrollback: 5000,
  language: DEFAULT_LOCALE,
}
export const PREFERENCES_KEY = 'feroz.preferences'

function intIn(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(range.max, Math.max(range.min, Math.round(value)))
}

/** Aceita qualquer coisa vinda do armazenamento e devolve sempre preferencias validas. */
export function parsePreferences(raw: unknown): Preferences {
  let data: unknown = raw
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw)
    } catch {
      return { ...DEFAULT_PREFERENCES }
    }
  }
  const obj = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  const font = FONT_NAMES.find((name) => name === obj['font'])
  return {
    font: font ?? DEFAULT_PREFERENCES.font,
    fontSize: intIn(obj['fontSize'], FONT_SIZE, DEFAULT_PREFERENCES.fontSize),
    scrollback: intIn(obj['scrollback'], SCROLLBACK, DEFAULT_PREFERENCES.scrollback),
    language: parseLocale(obj['language']),
  }
}

export function loadPreferences(storage: Pick<Storage, 'getItem'>): Preferences {
  try {
    return parsePreferences(storage.getItem(PREFERENCES_KEY))
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

export function savePreferences(storage: Pick<Storage, 'setItem'>, value: Preferences): void {
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify(value))
  } catch {
    // armazenamento indisponivel: a preferencia vale so nesta sessao
  }
}
