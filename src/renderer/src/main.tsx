import { createRoot } from 'react-dom/client'
import { applyAppearance, loadAppearance } from './appearance'
import { App } from './App'
import { installTooltips } from './tooltips'
import './tokens.css'
import './styles.css'

// Aplica o tema antes do primeiro desenho, para nao piscar o tema errado.
applyAppearance(
  loadAppearance(localStorage),
  document.documentElement,
  window.matchMedia('(prefers-color-scheme: dark)').matches,
)

// No Linux, fontes do sistema e dicas no estilo do app (as nativas nao seguem o tema).
const platform = window.feroz?.app.platform
if (platform === 'linux') {
  document.documentElement.dataset['platform'] = platform
  installTooltips(document)
}

const root = document.getElementById('root')
if (!root) throw new Error('Elemento #root nao encontrado')

createRoot(root).render(<App />)
