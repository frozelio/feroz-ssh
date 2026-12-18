import { useEffect, useState } from 'react'
import { REPOSITORY_URL } from '@shared/ipc'
import { Modal } from './Modal'

export function AboutDialog({ onClose }: { onClose(): void }) {
  const [version, setVersion] = useState('')

  useEffect(() => {
    void window.feroz?.app.info().then((info) => setVersion(info.version))
  }, [])

  return (
    <Modal title="Sobre" onClose={onClose} onSubmit={onClose}>
      <p className="about">
        <strong>feroz-ssh</strong> {version && `versão ${version}`}
        <br />
        Cliente SSH para Windows
      </p>
      <p className="about">
        Desenvolvido por feroz
        <br />
        Licença GPL-2.0-only
      </p>
      <p className="about about-link">{REPOSITORY_URL}</p>
      <footer className="modal-actions">
        <button
          type="button"
          className="btn ghost"
          onClick={() => window.feroz?.app.openRepository()}
        >
          Abrir no GitHub
        </button>
        <button type="submit" className="btn primary" autoFocus>
          Fechar
        </button>
      </footer>
    </Modal>
  )
}
