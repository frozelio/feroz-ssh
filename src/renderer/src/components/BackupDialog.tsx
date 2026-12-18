import { useCallback, useState } from 'react'
import type { BackupOpenResult, BackupPreview, ConnectionsResult } from '@shared/connections'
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
        return setError(`A senha de backup precisa de pelo menos ${PASSWORD_MIN} caracteres.`)
      }
      if (password !== repeat) return setError('As senhas não são iguais.')
    }
    setError(null)
    setBusy(true)
    try {
      if (step.name === 'export') {
        const result = await api.backup.export(password || undefined)
        if (result.ok) go({ name: 'done', message: `Backup salvo em ${result.path}` })
        else if (!result.canceled) setError(result.error)
      } else if (step.name === 'import') opened(await api.backup.open())
      else if (step.name === 'password') opened(await api.backup.unlock(password))
      else {
        const result = await onImport()
        if (!result.ok) setError(result.error)
        else
          go({
            name: 'done',
            message: ('warning' in result && result.warning) || 'Backup importado.',
          })
      }
    } catch {
      setError('Não foi possível concluir. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }

  const action = {
    export: 'Exportar',
    import: 'Escolher arquivo',
    password: 'Abrir',
    preview: 'Importar',
    done: 'Fechar',
  }[step.name]

  return (
    <Modal title="Backup" onClose={close} onSubmit={() => void submit()}>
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
              {name === 'export' ? 'Exportar' : 'Importar'}
            </button>
          ))}
        </div>
      )}

      {step.name === 'export' && (
        <>
          <label className="field">
            <span>Senha de backup (opcional)</span>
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
              <span>Repita a senha</span>
              <input
                type="password"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
                autoComplete="new-password"
              />
            </label>
          )}
          <p className="hint">
            {password
              ? 'As senhas salvas vão no arquivo, cifradas. Se esquecer a senha de backup, não há como recuperá-las.'
              : 'Se você não definir uma senha de backup, as senhas das conexões NÃO vão no arquivo: ele leva só pastas e conexões.'}{' '}
            Arquivos de chave privada não vão junto.
          </p>
        </>
      )}

      {step.name === 'import' && (
        <p className="hint">
          Conexões novas são adicionadas e as já importadas são atualizadas. Nada é apagado, e você
          confere a lista antes de gravar.
        </p>
      )}

      {step.name === 'password' && (
        <label className="field">
          <span>Senha deste backup</span>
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
            Conexões: {step.preview.connections.length} · Pastas: {step.preview.folders} · Senhas:{' '}
            {step.preview.passwords}
          </p>
          <ul className="backup-list">
            {step.preview.connections.map((c) => (
              <li key={c.id}>
                <strong>{c.name}</strong> <span>{c.address}</span>{' '}
                <em>{c.exists ? 'atualiza' : 'nova'}</em>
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
            Cancelar
          </button>
        )}
        <button type="submit" className="btn primary" disabled={busy}>
          {action}
        </button>
      </footer>
    </Modal>
  )
}
