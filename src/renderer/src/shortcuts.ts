import { DEFAULT_LOCALE, t, type Locale } from '@shared/i18n'

/** Atalhos mostrados nas Preferencias e na Ajuda. */
export function shortcutsFor(locale: Locale): [string, string][] {
  return [
    ['Ctrl+Shift+T', t(locale, 'shortcuts.newConnection')],
    ['Ctrl+Shift+W', t(locale, 'shortcuts.closeTab')],
    ['Ctrl+Tab / Ctrl+Shift+Tab', t(locale, 'shortcuts.cycleTab')],
    ['Ctrl+1 a Ctrl+8', t(locale, 'shortcuts.tabByNumber')],
    ['Ctrl+9', t(locale, 'shortcuts.lastTab')],
    ['Ctrl+Shift+C', t(locale, 'shortcuts.copy')],
    ['Ctrl+Shift+V', t(locale, 'shortcuts.paste')],
    ['Ctrl+Shift+F', t(locale, 'shortcuts.search')],
  ]
}

export const SHORTCUTS: [string, string][] = shortcutsFor(DEFAULT_LOCALE)
