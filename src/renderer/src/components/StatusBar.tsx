import { useEffect, useRef, useState } from 'react'
import { t, tPlural, type TranslationKey } from '@shared/i18n'
import {
  STYLE_NAMES,
  THEME_PREFS,
  type Appearance,
  type StyleName,
  type ThemePref,
} from '../appearance'
import { useLocale } from '../locale'
import { Icon, type IconName } from './Icon'

const THEME_ICONS: Record<ThemePref, IconName> = { system: 'monitor', dark: 'moon', light: 'sun' }
const THEME_KEYS: Record<ThemePref, TranslationKey> = {
  system: 'appearance.theme.system',
  dark: 'appearance.theme.dark',
  light: 'appearance.theme.light',
}
const STYLE_KEYS: Record<StyleName, TranslationKey> = {
  lilas: 'appearance.style.lilas',
  ambar: 'appearance.style.ambar',
}

interface StatusBarProps {
  sessions: number
  /** Versao mais nova publicada, se houver. */
  update: string | null
  appearance: Appearance
  onChange(next: Appearance): void
  onPreferences(): void
  onAbout(): void
  onHelp(): void
}

export function StatusBar({
  sessions,
  update,
  appearance,
  onChange,
  onPreferences,
  onAbout,
  onHelp,
}: StatusBarProps) {
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <footer className="statusbar">
      <span>
        {sessions === 0
          ? t(locale, 'status.ready')
          : tPlural(locale, 'status.sessions.one', 'status.sessions.other', sessions)}
      </span>
      <span className="statusbar-spacer" />
      {update && (
        <button
          type="button"
          className="status-btn update"
          onClick={() => window.feroz?.app.openRelease()}
        >
          {t(locale, 'status.update', { version: update })}
        </button>
      )}
      <button type="button" className="status-btn" onClick={onPreferences}>
        {t(locale, 'status.preferences')}
      </button>
      <button type="button" className="status-btn" onClick={onHelp}>
        {t(locale, 'status.help')}
      </button>
      <button type="button" className="status-btn" onClick={onAbout}>
        {t(locale, 'status.about')}
      </button>
      <div className="appearance" ref={ref}>
        <button
          type="button"
          className="status-btn"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="palette" size={14} />
          {t(locale, 'status.appearance')}
        </button>
        {open && (
          <div className="popover" role="dialog" aria-label={t(locale, 'status.appearance')}>
            <fieldset>
              <legend>{t(locale, 'status.theme')}</legend>
              <div className="segmented">
                {THEME_PREFS.map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    aria-pressed={appearance.theme === theme}
                    onClick={() => onChange({ ...appearance, theme })}
                  >
                    <Icon name={THEME_ICONS[theme]} size={14} />
                    {t(locale, THEME_KEYS[theme])}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>{t(locale, 'status.style')}</legend>
              <div className="segmented">
                {STYLE_NAMES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={appearance.style === s}
                    onClick={() => onChange({ ...appearance, style: s })}
                  >
                    {t(locale, STYLE_KEYS[s])}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        )}
      </div>
    </footer>
  )
}
