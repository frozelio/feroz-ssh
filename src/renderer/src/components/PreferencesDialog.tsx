import { useState } from 'react'
import {
  DEFAULT_PREFERENCES,
  FONT_LABELS,
  FONT_NAMES,
  FONT_SIZE,
  parsePreferences,
  SCROLLBACK,
  type Preferences,
} from '../preferences'
import { Modal } from './Modal'

const SHORTCUTS: [string, string][] = [
  ['Ctrl+Shift+T', 'Nova conexão'],
  ['Ctrl+Shift+W', 'Fechar a aba'],
  ['Ctrl+Tab / Ctrl+Shift+Tab', 'Próxima aba / aba anterior'],
  ['Ctrl+1 a Ctrl+9', 'Ir para a aba pelo número'],
  ['Ctrl+Shift+C', 'Copiar'],
  ['Ctrl+Shift+V', 'Colar'],
]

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

  function submit() {
    onSave(parsePreferences({ font, fontSize: Number(fontSize), scrollback: Number(scrollback) }))
    onClose()
  }

  function restore() {
    setFont(DEFAULT_PREFERENCES.font)
    setFontSize(String(DEFAULT_PREFERENCES.fontSize))
    setScrollback(String(DEFAULT_PREFERENCES.scrollback))
  }

  return (
    <Modal title="Preferências" onClose={onClose} onSubmit={submit}>
      <div className="field-row">
        <label className="field grow">
          <span>Fonte do terminal</span>
          <select
            value={font}
            onChange={(e) => setFont(parsePreferences({ font: e.target.value }).font)}
          >
            {FONT_NAMES.map((name) => (
              <option key={name} value={name}>
                {FONT_LABELS[name]}
              </option>
            ))}
          </select>
        </label>
        <label className="field port">
          <span>Tamanho</span>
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
        <span>Linhas guardadas para rolar para cima</span>
        <input
          type="number"
          min={SCROLLBACK.min}
          max={SCROLLBACK.max}
          value={scrollback}
          onChange={(e) => setScrollback(e.target.value)}
          required
        />
      </label>
      <dl className="shortcut-list">
        {SHORTCUTS.map(([keys, action]) => (
          <div key={keys}>
            <dt>{keys}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
      <footer className="modal-actions">
        <button type="button" className="btn ghost" onClick={restore}>
          Restaurar padrão
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" className="btn primary">
          Salvar
        </button>
      </footer>
    </Modal>
  )
}
