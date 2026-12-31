import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * O CSS roda no navegador, entao aqui so garantimos a regra que evitou um defeito real:
 * um input sem largura propria fica do tamanho padrao do navegador (~180 px) e estoura a
 * coluna estreita da porta. A medicao de verdade foi feita no app (ver tasks/historico.md).
 */
const css = readFileSync(resolve(import.meta.dirname, '../src/renderer/src/styles.css'), 'utf8')

function regra(seletor: string): string {
  const achou = [...css.matchAll(/(^|\n)([^{}\n]+)\{([^}]*)\}/g)].find(
    (m) => (m[2] as string).trim() === seletor,
  )
  return achou ? (achou[3] as string) : ''
}

describe('layout do dialogo de conexao', () => {
  it('o input do formulario preenche a propria coluna, sem estourar', () => {
    const r = regra('.field input')
    expect(r).toMatch(/width:\s*100%/)
    expect(r).toMatch(/min-width:\s*0/)
    expect(r).toMatch(/box-sizing:\s*border-box/)
  })

  it('a coluna da porta tem largura fixa e nao encolhe nem cresce', () => {
    const r = regra('.field.port')
    expect(r).toMatch(/width:\s*\d+px/)
    expect(r).toMatch(/flex:\s*none/)
  })
})

describe('camadas: dialogos acima do terminal', () => {
  it('o terminal cria o proprio contexto de empilhamento, para os destaques da busca nao vazarem', () => {
    expect(regra('.terminal-wrap')).toMatch(/isolation:\s*isolate/)
  })

  it('o fundo do dialogo tem z-index proprio, acima do menu de contexto e abaixo da dica', () => {
    const z = Number(/z-index:\s*(\d+)/.exec(regra('.modal-backdrop'))?.[1])
    const menu = Number(/z-index:\s*(\d+)/.exec(regra('.context-menu'))?.[1])
    const dica = Number(/z-index:\s*(\d+)/.exec(regra('.tooltip'))?.[1])
    expect(z).toBeGreaterThan(menu)
    expect(z).toBeLessThan(dica)
  })
})
