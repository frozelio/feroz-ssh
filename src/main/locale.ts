/** Idioma ativo no processo principal, sincronizado pelo renderer via IPC. */

import { DEFAULT_LOCALE, parseLocale, type Locale } from '@shared/i18n'

let currentLocale: Locale = DEFAULT_LOCALE

export function getLocale(): Locale {
  return currentLocale
}

export function setLocale(raw: unknown): Locale {
  currentLocale = parseLocale(raw)
  return currentLocale
}
