import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Guarda contra texto "duplamente codificado" (UTF-8 lido como ANSI), que deixa as letras
 * acentuadas ilegiveis. Ja aconteceu uma vez por causa de um edit via PowerShell.
 */
const ROOT = resolve(import.meta.dirname, '..')
const SCAN = ['src', 'tests']
const EXT = /\.(ts|tsx|css|html|md|json)$/

// A letra A maiuscula com til ou com circunflexo seguida de um byte de continuacao
// (U+0080-U+00BF), ou a sequencia de aspas tipograficas quebradas. Montado com codigos
// numericos para o proprio arquivo nao casar com a regra (nem o Prettier reescrever).
const ch = (code: number) => String.fromCharCode(code)
const CONTINUACAO = `[${ch(0x80)}-${ch(0xbf)}]`
const MOJIBAKE = new RegExp(`[${ch(0xc3)}${ch(0xc2)}]${CONTINUACAO}|${ch(0xe2)}${ch(0x20ac)}`)

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

describe('codificacao dos arquivos de texto', () => {
  const files = SCAN.flatMap((d) => walk(join(ROOT, d))).filter((f) => EXT.test(f))

  it('encontra arquivos para verificar', () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it('nenhum arquivo tem acentos corrompidos', () => {
    const ruins = files.filter((f) => MOJIBAKE.test(readFileSync(f, 'utf8')))
    expect(ruins.map((f) => f.replace(ROOT, ''))).toEqual([])
  })

  it('nenhum arquivo comeca com BOM (mantem tudo em UTF-8 puro)', () => {
    const comBom = files.filter((f) => {
      const b = readFileSync(f)
      return b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf
    })
    expect(comBom.map((f) => f.replace(ROOT, ''))).toEqual([])
  })
})
