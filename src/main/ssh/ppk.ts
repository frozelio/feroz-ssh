import { createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { argon2d, argon2i, argon2id } from 'hash-wasm'

/**
 * Chaves .ppk do PuTTY que o ssh2 nao le: a versao 3 inteira e, na versao 2, Ed25519 e ECDSA.
 * A chave e aberta e reescrita no formato do OpenSSH, so em memoria, para o ssh2 usar.
 * O Argon2 vem do hash-wasm porque o crypto do Electron (BoringSSL) nao tem.
 */
export type PpkResult =
  | { ok: true; key: Buffer }
  | { ok: false; reason: 'passphrase-required' | 'passphrase-wrong' | 'invalid' }

/** Limites contra um arquivo que travaria o app. O PuTTY usa 8 MiB e poucas dezenas de passos. */
const MAX_MEMORY_KIB = 256 * 1024
const MAX_PARALLELISM = 16
const MAX_WORK_KIB = 2 * 1024 * 1024

const HEADER = /^PuTTY-User-Key-File-([23]): (\S+)$/
const KDF = { Argon2d: argon2d, Argon2i: argon2i, Argon2id: argon2id }
const CURVES = ['nistp256', 'nistp384', 'nistp521']

class Invalid extends Error {}

interface PpkFile {
  version: 2 | 3
  type: string
  encrypted: boolean
  comment: string
  publicBlob: Buffer
  privateBlob: Buffer
  mac: Buffer
  fields: Map<string, string>
}

/** Devolve null quando o arquivo nao e um .ppk desses: quem trata e o proprio ssh2. */
export async function convertPpk(raw: Buffer, passphrase?: string): Promise<PpkResult | null> {
  const lines = raw.toString('utf8').split(/\r\n|\r|\n/)
  const header = HEADER.exec(lines[0] ?? '')
  if (!header) return null
  const [, version, type] = header
  if (version === '2' && (type === 'ssh-rsa' || type === 'ssh-dss')) return null

  try {
    const file = readFile(lines)
    if (file.encrypted && !passphrase) return { ok: false, reason: 'passphrase-required' }
    const secret = Buffer.from(file.encrypted ? (passphrase ?? '') : '', 'utf8')
    const keys = file.version === 3 ? await deriveV3(file, secret) : deriveV2(secret)
    const plain = file.encrypted
      ? decrypt(file.privateBlob, keys.cipher, keys.iv)
      : file.privateBlob
    if (!macMatches(file, plain, keys.mac)) {
      return { ok: false, reason: file.encrypted ? 'passphrase-wrong' : 'invalid' }
    }
    return { ok: true, key: toOpenSsh(file, plain) }
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, reason: 'invalid' }
    throw err
  }
}

function readFile(lines: string[]): PpkFile {
  const header = HEADER.exec(lines[0] ?? '')
  const fields = new Map<string, string>()
  const blobs = new Map<string, Buffer>()
  for (let i = 1; i < lines.length; i++) {
    const match = /^([A-Za-z0-9-]+): (.*)$/.exec(lines[i] ?? '')
    if (!match) continue
    const [, name = '', value = ''] = match
    fields.set(name, value)
    if (name === 'Public-Lines' || name === 'Private-Lines') {
      const count = integer(value, 1000)
      blobs.set(name, Buffer.from(lines.slice(i + 1, i + 1 + count).join(''), 'base64'))
      i += count
    }
  }
  const encryption = fields.get('Encryption')
  const publicBlob = blobs.get('Public-Lines')
  const privateBlob = blobs.get('Private-Lines')
  const mac = Buffer.from(fields.get('Private-MAC') ?? '', 'hex')
  if (!header || (encryption !== 'none' && encryption !== 'aes256-cbc')) throw new Invalid()
  if (!publicBlob || !privateBlob || mac.length === 0) throw new Invalid()
  return {
    version: header[1] === '3' ? 3 : 2,
    type: header[2] ?? '',
    encrypted: encryption !== 'none',
    comment: fields.get('Comment') ?? '',
    publicBlob,
    privateBlob,
    mac,
    fields,
  }
}

function integer(value: string | undefined, max: number): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Invalid()
  return n
}

interface Keys {
  cipher: Buffer
  iv: Buffer
  mac: Buffer
}

async function deriveV3(file: PpkFile, passphrase: Buffer): Promise<Keys> {
  const empty = Buffer.alloc(0)
  if (!file.encrypted) return { cipher: empty, iv: empty, mac: empty }

  const name = file.fields.get('Key-Derivation') ?? ''
  if (!Object.hasOwn(KDF, name)) throw new Invalid()
  const memorySize = integer(file.fields.get('Argon2-Memory'), MAX_MEMORY_KIB)
  const iterations = integer(file.fields.get('Argon2-Passes'), MAX_WORK_KIB)
  const parallelism = integer(file.fields.get('Argon2-Parallelism'), MAX_PARALLELISM)
  const salt = Buffer.from(file.fields.get('Argon2-Salt') ?? '', 'hex')
  if (salt.length < 8 || memorySize < 8 * parallelism) throw new Invalid()
  if (memorySize * iterations > MAX_WORK_KIB) throw new Invalid()

  const out = Buffer.from(
    await KDF[name as keyof typeof KDF]({
      password: passphrase,
      salt,
      memorySize,
      iterations,
      parallelism,
      hashLength: 80,
      outputType: 'binary',
    }),
  )
  return { cipher: out.subarray(0, 32), iv: out.subarray(32, 48), mac: out.subarray(48) }
}

