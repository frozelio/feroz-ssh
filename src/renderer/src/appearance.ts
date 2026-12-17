/** Preferencias de aparencia: tema (claro/escuro/sistema) e estilo visual. Sem dependencia de DOM no import. */

export const THEME_PREFS = ['system', 'dark', 'light'] as const
export const STYLE_NAMES = ['lilas', 'ambar'] as const

export type ThemePref = (typeof THEME_PREFS)[number]
export type ThemeName = 'dark' | 'light'
export type StyleName = (typeof STYLE_NAMES)[number]

export interface Appearance {
  theme: ThemePref
  style: StyleName
}

export const DEFAULT_APPEARANCE: Appearance = { theme: 'system', style: 'ambar' }
export const STORAGE_KEY = 'feroz.appearance'

export const STYLE_LABELS: Record<StyleName, string> = { lilas: 'Lilás', ambar: 'Âmbar' }
export const THEME_LABELS: Record<ThemePref, string> = {
  system: 'Sistema',
  dark: 'Escuro',
  light: 'Claro',
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value)
}

/** Aceita qualquer coisa vinda do armazenamento e devolve sempre uma aparencia valida. */
export function parseAppearance(raw: unknown): Appearance {
  let data: unknown = raw
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw)
    } catch {
      return { ...DEFAULT_APPEARANCE }
    }
  }
  const obj = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  return {
    theme: isOneOf(THEME_PREFS, obj['theme']) ? obj['theme'] : DEFAULT_APPEARANCE.theme,
    style: isOneOf(STYLE_NAMES, obj['style']) ? obj['style'] : DEFAULT_APPEARANCE.style,
  }
}

export function resolveTheme(pref: ThemePref, prefersDark: boolean): ThemeName {
  if (pref === 'system') return prefersDark ? 'dark' : 'light'
  return pref
}

export function loadAppearance(storage: Pick<Storage, 'getItem'>): Appearance {
  try {
    return parseAppearance(storage.getItem(STORAGE_KEY))
  } catch {
    return { ...DEFAULT_APPEARANCE }
  }
}

export function saveAppearance(storage: Pick<Storage, 'setItem'>, value: Appearance): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // armazenamento indisponivel: a preferencia vale so nesta sessao
  }
}

export function applyAppearance(
  value: Appearance,
  root: { dataset: Record<string, string | undefined> },
  prefersDark: boolean,
): void {
  root.dataset['style'] = value.style
  root.dataset['theme'] = resolveTheme(value.theme, prefersDark)
}
