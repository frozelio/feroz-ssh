import type { BrowserWindowConstructorOptions } from 'electron'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Opcoes seguras da janela principal. Isoladas aqui para serem testadas sem abrir o Electron. */
export function createWindowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  return {
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'feroz-ssh',
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  }
}

/**
 * Permite apenas a pagina do proprio app: o `index.html` instalado (e nenhum outro arquivo local)
 * ou, em desenvolvimento, a origem exata do servidor do Vite.
 */
export function isAllowedNavigation(
  url: string,
  indexPath: string,
  devServerUrl: string | undefined,
  platform: string = process.platform,
): boolean {
  try {
    const target = new URL(url)
    if (devServerUrl) return target.origin === new URL(devServerUrl).origin
    if (target.protocol !== 'file:' || target.host !== '') return false
    // Compara caminhos, nao textos: acentos e espacos podem vir codificados de formas diferentes.
    // So o Windows ignora maiusculas; no Linux, outra caixa e outro arquivo.
    const key = (path: string) =>
      platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
    return key(fileURLToPath(target)) === key(indexPath)
  } catch {
    return false
  }
}
