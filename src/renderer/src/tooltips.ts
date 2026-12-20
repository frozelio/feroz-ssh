/** Troca a dica nativa (`title`) por uma com o tema do app. */

const DELAY_MS = 500
const GAP = 6

/** Abaixo do elemento e centrada nele; sem espaco embaixo, vai para cima. Nunca sai da janela. */
export function placeTooltip(
  anchor: { left: number; top: number; bottom: number; width: number },
  tip: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  const centered = anchor.left + anchor.width / 2 - tip.width / 2
  const left = Math.max(GAP, Math.min(centered, view.width - tip.width - GAP))
  const below = anchor.bottom + GAP
  const top = below + tip.height <= view.height - GAP ? below : anchor.top - GAP - tip.height
  return { left, top: Math.max(GAP, top) }
}

/**
 * Ao passar o mouse, o `title` vira `data-tip` (para o sistema nao desenhar a dica dele). Botoes so
 * com icone ganham `aria-label`, para continuarem com nome nos leitores de tela.
 */
export function installTooltips(doc: Document): void {
  const tip = doc.createElement('div')
  tip.className = 'tooltip'
  tip.setAttribute('role', 'tooltip')
  let current: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const hide = (): void => {
    clearTimeout(timer)
    current = null
    tip.remove()
  }

  const show = (target: HTMLElement): void => {
    const text = target.dataset['tip']
    if (!text || !target.isConnected) return
    tip.textContent = text
    doc.body.appendChild(tip)
    const view = doc.documentElement
    const { left, top } = placeTooltip(
      target.getBoundingClientRect(),
      tip.getBoundingClientRect(),
      { width: view.clientWidth, height: view.clientHeight },
    )
    tip.style.left = `${left}px`
    tip.style.top = `${top}px`
  }

  doc.addEventListener('pointerover', (event) => {
    const target = (event.target as Element).closest<HTMLElement>('[title], [data-tip]')
    // O React pode ter escrito um `title` novo (outro idioma, outro estado).
    const title = target?.getAttribute('title')
    if (target && title !== null && title !== undefined) {
      target.dataset['tip'] = title
      target.removeAttribute('title')
      const ownLabel = target.dataset['tipLabel'] !== undefined
      if (ownLabel || (!target.hasAttribute('aria-label') && !target.textContent?.trim())) {
        target.setAttribute('aria-label', title)
        target.dataset['tipLabel'] = ''
      }
    }
    if (target === current) return
    hide()
    if (!target) return
    current = target
    timer = setTimeout(() => show(target), DELAY_MS)
  })
  for (const type of ['pointerdown', 'keydown', 'scroll', 'dragstart'] as const) {
    doc.addEventListener(type, hide, true)
  }
  doc.documentElement.addEventListener('pointerleave', hide)
}
