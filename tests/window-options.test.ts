import { describe, expect, it } from 'vitest'
import { createWindowOptions, isAllowedNavigation } from '../src/main/window-options'
import { buildCsp } from '../src/shared/csp'
import { IPC } from '../src/shared/ipc'

describe('createWindowOptions (defaults seguros do Electron)', () => {
  const prefs = createWindowOptions('C:/app/preload.js').webPreferences ?? {}

  it('isola o contexto e desliga o Node no renderer', () => {
    expect(prefs.contextIsolation).toBe(true)
    expect(prefs.nodeIntegration).toBe(false)
    expect(prefs.nodeIntegrationInWorker).toBe(false)
    expect(prefs.nodeIntegrationInSubFrames).toBe(false)
  })

  it('liga o sandbox e a seguranca web, sem webview', () => {
    expect(prefs.sandbox).toBe(true)
    expect(prefs.webSecurity).toBe(true)
    expect(prefs.allowRunningInsecureContent).toBe(false)
    expect(prefs.webviewTag).toBe(false)
  })

  it('usa o preload informado', () => {
    expect(prefs.preload).toBe('C:/app/preload.js')
  })
})

describe('isAllowedNavigation', () => {
  it('aceita arquivo local e o servidor de desenvolvimento', () => {
    expect(isAllowedNavigation('file:///C:/app/index.html', undefined)).toBe(true)
    expect(isAllowedNavigation('http://localhost:5173/x', 'http://localhost:5173')).toBe(true)
  })

  it('recusa sites externos', () => {
    expect(isAllowedNavigation('https://exemplo.com', undefined)).toBe(false)
    expect(isAllowedNavigation('http://localhost:9999', 'http://localhost:5173')).toBe(false)
  })
})

describe('buildCsp', () => {
  it('em producao so aceita scripts do proprio app e nenhuma conexao de rede', () => {
    const csp = buildCsp(false)
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toContain("'unsafe-inline'; style") // scripts nao tem unsafe-inline
    expect(csp).toMatch(/script-src 'self';/)
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain("default-src 'none'")
  })

  it('em desenvolvimento libera o servidor local', () => {
    const csp = buildCsp(true)
    expect(csp).toContain('ws://localhost:*')
  })
})

describe('contrato IPC', () => {
  it('tem canais unicos', () => {
    const canais = Object.values(IPC)
    expect(new Set(canais).size).toBe(canais.length)
  })
})
