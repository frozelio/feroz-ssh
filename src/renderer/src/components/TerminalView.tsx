import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import '@xterm/xterm/css/xterm.css'
import { clipboardShortcut, isSearchShortcut } from '../clipboard-keys'
import { useLocale } from '../locale'
import { FONT_STACKS, type Preferences } from '../preferences'
import { readTerminalTheme } from '../terminal-theme'
import { ContextMenu } from './ContextMenu'
import { TerminalSearch } from './TerminalSearch'

interface TerminalViewProps {
  sessionId: string
  active: boolean
  preferences: Preferences
}

function copySelection(term: Terminal) {
  const text = term.getSelection()
  if (text) window.feroz?.clipboard.write(text)
}

/** `paste` do xterm respeita o "bracketed paste": varias linhas nao sao executadas uma a uma. */
async function pasteInto(term: Terminal) {
  const text = await window.feroz?.clipboard.read()
  if (text) term.paste(text)
}

/**
 * Devolve o terminal ao estado normal depois de uma queda no meio do vim, top etc. (tela
 * alternativa, mouse, colagem, regiao de rolagem), sem apagar o historico.
 */
const RESET_MODES =
  '\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?1l\x1b[0m\x1b[?25h\x1b7\x1b[r\x1b8'
const LEAVE_ALTERNATE = '\x1b[?1049l'

/** Um terminal xterm.js ligado a uma sessao SSH. Fica montado mesmo com a aba escondida (guarda o historico). */
export function TerminalView({ sessionId, active, preferences }: TerminalViewProps) {
  const locale = useLocale()
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; hasSelection: boolean } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const searchAddonRef = useRef<SearchAddon | null>(null)
  const [search, setSearch] = useState<{ initial: string; focusRequest: number } | null>(null)
  const openSearch = useCallback(() => {
    // Uma selecao de uma linha so ja vem como texto a buscar.
    const selected = termRef.current?.getSelection() ?? ''
    const initial = selected.includes('\n') ? '' : selected
    setSearch((s) =>
      s ? { ...s, focusRequest: s.focusRequest + 1 } : { initial, focusRequest: 0 },
    )
  }, [])
  // Lido na criacao do terminal; mudancas depois sao aplicadas pelo efeito abaixo, sem recria-lo.
  const preferencesRef = useRef(preferences)
  // Sessao atual e a anterior: ao reconectar, o terminal continua o mesmo.
  const sessionRef = useRef(sessionId)
  const previousRef = useRef(sessionId)

  useEffect(() => {
    const host = hostRef.current
    const api = window.feroz
    if (!host || !api) return

    const term = new Terminal({
      fontFamily: FONT_STACKS[preferencesRef.current.font],
      fontSize: preferencesRef.current.fontSize,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: preferencesRef.current.scrollback,
      theme: readTerminalTheme(),
      // Exigido pelos destaques da busca.
      allowProposedApi: true,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    const searchAddon = new SearchAddon()
    term.loadAddon(searchAddon)
    searchAddonRef.current = searchAddon
    term.open(host)
    term.attachCustomKeyEventHandler((e) => {
      if (isSearchShortcut(e)) {
        e.preventDefault()
        if (e.type === 'keydown') openSearch()
        return false
      }
      const action = clipboardShortcut(e)
      if (!action) return true
      e.preventDefault()
      if (e.type === 'keydown') {
        if (action === 'copy') copySelection(term)
        else void pasteInto(term)
      }
      return false
    })
    termRef.current = term
    fitRef.current = fit

    const safeFit = () => {
      // Escondido (display: none) nao tem tamanho: o fit simplesmente nao faz nada.
      try {
        fit.fit()
      } catch {
        // ainda sem layout
      }
    }

    const inputSub = term.onData((data) => api.ssh.write(sessionRef.current, data))
    const resizeSub = term.onResize(({ cols, rows }) =>
      api.ssh.resize(sessionRef.current, cols, rows),
    )

    safeFit()

    const resizeObserver = new ResizeObserver(safeFit)
    resizeObserver.observe(host)
    const themeObserver = new MutationObserver(() => {
      term.options.theme = readTerminalTheme()
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-style'],
    })

    return () => {
      themeObserver.disconnect()
      resizeObserver.disconnect()
      resizeSub.dispose()
      inputSub.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      searchAddonRef.current = null
    }
  }, [])

  // Liga o terminal a sessao; roda depois do efeito acima, e de novo a cada reconexao.
  useEffect(() => {
    const term = termRef.current
    const api = window.feroz
    if (!term || !api) return
    sessionRef.current = sessionId
    const offData = api.ssh.onData((event) => {
      if (event.id === sessionId) term.write(event.data)
    })
    const attach = () => {
      // Informa o tamanho real e libera o que o main reteve (banner inicial).
      api.ssh.resize(sessionId, term.cols, term.rows)
      api.ssh.attach(sessionId)
    }
    if (previousRef.current === sessionId) attach()
    else {
      previousRef.current = sessionId
      // Sair da tela alternativa so quando se esta nela: fora dela, o cursor voltaria ao topo.
      const leave = term.buffer.active.type === 'alternate' ? LEAVE_ALTERNATE : ''
      const reconnected = `${RESET_MODES}\r\n\x1b[2m── ${t(preferencesRef.current.language, 'terminal.reconnected')} ──\x1b[0m\r\n`
      term.write(leave + reconnected, attach)
      term.focus()
    }
    return offData
  }, [sessionId])

  useEffect(() => {
    preferencesRef.current = preferences
    const term = termRef.current
    if (!term) return
    term.options.fontFamily = FONT_STACKS[preferences.font]
    term.options.fontSize = preferences.fontSize
    term.options.scrollback = preferences.scrollback
    try {
      fitRef.current?.fit()
    } catch {
      // sem layout
    }
  }, [preferences])

  useEffect(() => {
    if (!active) return
    try {
      fitRef.current?.fit()
    } catch {
      // sem layout
    }
    termRef.current?.focus()
  }, [active])

  function closeSearch() {
    setSearch(null)
    termRef.current?.focus()
  }

  function run(action: (term: Terminal) => void) {
    const term = termRef.current
    if (!term) return
    action(term)
    term.focus()
  }

  return (
    <>
      <div className="terminal-wrap">
        {search && searchAddonRef.current && (
          <TerminalSearch
            addon={searchAddonRef.current}
            initial={search.initial}
            focusRequest={search.focusRequest}
            onClose={closeSearch}
          />
        )}
        <div
          className="terminal-host"
          ref={hostRef}
          onContextMenu={(e) => {
            e.preventDefault()
            const hasSelection = termRef.current?.hasSelection() ?? false
            setMenu({ x: e.clientX, y: e.clientY, hasSelection })
          }}
        />
      </div>
      {menu && active && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          items={[
            {
              label: t(locale, 'terminal.copy'),
              disabled: !menu.hasSelection,
              run: () => run(copySelection),
            },
            { label: t(locale, 'terminal.paste'), run: () => run((term) => void pasteInto(term)) },
            { label: t(locale, 'terminal.selectAll'), run: () => run((term) => term.selectAll()) },
            // Depois do menu fechar, que devolve o foco ao terminal.
            { label: t(locale, 'terminal.search'), run: () => setTimeout(openSearch) },
          ]}
        />
      )}
    </>
  )
}
