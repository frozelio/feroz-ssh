/** Tamanho de cada pedido: 32 KiB e aceito por qualquer servidor SFTP. */
const CHUNK_SIZE = 32 * 1024
/** Pedidos simultaneos: sem isto, cada bloco espera uma ida e volta da rede. */
const CONCURRENCY = 64

export interface CopyOptions {
  /** Tamanho informado pela origem antes de comecar. */
  total: number
  /** Le ate `length` bytes da origem; 0 significa fim de arquivo. */
  read: (buffer: Buffer, offset: number, length: number, position: number) => Promise<number>
  write: (buffer: Buffer, offset: number, length: number, position: number) => Promise<void>
  isCancelled: () => boolean
  onBytes: (bytes: number) => void
}

/** Copia um arquivo com varios blocos em voo. Ao cancelar, deixa de pedir e de gravar. */
export async function copyParallel(options: CopyOptions): Promise<void> {
  const { total, read, write, isCancelled, onBytes } = options
  let next = 0
  let failed = false
  const stopped = (): boolean => failed || isCancelled()

  const copyRange = async (buffer: Buffer, start: number): Promise<number> => {
    let done = 0
    while (done < buffer.length && !stopped()) {
      const bytes = await read(buffer, done, buffer.length - done, start + done)
      if (bytes === 0 || stopped()) break
      await write(buffer, done, bytes, start + done)
      done += bytes
      onBytes(bytes)
    }
    return done
  }

  const worker = async (): Promise<void> => {
    try {
      while (next < total && !stopped()) {
        const start = next
        const length = Math.min(CHUNK_SIZE, total - start)
        next += length
        const copied = await copyRange(Buffer.allocUnsafe(length), start)
        if (copied < length && !stopped()) throw new Error('Unexpected end of file')
      }
    } catch (err) {
      failed = true
      throw err
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  // Sobra alem do tamanho informado: arquivo que cresceu ou que informa 0 (ex.: /proc).
  const tail = Buffer.allocUnsafe(CHUNK_SIZE)
  let position = total
  let copied = CHUNK_SIZE
  while (copied === CHUNK_SIZE && !stopped()) {
    copied = await copyRange(tail, position)
    position += copied
  }
}
