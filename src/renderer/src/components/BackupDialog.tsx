import { useCallback, useState } from 'react'
import { t } from '@shared/i18n'
import type { BackupOpenResult, BackupPreview, ConnectionsResult } from '@shared/connections'
import { useLocale } from '../locale'
import { Modal } from './Modal'

const PASSWORD_MIN = 8

interface BackupDialogProps {
  /** Grava o backup ja conferido e atualiza a lista. */
  onImport(): Promise<ConnectionsResult | { ok: false; error: string }>
  onClose(): void
}

type Step =
  | { name: 'export' }
  | { name: 'import' }
  | { name: 'password' }
  | { name: 'preview'; preview: BackupPreview }
  | { name: 'done'; message: string }

export function BackupDialog({ onImport, onClose }: BackupDialogProps) {
  const locale = useLocale()
  const [step, setStep] = useState<Step>({ name: 'export' })
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const close = useCallback(() => {
    window.feroz?.backup.discard()
    onClose()
  }, [onClose])

  function go(next: Step) {
    setStep(next)
    setPassword('')
    setRepeat('')
    setError(null)
  }

  function opened(result: BackupOpenResult) {
    if (!result.ok) {
      if (!result.canceled) setError(result.error)
    } else if (result.needsPassword) go({ name: 'password' })
    else go({ name: 'preview', preview: result.preview })
  }

  async function submit() {
    const api = window.feroz
    if (!api || busy) return
    if (step.name === 'done') return close()
    if (step.name === 'export') {
      if (password && password.length < PASSWORD_MIN) {
        return setError(t(locale, 'backup.passwordTooShort', { min: PASSWORD_MIN }))
      }
      if (password !== repeat) return setError(t(locale, 'backupDialog.passwordsMismatch'))
    }
    setError(null)
    setBusy(true)
    try {
      if (step.name === 'export') {
        const result = await api.backup.export(password || undefined)
        if (result.ok) {
          go({ name: 'done', message: t(locale, 'backupDialog.savedAt', { path: result.path }) })
        } else if (!result.canceled) setError(result.error)
      } else if (step.name === 'import') opened(await api.backup.open())
      else if (step.name === 'password') opened(await api.backup.unlock(password))
      else {
        const result = await onImport()
        if (!result.ok) setError(result.error)
        else
          go({
            name: 'done',
            message: ('warning' in result && result.warning) || t(locale, 'backupDialog.imported'),
          })
      }
    } catch {
      setError(t(locale, 'backupDialog.genericError'))
    } finally {
      setBusy(false)
    }
  }

  const action = {
    export: t(locale, 'backupDialog.export'),
    import: t(locale, 'backupDialog.chooseFile'),
    password: t(locale, 'backupDialog.open'),
    preview: t(locale, 'backupDialog.import'),
    done: t(locale, 'common.close'),
  }[step.name]

  return (
    <Modal title={t(locale, 'backupDialog.title')} onClose={close} onSubmit={() => void submit()}>
      {(step.name === 'export' || step.name === 'import') && (
        <div className="segmented">
          {(['export', 'import'] as const).map((name) => (
            <button
              key={name}
              type="button"
              className={step.name === name ? 'on' : ''}
              aria-pressed={step.name === name}
              disabled={busy}
              onClick={() => go({ name })}
            >
              {t(locale, name === 'export' ? 'backupDialog.export' : 'backupDialog.import')}
            </button>
          ))}
        </div>
      )}

      {step.name === 'export' && (
        <>
          <label className="field">
            <span>{t(locale, 'backupDialog.passwordLabel')}</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              autoFocus
            />
          </label>
          {password && (
            <label className="field">
              <span>{t(locale, 'backupDialog.repeatPassword')}</span>
              <input
                type="password"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
                autoComplete="new-password"
              />
            </label>
          )}
          <p className="hint">
            {t(locale, password ? 'backupDialog.hintEncrypted' : 'backupDialog.hintPlain')}{' '}
            {t(locale, 'backupDialog.hintKeys')}
          </p>
        </>
      )}

      {step.name === 'import' && <p className="hint">{t(locale, 'backupDialog.importHint')}</p>}

      {step.name === 'password' && (
        <label className="field">
          <span>{t(locale, 'backupDialog.unlockPassword')}</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
            autoFocus
            required
          />
        </label>
      )}

      {step.name === 'preview' && (
        <>
          <p className="hint">
            {t(locale, 'backupDialog.previewSummary', {
              connections: step.preview.connections.length,
              folders: step.preview.folders,
              passwords: step.preview.passwords,
            })}
          </p>
          <ul className="backup-list">
            {step.preview.connections.map((c) => (
              <li key={c.id}>
                <strong>{c.name}</strong> <span>{c.address}</span>{' '}
                <em>{t(locale, c.exists ? 'backupDialog.itemUpdate' : 'backupDialog.itemNew')}</em>
              </li>
            ))}
          </ul>
        </>
      )}

      {step.name === 'done' && (
        <p className="hint" role="status">
          {step.message}
        </p>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <footer className="modal-actions">
        {step.name !== 'done' && (
          <button type="button" className="btn ghost" onClick={close} disabled={busy}>
            {t(locale, 'common.cancel')}
          </button>
        )}
        <button type="submit" className="btn primary" disabled={busy}>
          {action}
        </button>
      </footer>
    </Modal>
  )
}
