import { t } from '@shared/i18n'
import type { SessionState } from '@shared/ssh'
import { useLocale } from '../locale'
import { Icon } from './Icon'

export interface TabInfo {
  id: string
  name: string
  status: SessionState
}

interface TabsProps {
  tabs: TabInfo[]
  activeId: string | null
  onActivate(id: string): void
  onClose(id: string): void
}

export function Tabs({ tabs, activeId, onActivate, onClose }: TabsProps) {
  const locale = useLocale()
  return (
    <div className="tabs" role="tablist" aria-label={t(locale, 'tabs.openSessions')}>
      {tabs.map((tab) => {
        const active = tab.id === activeId
        return (
          <div
            key={tab.id}
            className={`tab${active ? ' active' : ''}`}
            // Botao do meio fecha, como no navegador.
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && onClose(tab.id)}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              className="tab-main"
              onClick={() => onActivate(tab.id)}
            >
              <span className={`dot ${tab.status}`} aria-hidden="true" />
              <span className="tab-name">{tab.name}</span>
            </button>
            <button
              type="button"
              className="tab-close"
              aria-label={t(locale, 'tabs.closeTab', { name: tab.name })}
              title={t(locale, 'tabs.close')}
              onClick={() => onClose(tab.id)}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
