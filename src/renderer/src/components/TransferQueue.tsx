import { t } from '@shared/i18n'
import { useLocale } from '../locale'
import { formatBytes, transferProgressPercent, type TransferItem } from '../sftp'
import { Icon } from './Icon'

interface TransferQueueProps {
  items: TransferItem[]
  onCancel(transferId: string): void
  onClearCompleted(): void
}

function fileNameOf(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

export function TransferQueue({ items, onCancel, onClearCompleted }: TransferQueueProps) {
  const locale = useLocale()
  if (items.length === 0) return null

  const hasFinished = items.some(
    (item) => item.state === 'done' || item.state === 'error' || item.state === 'cancelled',
  )

  return (
    <section className="sftp-queue" aria-label={t(locale, 'sftp.queue.title')}>
      <div className="sftp-queue-head">
        <span>{t(locale, 'sftp.queue.title')}</span>
        {hasFinished && (
          <button type="button" className="sftp-queue-clear" onClick={onClearCompleted}>
            {t(locale, 'sftp.queue.clear')}
          </button>
        )}
      </div>
      <ul className="sftp-queue-list">
        {items.map((item) => {
          const pct = transferProgressPercent(item)
          const active = item.state === 'queued' || item.state === 'active'
          const name = fileNameOf(item.direction === 'upload' ? item.localPath : item.remotePath)

          return (
            <li key={item.transferId} className={`sftp-queue-item ${item.state}`}>
              <div className="sftp-queue-row">
                <span className="sftp-queue-dir" aria-hidden="true">
                  {item.direction === 'upload' ? '↑' : '↓'}
                </span>
                <span className="sftp-queue-name" title={name}>
                  {name}
                </span>
                <span className="sftp-queue-proto">{item.protocol.toUpperCase()}</span>
                {active && (
                  <button
                    type="button"
                    className="icon-btn"
                    title={t(locale, 'sftp.queue.cancel')}
                    aria-label={t(locale, 'sftp.queue.cancel')}
                    onClick={() => onCancel(item.transferId)}
                  >
                    <Icon name="close" size={12} />
                  </button>
                )}
              </div>
              <div className="sftp-queue-progress-track">
                <div className="sftp-queue-progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="sftp-queue-meta">
                {item.state === 'queued' && <span>{t(locale, 'sftp.queue.queued')}</span>}
                {item.state === 'active' && (
                  <span>
                    {formatBytes(item.transferred)} / {formatBytes(item.total)} ({pct}%)
                  </span>
                )}
                {item.state === 'done' && <span>{t(locale, 'sftp.queue.done')}</span>}
                {item.state === 'cancelled' && <span>{t(locale, 'sftp.queue.cancelled')}</span>}
                {item.state === 'error' && (
                  <span className="sftp-queue-err" title={item.error}>
                    {item.error}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
