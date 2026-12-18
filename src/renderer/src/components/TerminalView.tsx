import { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { clipboardShortcut } from '../clipboard-keys'
import { FONT_STACKS, type Preferences } from '../preferences'
import { readTerminalTheme } from '../terminal-theme'
import { ContextMenu } from './ContextMenu'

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

/** Um terminal xterm.js ligado a uma sessao SSH. Fica montado mesmo com a aba escondida (guarda o historico). */
export function TerminalView({ sessionId, active, preferences }: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; hasSelection: boolean } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  // Lido na criacao do terminal; mudancas depois sao aplicadas pelo efeito abaixo, sem recria-lo.
  const preferencesRef = useRef(preferences)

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
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    term.attachCustomKeyEventHandler((e) => {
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

    const offData = api.ssh.onData((event) => {
      if (event.id === sessionId) term.write(event.data)
    })
    const inputSub = term.onData((data) => api.ssh.write(sessionId, data))
    const resizeSub = term.onResize(({ cols, rows }) => api.ssh.resize(sessionId, cols, rows))

    safeFit()
    // Informa o tamanho real e libera o que o main reteve (banner inicial).
    api.ssh.resize(sessionId, term.cols, term.rows)
    api.ssh.attach(sessionId)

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
      offData()
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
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

  function run(action: (term: Terminal) => void) {
    const term = termRef.current
    if (!term) return
    action(term)
    term.focus()
  }

  return (
    <>
      <div
        className="terminal-host"
        ref={hostRef}
        onContextMenu={(e) => {
          e.preventDefault()
          const hasSelection = termRef.current?.hasSelection() ?? false
          setMenu({ x: e.clientX, y: e.clientY, hasSelection })
        }}
      />
      {menu && active && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          items={[
            {
              label: 'Copiar',
              disabled: !menu.hasSelection,
              run: () => run(copySelection),
            },
            { label: 'Colar', run: () => run((term) => void pasteInto(term)) },
            { label: 'Selecionar tudo', run: () => run((term) => term.selectAll()) },
          ]}
        />
      )}
    </>
  )
}
