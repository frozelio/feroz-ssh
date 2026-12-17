/** Estado das abas abertas, em funcoes puras (testaveis e seguras contra cliques rapidos). */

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
