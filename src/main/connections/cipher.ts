import type { SecretCipher } from './vault'

/** O que usamos do `safeStorage` do Electron. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  getSelectedStorageBackend(): string
  encryptString(plain: string): Buffer
  decryptString(data: Buffer): string
}

/**
 * Cifra do sistema: no Windows, a DPAPI; no Linux, o chaveiro (GNOME Keyring ou KWallet).
 * No Linux sem chaveiro o Electron usaria uma chave fixa (`basic_text`), que nao protege nada:
 * nesse caso nao ha cifra e a senha nao e salva.
 */
export function createCipher(storage: SafeStorageLike, platform: string): SecretCipher {
  const hasRealBackend = (): boolean =>
    platform !== 'linux' || !['basic_text', 'unknown'].includes(storage.getSelectedStorageBackend())
  return {
    isAvailable: () => storage.isEncryptionAvailable() && hasRealBackend(),
    encrypt: (plain) => storage.encryptString(plain),
    decrypt: (data) => storage.decryptString(data),
  }
}
