import { platformKey, t } from '@shared/i18n'
import { useLocale } from '../locale'
import { shortcutsFor } from '../shortcuts'
import { Modal } from './Modal'

/** O essencial do docs/GUIA.md dentro do app, sem precisar de internet. */
export function HelpDialog({ onClose }: { onClose(): void }) {
  const locale = useLocale()
  return (
    <Modal title={t(locale, 'help.title')} onClose={onClose} onSubmit={onClose} wide>
      <div className="help">
        <h3>{t(locale, 'help.connectTitle')}</h3>
        <p>
          {t(locale, 'help.connectP1a')}
          <b>{t(locale, 'connect.titleNew')}</b>
          {t(locale, 'help.connectP1b')}
          <b>{t(locale, 'connect.saveAndConnect')}</b>
          {t(locale, 'help.connectP1c')}
          <b>{t(locale, 'connect.onlyConnect')}</b>
          {t(locale, 'help.connectP1d')}
        </p>
        <p>
          {t(locale, 'help.connectP2a')}
          <b>{t(locale, 'sidebar.quickPlaceholder')}</b>
          {t(locale, 'help.connectP2b')}
        </p>

        <h3>{t(locale, 'help.authTitle')}</h3>
        <ul>
          <li>
            <b>{t(locale, 'connect.methodPassword')}:</b>
            {t(locale, 'help.authPasswordDesc')}
          </li>
          <li>
            <b>{t(locale, 'connect.methodKey')}:</b>
            {t(locale, 'help.authKeyDesc')}
          </li>
          <li>
            <b>{t(locale, 'connect.methodAgent')}:</b>
            {t(locale, platformKey('help.authAgentDesc', window.feroz?.app.platform ?? 'win32'))}
          </li>
        </ul>

        <h3>{t(locale, 'help.hostKeyTitle')}</h3>
        <p>
          {t(locale, 'help.hostKeyP1')}
          <b>{t(locale, 'connect.trustAndConnect')}</b>
          {t(locale, 'help.hostKeyP2')}
          <b>{t(locale, 'connect.hostKeyChangedTitle')}</b>
          {t(locale, 'help.hostKeyP3')}
        </p>

        <h3>{t(locale, 'help.organizeTitle')}</h3>
        <p>
          {t(locale, 'help.organizeP1')}
          <b>{t(locale, 'menu.edit')}</b>, <b>{t(locale, 'menu.moveTo')}</b>,{' '}
          <b>{t(locale, 'menu.favorite')}</b>
          {t(locale, 'help.organizeP2')}
          <b>{t(locale, 'menu.delete')}</b>
          {t(locale, 'help.organizeP3')}
        </p>

        <h3>{t(locale, 'help.sessionsTitle')}</h3>
        <p>
          {t(locale, 'help.sessionsP1')}
          <b>{t(locale, 'workspace.reconnect')}</b>
          {t(locale, 'help.sessionsP2')}
        </p>

        <h3>{t(locale, 'help.filesTitle')}</h3>
        <p>{t(locale, 'help.filesBody')}</p>

        <h3>{t(locale, 'help.shortcutsTitle')}</h3>
        <dl className="shortcut-list">
          {shortcutsFor(locale).map(([keys, action]) => (
            <div key={keys}>
              <dt>{keys}</dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>

        <h3>{t(locale, 'help.backupTitle')}</h3>
        <p>
          {t(locale, platformKey('help.backupP1', window.feroz?.app.platform ?? 'win32'))}
          <b>{t(locale, 'help.backupBold')}</b>
          {t(locale, 'help.backupP2')}
        </p>

        <h3>{t(locale, 'help.troubleshootTitle')}</h3>
        <p>
          {t(locale, platformKey('help.troubleshootBody', window.feroz?.app.platform ?? 'win32'))}
        </p>
      </div>
      <footer className="modal-actions">
        <button type="submit" className="btn primary" autoFocus>
          {t(locale, 'common.close')}
        </button>
      </footer>
    </Modal>
  )
}
