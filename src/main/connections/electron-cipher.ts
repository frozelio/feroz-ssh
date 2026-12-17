import { safeStorage } from 'electron'
import type { SecretCipher } from './vault'

/**
 * Cria a chave de cifra do Electron ja na abertura do app. Ele so a grava em disco (no arquivo
 * "Local State") alguns segundos depois de criada; se ela nascesse no momento de salvar a primeira
 * senha e o app fosse encerrado a forca logo em seguida, essa senha ficaria impossivel de ler.
 */
export function warmUpCipher(): void {
  try {
    if (safeStorage.isEncryptionAvailable()) safeStorage.encryptString('feroz-ssh')
  } catch {
    // sem cifra disponivel o cofre simplesmente nao guarda senhas
  }
}

/** Cifra do sistema: no Windows, a DPAPI (so o mesmo usuario, neste computador, consegue decifrar). */
export const electronCipher: SecretCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data),
}
