import { useState } from 'react'
import { LOCALE_LABELS, LOCALES, parseLocale, t } from '@shared/i18n'
import {
  currentPlatform,
  defaultPreferences,
  FONT_LABELS,
  fontsFor,
  FONT_SIZE,
  parsePreferences,
  SCROLLBACK,
  type Preferences,
} from '../preferences'
import { shortcutsFor } from '../shortcuts'
import { Modal } from './Modal'

interface PreferencesDialogProps {
  value: Preferences
  onSave(next: Preferences): void
  onClose(): void
}

export function PreferencesDialog({ value, onSave, onClose }: PreferencesDialogProps) {
  const [font, setFont] = useState(value.font)
  // Texto enquanto digita; so vira numero (dentro dos limites) ao salvar.
  const [fontSize, setFontSize] = useState(String(value.fontSize))
  const [scrollback, setScrollback] = useState(String(value.scrollback))
  const [language, setLanguage] = useState(value.language)
  const [checkUpdates, setCheckUpdates] = useState(value.checkUpdates)

  function submit() {
    onSave(
      parsePreferences({
        font,
        fontSize: Number(fontSize),
        scrollback: Number(scrollback),
        language,
        checkUpdates,
      }),
    )
    onClose()
  }

  function restore() {
    const defaults = defaultPreferences()
    setFont(defaults.font)
    setFontSize(String(defaults.fontSize))
    setScrollback(String(defaults.scrollback))
    setLanguage(defaults.language)
    setCheckUpdates(defaults.checkUpdates)
  }

  return (
    <Modal title={t(language, 'preferences.title')} onClose={onClose} onSubmit={submit}>
      <div className="field-row">
        <label className="field grow">
          <span>{t(language, 'preferences.font')}</span>
          <select
            value={font}
            onChange={(e) => setFont(parsePreferences({ font: e.target.value }).font)}
          >
            {fontsFor(currentPlatform()).map((name) => (
              <option key={name} value={name}>
                {name === 'system' ? t(language, 'preferences.fontSystem') : FONT_LABELS[name]}
              </option>
            ))}
          </select>
        </label>
        <label className="field port">
          <span>{t(language, 'preferences.fontSize')}</span>
          <input
            type="number"
            min={FONT_SIZE.min}
            max={FONT_SIZE.max}
            value={fontSize}
            onChange={(e) => setFontSize(e.target.value)}
            required
          />
        </label>
      </div>
      <label className="field">
        <span>{t(language, 'preferences.scrollback')}</span>
        <input
          type="number"
          min={SCROLLBACK.min}
          max={SCROLLBACK.max}
          value={scrollback}
          onChange={(e) => setScrollback(e.target.value)}
          required
        />
      </label>
      <label className="field">
        <span>{t(language, 'preferences.language')}</span>
        <select value={language} onChange={(e) => setLanguage(parseLocale(e.target.value))}>
          {LOCALES.map((loc) => (
            <option key={loc} value={loc}>
              {LOCALE_LABELS[loc]}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={checkUpdates}
          onChange={(e) => setCheckUpdates(e.target.checked)}
        />
        {t(language, 'preferences.checkUpdates')}
      </label>
      <dl className="shortcut-list">
        {shortcutsFor(language).map(([keys, action]) => (
          <div key={keys}>
            <dt>{keys}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
      <footer className="modal-actions">
        <button type="button" className="btn ghost" onClick={restore}>
          {t(language, 'preferences.restore')}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          {t(language, 'common.cancel')}
        </button>
        <button type="submit" className="btn primary">
          {t(language, 'common.save')}
        </button>
      </footer>
    </Modal>
  )
}
