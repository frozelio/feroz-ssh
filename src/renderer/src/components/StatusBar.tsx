import { useEffect, useRef, useState } from 'react'
import {
  STYLE_LABELS,
  STYLE_NAMES,
  THEME_LABELS,
  THEME_PREFS,
  type Appearance,
  type ThemePref,
} from '../appearance'
import { Icon, type IconName } from './Icon'

const THEME_ICONS: Record<ThemePref, IconName> = { system: 'monitor', dark: 'moon', light: 'sun' }

interface StatusBarProps {
  sessions: number
  appearance: Appearance
  onChange(next: Appearance): void
  onPreferences(): void
  onAbout(): void
  onHelp(): void
}

export function StatusBar({
  sessions,
  appearance,
  onChange,
  onPreferences,
  onAbout,
  onHelp,
}: StatusBarProps) {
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
        {sessions === 0 ? 'Pronto' : `${sessions} ${sessions === 1 ? 'sessão' : 'sessões'}`}
      </span>
      <span className="statusbar-spacer" />
      <button type="button" className="status-btn" onClick={onPreferences}>
        Preferências
      </button>
      <button type="button" className="status-btn" onClick={onHelp}>
        Ajuda
      </button>
      <button type="button" className="status-btn" onClick={onAbout}>
        Sobre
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
          Aparência
        </button>
        {open && (
          <div className="popover" role="dialog" aria-label="Aparência">
            <fieldset>
              <legend>Tema</legend>
              <div className="segmented">
                {THEME_PREFS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={appearance.theme === t}
                    onClick={() => onChange({ ...appearance, theme: t })}
                  >
                    <Icon name={THEME_ICONS[t]} size={14} />
                    {THEME_LABELS[t]}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Estilo</legend>
              <div className="segmented">
                {STYLE_NAMES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={appearance.style === s}
                    onClick={() => onChange({ ...appearance, style: s })}
                  >
                    {STYLE_LABELS[s]}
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
