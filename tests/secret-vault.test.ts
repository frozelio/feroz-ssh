import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SecretVault, SecretsUnavailableError } from '../src/main/connections/vault'
import { FakeCipher } from './helpers/fake-cipher'

const SECRET = 'Canario-Senha-9f2c!'
const PHRASE = 'Canario-Frase-77aa'

let dir: string
let file: string
let cipher: FakeCipher

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'feroz-vault-'))
  file = join(dir, 'secrets.json')
  cipher = new FakeCipher()
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const open = () => new SecretVault(file, cipher)

/** Todo o texto de todos os arquivos da pasta (inclui .bak, .tmp e quarentena). */
function everythingOnDisk(): string {
  return readdirSync(dir)
    .map((n) => readFileSync(join(dir, n), 'utf8'))
    .join('\n')
}

describe('guardar e ler', () => {
  it('guarda, le de volta e sobrevive a "reiniciar"', () => {
    const v = open()
    v.set('c1', { password: SECRET, passphrase: PHRASE })
    expect(v.get('c1')).toEqual({ password: SECRET, passphrase: PHRASE })
    expect(v.has('c1')).toEqual({ password: true, passphrase: true })

    const depois = open()
    expect(depois.get('c1')).toEqual({ password: SECRET, passphrase: PHRASE })
    expect(depois.has('c1')).toEqual({ password: true, passphrase: true })
  })

  it('os segredos NUNCA aparecem em texto no disco (nem no .bak nem em temporarios)', () => {
    const v = open()
    v.set('c1', { password: SECRET })
    v.set('c1', { passphrase: PHRASE }) // segunda gravacao cria o .bak
    v.set('c2', { password: SECRET })
    const disco = everythingOnDisk()
    expect(readdirSync(dir)).toContain('secrets.json.bak')
    for (const segredo of [SECRET, PHRASE]) {
      expect(disco).not.toContain(segredo)
      expect(disco).not.toContain(Buffer.from(segredo).toString('base64'))
      expect(disco).not.toContain(Buffer.from(segredo).toString('hex'))
    }
  })

  it('conexao sem segredo', () => {
    const v = open()
    expect(v.get('nada')).toEqual({})
    expect(v.has('nada')).toEqual({ password: false, passphrase: false })
  })

  it('atualizar um segredo nao mexe no outro; vazio e null apagam; ausente mantem', () => {
    const v = open()
    v.set('c1', { password: SECRET, passphrase: PHRASE })
    v.set('c1', { password: 'nova' })
    expect(v.get('c1')).toEqual({ password: 'nova', passphrase: PHRASE })
    v.set('c1', {}) // nada a mudar
    expect(v.get('c1')).toEqual({ password: 'nova', passphrase: PHRASE })
    v.set('c1', { passphrase: null })
    expect(v.get('c1')).toEqual({ password: 'nova' })
    v.set('c1', { password: '' })
    expect(v.get('c1')).toEqual({})
    expect(open().has('c1')).toEqual({ password: false, passphrase: false })
    // sem segredos, a entrada some do arquivo
    expect(JSON.parse(readFileSync(file, 'utf8')).entries).toEqual([])
  })

  it('apagar segredo que nao existe nao grava nada', () => {
    const v = open()
    v.set('c1', { password: null, passphrase: null })
    expect(readdirSync(dir)).toEqual([])
  })

  it('remove uma conexao inteira', () => {
    const v = open()
    v.set('c1', { password: SECRET })
    v.set('c2', { password: 'outra' })
    v.remove('c1')
    expect(open().get('c1')).toEqual({})
    expect(open().get('c2')).toEqual({ password: 'outra' })
    v.remove('nao-existe') // sem erro
  })

  it('prune apaga so o que sobrou de conexoes que nao existem mais', () => {
    const v = open()
    v.set('vivo', { password: 'a' })
    v.set('morto', { password: 'b' })
    expect(v.prune(new Set(['vivo']))).toBe(1)
    expect(v.prune(new Set(['vivo']))).toBe(0)
    expect(open().get('morto')).toEqual({})
    expect(open().get('vivo')).toEqual({ password: 'a' })
  })

  it('aceita senhas com acentos, emoji e espacos', () => {
    const v = open()
    const dificil = '  pãoção 🔐 com espaços  '
    v.set('c1', { password: dificil })
    expect(open().get('c1').password).toBe(dificil)
  })
})

