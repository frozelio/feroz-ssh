import { useEffect, useState } from 'react'
import { platformKey, t } from '@shared/i18n'
import { REPOSITORY_URL } from '@shared/ipc'
import { useLocale } from '../locale'
import { Modal } from './Modal'

export function AboutDialog({ onClose }: { onClose(): void }) {
  const locale = useLocale()
  const [version, setVersion] = useState('')

  useEffect(() => {
    void window.feroz?.app.info().then((info) => setVersion(info.version))
  }, [])

  return (
    <Modal title={t(locale, 'about.title')} onClose={onClose} onSubmit={onClose}>
      <p className="about">
        <strong>feroz-ssh</strong> {version && t(locale, 'about.version', { version })}
        <br />
        {t(locale, platformKey('about.tagline', window.feroz?.app.platform ?? 'win32'))}
      </p>
      <p className="about">
        {t(locale, 'about.author')}
        <br />
        {t(locale, 'about.license')}
      </p>
      <p className="about about-link">{REPOSITORY_URL}</p>
      <footer className="modal-actions">
        <button
          type="button"
          className="btn ghost"
          onClick={() => window.feroz?.app.openRepository()}
        >
          {t(locale, 'about.openGithub')}
        </button>
        <button type="submit" className="btn primary" autoFocus>
          {t(locale, 'common.close')}
        </button>
      </footer>
    </Modal>
  )
}
