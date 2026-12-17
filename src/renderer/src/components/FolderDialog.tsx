import { useEffect, useState, type FormEvent } from 'react'
import { parseFolderInput, type Folder, type FolderInput } from '@shared/connections'
import { FolderSelect } from './FolderSelect'
import { Icon } from './Icon'

interface FolderDialogProps {
  /** Presente = editar; ausente = criar. */
  folder?: Folder
  folders: Folder[]
  /** Devolve a mensagem de erro, ou null se salvou. */
  onSave(input: FolderInput): Promise<string | null>
  onClose(): void
}

export function FolderDialog({ folder, folders, onSave, onClose }: FolderDialogProps) {
  const [name, setName] = useState(folder?.name ?? '')
  const [parentId, setParentId] = useState(folder?.parentId ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const parsed = parseFolderInput({
      ...(folder ? { id: folder.id } : {}),
      name,
      parentId: parentId || null,
    })
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    setBusy(true)
    const failed = await onSave(parsed.value)
    setBusy(false)
    if (failed) setError(failed)
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="folder-title"
        onSubmit={submit}
      >
        <header className="modal-head">
          <h2 id="folder-title">{folder ? 'Editar pasta' : 'Nova pasta'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <Icon name="close" />
          </button>
        </header>
        <div className="field-row">
          <label className="field grow">
            <span>Nome</span>
            <input
              name="folderName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              required
            />
          </label>
          <FolderSelect
            folders={folders}
            value={parentId}
            onChange={setParentId}
            excludeId={folder?.id}
          />
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Salvar
          </button>
        </footer>
      </form>
    </div>
  )
}
