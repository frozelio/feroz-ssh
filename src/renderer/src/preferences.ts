/** Preferencias do terminal e idioma: fonte, tamanho, historico e idioma. Sem dependencia de DOM no import. */

import { DEFAULT_LOCALE, parseLocale, type Locale } from '@shared/i18n'

const WINDOWS_FONTS = ['cascadia', 'consolas', 'lucida', 'courier'] as const
/** `system` e a fonte monoespacada configurada no sistema. */
const LINUX_FONTS = ['system', 'dejavu', 'liberation', 'ubuntu'] as const
export type FontName = (typeof WINDOWS_FONTS)[number] | (typeof LINUX_FONTS)[number]

export function fontsFor(platform: string): readonly FontName[] {
  return platform === 'linux' ? LINUX_FONTS : WINDOWS_FONTS
}

export function currentPlatform(): string {
  return (typeof window === 'undefined' ? undefined : window.feroz?.app.platform) ?? 'win32'
}

export const FONT_LABELS: Record<FontName, string> = {
  cascadia: 'Cascadia Code',
  consolas: 'Consolas',
  lucida: 'Lucida Console',
  courier: 'Courier New',
  system: '', // o nome vem das traducoes
  dejavu: 'DejaVu Sans Mono',
  liberation: 'Liberation Mono',
  ubuntu: 'Ubuntu Mono',
}

export const FONT_STACKS: Record<FontName, string> = {
  cascadia: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
  consolas: 'Consolas, monospace',
  lucida: "'Lucida Console', Consolas, monospace",
  courier: "'Courier New', monospace",
  system: 'monospace',
  dejavu: "'DejaVu Sans Mono', monospace",
  liberation: "'Liberation Mono', monospace",
  ubuntu: "'Ubuntu Mono', monospace",
}

export const FONT_SIZE = { min: 10, max: 24 } as const
export const SCROLLBACK = { min: 500, max: 100000 } as const

export interface Preferences {
  font: FontName
  fontSize: number
  scrollback: number
  language: Locale
  /** Consultar o GitHub ao abrir o app para avisar de versao nova. */
  checkUpdates: boolean
}

export const DEFAULT_PREFERENCES: Preferences = {
  font: 'cascadia',
  fontSize: 13,
  scrollback: 5000,
  language: DEFAULT_LOCALE,
  checkUpdates: true,
}
export function defaultPreferences(platform: string = currentPlatform()): Preferences {
  return { ...DEFAULT_PREFERENCES, font: fontsFor(platform)[0] ?? DEFAULT_PREFERENCES.font }
}

export const PREFERENCES_KEY = 'feroz.preferences'

function intIn(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(range.max, Math.max(range.min, Math.round(value)))
}

/** Aceita qualquer coisa vinda do armazenamento e devolve sempre preferencias validas. */
export function parsePreferences(raw: unknown, platform: string = currentPlatform()): Preferences {
  const fallback = defaultPreferences(platform)
  let data: unknown = raw
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw)
    } catch {
      return fallback
    }
  }
  const obj = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  const font = fontsFor(platform).find((name) => name === obj['font'])
  return {
    font: font ?? fallback.font,
    fontSize: intIn(obj['fontSize'], FONT_SIZE, DEFAULT_PREFERENCES.fontSize),
    scrollback: intIn(obj['scrollback'], SCROLLBACK, DEFAULT_PREFERENCES.scrollback),
    language: parseLocale(obj['language']),
    checkUpdates: obj['checkUpdates'] !== false,
  }
}

export function loadPreferences(storage: Pick<Storage, 'getItem'>): Preferences {
  try {
    return parsePreferences(storage.getItem(PREFERENCES_KEY))
  } catch {
    return defaultPreferences()
  }
}

export function savePreferences(storage: Pick<Storage, 'setItem'>, value: Preferences): void {
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify(value))
  } catch {
    // armazenamento indisponivel: a preferencia vale so nesta sessao
  }
}
