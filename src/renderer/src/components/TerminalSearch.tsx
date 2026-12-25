import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '@shared/i18n'
import type { ISearchOptions, SearchAddon } from '@xterm/addon-search'
import { isSearchShortcut } from '../clipboard-keys'
import { useLocale } from '../locale'
import { Icon } from './Icon'

/** So bordas: o texto continua legivel nos temas claros e escuros. */
const DECORATIONS: ISearchOptions['decorations'] = {
  matchBorder: '#d18616',
  matchOverviewRuler: '#d18616',
  activeMatchBorder: '#ff4d00',
  activeMatchColorOverviewRuler: '#ff4d00',
}

interface TerminalSearchProps {
  addon: SearchAddon
  initial: string
  /** Muda a cada Ctrl+Shift+F, para o campo voltar a receber o teclado. */
  focusRequest: number
  onClose(): void
}

export function TerminalSearch({ addon, initial, focusRequest, onClose }: TerminalSearchProps) {
  const locale = useLocale()
  const [query, setQuery] = useState(initial)
  const [result, setResult] = useState({ index: -1, count: 0 })
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const sub = addon.onDidChangeResults((e) =>
      setResult({ index: e.resultIndex, count: e.resultCount }),
    )
    return () => {
      sub.dispose()
      addon.clearDecorations()
    }
  }, [addon])

  useEffect(() => {
    inputRef.current?.select()
  }, [focusRequest])

  // A busca comeca de baixo, pelo texto mais recente.
  function search(text: string, direction: 'up' | 'down', incremental = false) {
    if (!text) {
      addon.clearDecorations()
      setResult({ index: -1, count: 0 })
      return
    }
    const options = { decorations: DECORATIONS, incremental }
    if (direction === 'up') addon.findPrevious(text, options)
    else addon.findNext(text, options)
  }

  useEffect(() => {
    search(initial, 'up')
  }, []) // so no primeiro desenho

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (isSearchShortcut(e.nativeEvent)) {
      e.preventDefault()
      inputRef.current?.select()
    } else if (e.key === 'Enter' && e.target === inputRef.current) {
      e.preventDefault()
      search(query, e.shiftKey ? 'down' : 'up')
    }
  }

  return (
    <div className="terminal-search" role="search" onKeyDown={onKeyDown}>
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          search(e.target.value, 'up', true)
        }}
        placeholder={t(locale, 'terminal.searchPlaceholder')}
        aria-label={t(locale, 'terminal.searchPlaceholder')}
        autoComplete="off"
        spellCheck={false}
      />
      <span className="terminal-search-count" role="status">
        {!query
          ? ''
          : result.count === 0
            ? t(locale, 'terminal.searchNone')
            : // O addon deixa de informar a posicao quando ha resultados demais.
              `${result.index >= 0 ? result.index + 1 : '?'}/${result.count}`}
      </span>
      <button
        type="button"
        className="icon-btn"
        onClick={() => search(query, 'up')}
        disabled={result.count === 0}
        aria-label={t(locale, 'terminal.searchPrevious')}
        title={`${t(locale, 'terminal.searchPrevious')} (Enter)`}
      >
        <Icon name="arrow-up" size={15} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={() => search(query, 'down')}
        disabled={result.count === 0}
        aria-label={t(locale, 'terminal.searchNext')}
        title={`${t(locale, 'terminal.searchNext')} (Shift+Enter)`}
      >
        <Icon name="arrow-down" size={15} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={onClose}
        aria-label={t(locale, 'common.close')}
        title={`${t(locale, 'common.close')} (Esc)`}
      >
        <Icon name="close" size={15} />
      </button>
    </div>
  )
}
