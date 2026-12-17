import type { SecretCipher } from '../../src/main/connections/vault'

/**
 * Cifra de mentira para os testes: embaralha os bytes e marca o resultado, como a DPAPI faria
 * (so quem cifrou consegue decifrar). Nao e seguranca de verdade, so garante que o texto original
 * nao apareca no arquivo e que "outro usuario" nao consiga ler.
 */
export class FakeCipher implements SecretCipher {
  available = true
  /** Muda a "identidade": o que foi cifrado por outra identidade nao decifra. */
  owner = 'ana'

  isAvailable(): boolean {
    return this.available
  }

  encrypt(plain: string): Buffer {
    const bytes = Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a)
    return Buffer.concat([Buffer.from(`${this.owner}:`, 'utf8'), bytes])
  }

  decrypt(data: Buffer): string {
    const prefix = `${this.owner}:`
    if (!data.subarray(0, prefix.length).equals(Buffer.from(prefix, 'utf8'))) {
      throw new Error('nao foi possivel decifrar')
    }
    return Buffer.from(data.subarray(prefix.length).map((b) => b ^ 0x5a)).toString('utf8')
  }
}
