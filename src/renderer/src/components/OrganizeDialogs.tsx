import { useState } from 'react'
import type { Folder } from '@shared/connections'
import { FolderSelect } from './FolderSelect'
import { Modal } from './Modal'

export function ConfirmDelete({
  title,
  message,
  action,
  onConfirm,
  onClose,
}: {
  title: string
  message: string
  action: string
  onConfirm(): void
  onClose(): void
}) {
  return (
    <Modal title={title} onClose={onClose} onSubmit={onConfirm}>
      <p className="confirm-text">{message}</p>
      <footer className="modal-actions">
        {/* O foco comeca no Cancelar: Enter por engano nao apaga nada. */}
        <button type="button" className="btn ghost" onClick={onClose} autoFocus>
          Cancelar
        </button>
        <button type="submit" className="btn danger">
          {action}
        </button>
      </footer>
    </Modal>
  )
}

export function MoveDialog({
  name,
  folders,
  current,
  excludeId,
  onMove,
  onClose,
}: {
  name: string
  folders: Folder[]
  current: string | null
  excludeId?: string
  onMove(folderId: string | null): void
  onClose(): void
}) {
  const [target, setTarget] = useState(current ?? '')
  return (
    <Modal title={`Mover “${name}”`} onClose={onClose} onSubmit={() => onMove(target || null)}>
      <FolderSelect folders={folders} value={target} onChange={setTarget} excludeId={excludeId} />
      <footer className="modal-actions">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" className="btn primary">
          Mover
        </button>
      </footer>
    </Modal>
  )
}
