/** Estado das abas abertas, em funcoes puras (testaveis e seguras contra cliques rapidos). */

import type { SessionState } from '@shared/ssh'

export interface TabsState {
  openIds: string[]
  activeId: string | null
}

export function openTab(state: TabsState, id: string): TabsState {
  return {
    openIds: state.openIds.includes(id) ? state.openIds : [...state.openIds, id],
    activeId: id,
  }
}

export function activateTab(state: TabsState, id: string): TabsState {
  return state.openIds.includes(id) ? { ...state, activeId: id } : state
}

/** Fecha a aba; se era a ativa, ativa a vizinha (a da direita, ou a ultima). */
export function closeTab(state: TabsState, id: string): TabsState {
  const index = state.openIds.indexOf(id)
  if (index === -1) return state
  const openIds = state.openIds.filter((x) => x !== id)
  const activeId =
    state.activeId === id ? (openIds[Math.min(index, openIds.length - 1)] ?? null) : state.activeId
  return { openIds, activeId }
}

/** Aba anterior (-1) ou seguinte (+1), dando a volta. */
export function cycleTab(state: TabsState, step: 1 | -1): TabsState {
  const { openIds, activeId } = state
  const index = activeId === null ? -1 : openIds.indexOf(activeId)
  if (index === -1) return state
  return { openIds, activeId: openIds[(index + step + openIds.length) % openIds.length] ?? null }
}

/** Aba pelo numero do atalho: 1 a 8 sao a posicao, 9 e sempre a ultima. */
export function tabByNumber(state: TabsState, n: number): TabsState {
  const id = n === 9 ? state.openIds[state.openIds.length - 1] : state.openIds[n - 1]
  return id === undefined ? state : { ...state, activeId: id }
}

/** Troca a sessao de uma aba sem mudar a posicao (reconectar). Se a aba sumiu, abre uma nova. */
export function replaceTab(state: TabsState, oldId: string, newId: string): TabsState {
  if (!state.openIds.includes(oldId)) return openTab(state, newId)
  return {
    openIds: state.openIds.map((id) => (id === oldId ? newId : id)),
    activeId: state.activeId === oldId ? newId : state.activeId,
  }
}

/** Fechar encerra a sessao: so dispensa a pergunta quem ja caiu ou terminou. */
export function closeNeedsConfirm(status: SessionState): boolean {
  return status === 'connected' || status === 'connecting'
}

/** Duas sessoes do mesmo servidor ganham "(2)", "(3)"... para dar para distinguir. */
export function uniqueName(name: string, taken: string[]): string {
  let candidate = name
  for (let n = 2; taken.includes(candidate); n++) candidate = `${name} (${n})`
  return candidate
}

export type Shortcut =
  | { action: 'cycle'; step: 1 | -1 }
  | { action: 'number'; n: number }
  | { action: 'close' }
  | { action: 'new' }

interface Keys {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

/**
 * Atalhos das abas. So combinacoes que o shell remoto nao usa: Ctrl+W, Ctrl+T e Alt+numero
 * continuam indo para o terminal. AltGr chega como Ctrl+Alt e e ignorado.
 */
export function tabShortcut(e: Keys): Shortcut | null {
  if (!e.ctrlKey || e.altKey || e.metaKey) return null
  if (e.key === 'Tab') return { action: 'cycle', step: e.shiftKey ? -1 : 1 }
  if (e.shiftKey) {
    if (e.code === 'KeyW') return { action: 'close' }
    if (e.code === 'KeyT') return { action: 'new' }
    return null
  }
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)
  return digit ? { action: 'number', n: Number(digit[1]) } : null
}
