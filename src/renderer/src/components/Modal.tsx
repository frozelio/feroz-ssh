import { isPickerOpen } from '../picker'
import { useEffect, type FormEvent, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { useLocale } from '../locale'
import { Icon } from './Icon'

interface ModalProps {
  title: string
  onClose(): void
  onSubmit(): void
  children: ReactNode
  /** Para textos longos. */
  wide?: boolean
}

export function Modal({ title, onClose, onSubmit, children, wide }: ModalProps) {
  const locale = useLocale()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPickerOpen()) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  function submit(e: FormEvent) {
    e.preventDefault()
    onSubmit()
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && !isPickerOpen() && onClose()}
    >
      <form
        className={wide ? 'modal wide' : 'modal'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={submit}
      >
        <header className="modal-head">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t(locale, 'common.close')}
          >
            <Icon name="close" />
          </button>
        </header>
        {children}
      </form>
    </div>
  )
}