function deriveV2(passphrase: Buffer): Keys {
  const sha1 = (...parts: (string | Buffer)[]): Buffer => {
    const hash = createHash('sha1')
    for (const part of parts) hash.update(part)
    return hash.digest()
  }
  return {
    cipher: Buffer.concat([
      sha1(Buffer.from([0, 0, 0, 0]), passphrase),
      sha1(Buffer.from([0, 0, 0, 1]), passphrase),
    ]).subarray(0, 32),
    iv: Buffer.alloc(16),
    mac: sha1('putty-private-key-file-mac-key', passphrase),
  }
}

function decrypt(data: Buffer, key: Buffer, iv: Buffer): Buffer {
  if (data.length === 0 || data.length % 16 !== 0) throw new Invalid()
  const decipher = createDecipheriv('aes-256-cbc', key, iv)
  decipher.setAutoPadding(false)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

function macMatches(file: PpkFile, plain: Buffer, key: Buffer): boolean {
  const data = Buffer.concat(
    [file.type, file.encrypted ? 'aes256-cbc' : 'none', file.comment, file.publicBlob, plain].map(
      sshString,
    ),
  )
  const mac = createHmac(file.version === 3 ? 'sha256' : 'sha1', key)
    .update(data)
    .digest()
  return mac.length === file.mac.length && timingSafeEqual(mac, file.mac)
}

function uint32(n: number): Buffer {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(n)
  return out
}

/** O "string" do protocolo SSH: tamanho em 4 bytes e depois os dados. */
function sshString(value: string | Buffer): Buffer {
  const data = typeof value === 'string' ? Buffer.from(value, 'utf8') : value
  return Buffer.concat([uint32(data.length), data])
}

/** Le os campos de um blob em sequencia. O que sobra no fim e preenchimento da cifra. */
function reader(blob: Buffer): () => Buffer {
  let offset = 0
  return () => {
    if (offset + 4 > blob.length) throw new Invalid()
    const end = offset + 4 + blob.readUInt32BE(offset)
    if (end > blob.length) throw new Invalid()
    const value = blob.subarray(offset + 4, end)
    offset = end
    return value
  }
}

/** Os campos da chave privada na ordem que o formato do OpenSSH pede. */
function privateFields(type: string, publicBlob: Buffer, privateBlob: Buffer): Buffer[] {
  const pub = reader(publicBlob)
  const priv = reader(privateBlob)
  if (pub().toString('latin1') !== type) throw new Invalid()

  if (type === 'ssh-rsa') {
    const [e, n] = [pub(), pub()]
    const [d, p, q, iqmp] = [priv(), priv(), priv(), priv()]
    return [n, e, d, iqmp, p, q]
  }
  if (type === 'ssh-dss') {
    return [pub(), pub(), pub(), pub(), priv()]
  }
  if (type === 'ssh-ed25519') {
    const point = pub()
    const seed = priv()
    if (point.length !== 32 || seed.length > 32) throw new Invalid()
    const full = Buffer.concat([seed, Buffer.alloc(32 - seed.length)])
    return [point, Buffer.concat([full, point])]
  }
  const curve = type.replace(/^ecdsa-sha2-/, '')
  if (type !== curve && CURVES.includes(curve)) {
    return [pub(), pub(), priv()]
  }
  throw new Invalid()
}

/** Formato "openssh-key-v1" sem cifra. Nunca vai para o disco. */
function toOpenSsh(file: PpkFile, plain: Buffer): Buffer {
  const check = randomBytes(4)
  const body = Buffer.concat([
    check,
    check,
    sshString(file.type),
    ...privateFields(file.type, file.publicBlob, plain).map(sshString),
    sshString(file.comment),
  ])
  const padding = Buffer.from(Array.from({ length: 8 - (body.length % 8) }, (_, i) => i + 1))
  const key = Buffer.concat([
    Buffer.from('openssh-key-v1\0', 'latin1'),
    sshString('none'),
    sshString('none'),
    sshString(''),
    uint32(1),
    sshString(file.publicBlob),
    sshString(Buffer.concat([body, padding])),
  ])
  const base64 = key.toString('base64').replace(/.{70}/g, '$&\n')
  return Buffer.from(
    `-----BEGIN OPENSSH PRIVATE KEY-----\n${base64.trimEnd()}\n-----END OPENSSH PRIVATE KEY-----\n`,
  )
}
