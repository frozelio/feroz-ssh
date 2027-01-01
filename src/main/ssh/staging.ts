import { randomBytes } from 'node:crypto'
import fs from 'node:fs'

/** Prefixo curto do nome: com o sufixo, ainda cabe no limite de 255 bytes dos sistemas de arquivos. */
const NAME_PREFIX_CHARS = 60

/** Nome temporario na mesma pasta do destino, unico para nao cair sobre um arquivo do usuario. */
export function partPath(target: string): string {
  const cut = Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')) + 1
  const name = target.slice(cut, cut + NAME_PREFIX_CHARS)
  return `${target.slice(0, cut)}${name}.${randomBytes(4).toString('hex')}.part`
}

export interface LocalStage {
  /** Arquivo onde gravar. O destino so muda no `commit`. */
  tempPath: string
  commit(): Promise<void>
  discard(): Promise<void>
}

/** Prepara a gravacao local sem tocar no destino. Falha se ele existir e nao puder ser gravado. */
export async function stageLocalFile(localPath: string): Promise<LocalStage> {
  let finalPath = localPath
  let mode: number | undefined
  try {
    // Atalho: troca o arquivo apontado e mantem o atalho
    finalPath = await fs.promises.realpath(localPath)
    const st = await fs.promises.stat(finalPath)
    if (!st.isFile()) throw new Error('NOT_A_FILE')
    mode = st.mode & 0o7777
    await fs.promises.access(finalPath, fs.constants.W_OK)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }

  const tempPath = partPath(finalPath)
  return {
    tempPath,
    commit: async () => {
      if (mode !== undefined) await fs.promises.chmod(tempPath, mode)
      await fs.promises.rename(tempPath, finalPath)
    },
    discard: () => fs.promises.unlink(tempPath).catch(() => undefined),
  }
}
