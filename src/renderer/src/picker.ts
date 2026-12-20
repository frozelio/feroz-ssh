/**
 * Ha uma caixa de escolha aberta? Enquanto houver, Esc e o clique fora fecham so a lista (no Linux
 * ela e desenhada pela pagina, entao esses eventos tambem chegariam ao dialogo).
 */
export const isPickerOpen = (): boolean => document.querySelector('select:open') !== null