describe('sem cifra disponivel: nunca grava em texto puro', () => {
  it('recusa guardar e nao cria arquivo nenhum', () => {
    cipher.available = false
    const v = open()
    expect(() => v.set('c1', { password: SECRET })).toThrow(SecretsUnavailableError)
    expect(readdirSync(dir)).toEqual([])
    expect(v.cipherAvailable).toBe(false)
  })

  it('mas apagar um segredo continua permitido', () => {
    const v = open()
    v.set('c1', { password: SECRET })
    cipher.available = false
    const depois = open()
    expect(depois.has('c1')).toEqual({ password: false, passphrase: false }) // nao da para ler agora
    depois.set('c1', { password: null })
    expect(JSON.parse(readFileSync(file, 'utf8')).entries).toEqual([])
  })
})

describe('segredo de outro usuario ou outro computador', () => {
  it('existe no arquivo, mas aparece como "sem segredo" e nao quebra nada', () => {
    open().set('c1', { password: SECRET })
    cipher.owner = 'bia' // outro usuario do Windows
    const v = open()
    expect(v.has('c1')).toEqual({ password: false, passphrase: false })
    expect(v.get('c1')).toEqual({})
  })

  it('o usuario pode salvar uma senha nova por cima', () => {
    open().set('c1', { password: SECRET })
    cipher.owner = 'bia'
    const v = open()
    v.set('c1', { password: 'minha' })
    expect(v.get('c1')).toEqual({ password: 'minha' })
  })

  it('nao apaga o segredo ilegivel so por nao conseguir le-lo', () => {
    open().set('c1', { password: SECRET })
    cipher.owner = 'bia'
    open().set('c2', { password: 'x' }) // grava outra entrada
    cipher.owner = 'ana'
    expect(open().get('c1')).toEqual({ password: SECRET })
  })
})

describe('arquivo danificado ou de versao nova', () => {
  it('danificado com copia: restaura a copia e avisa', () => {
    const v = open()
    v.set('c1', { password: 'a' })
    v.set('c1', { password: 'b' })
    writeFileSync(file, '{ quebrado')
    const r = open()
    expect(r.get('c1')).toEqual({ password: 'a' }) // a copia tinha a versao anterior
    expect(r.notice).toContain('cópia anterior')
  })

  it('danificado sem copia: comeca vazio e avisa que e preciso digitar de novo', () => {
    writeFileSync(file, 'lixo')
    const r = open()
    expect(r.get('c1')).toEqual({})
    expect(r.notice).toContain('digitar as senhas de novo')
    r.set('c1', { password: 'nova' })
    expect(open().get('c1')).toEqual({ password: 'nova' })
  })

  it.each([
    ['entrada sem id', { version: 1, entries: [{ password: 'AAAA' }] }],
    ['valor que nao e base64', { version: 1, entries: [{ id: 'c1', password: 'nao e base64!!' }] }],
    ['id repetido', { version: 1, entries: [{ id: 'c1' }, { id: 'c1' }] }],
    ['sem lista', { version: 1 }],
  ])('formato errado conta como danificado: %s', (_n, conteudo) => {
    writeFileSync(file, JSON.stringify(conteudo))
    expect(open().notice).not.toBeNull()
  })

  it('versao mais nova: nao toca no arquivo e recusa guardar segredos', () => {
    const original = JSON.stringify({ version: 99, entries: [] })
    writeFileSync(file, original)
    const v = open()
    expect(() => v.set('c1', { password: SECRET })).toThrow(SecretsUnavailableError)
    expect(v.prune(new Set())).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe(original)
    expect(readdirSync(dir)).toEqual(['secrets.json'])
  })
})
