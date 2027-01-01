import { Server, utils, type AuthenticationType, type ParsedKey, type SFTPWrapper } from 'ssh2'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

interface Protocol {
  requestFailure(): void
  _packetRW: {
    write: { allocStart: number; alloc(size: number): Buffer; finalize(packet: Buffer): Buffer }
  }
}

const { sendPacket } = createRequire(import.meta.url)('ssh2/lib/protocol/utils.js') as {
  sendPacket(proto: Protocol, packet: Buffer): void
}

export interface TestServer {
  port: number
  /** Janelas (colunas x linhas) recebidas do cliente, na ordem. */
  resizes: { cols: number; rows: number }[]
  ptyInfo: { cols: number; rows: number; term?: string } | null
  /** Variaveis de ambiente pedidas pelo cliente. */
  env: Record<string, string>
  /** Metodos de autenticacao que o cliente tentou, na ordem. */
  attempts: string[]
  /** Chave privada (formato OpenSSH) do host deste servidor. */
  hostKey: string
  /** Encerra as sessoes abertas do lado do servidor (simula queda). */
  dropClients(): void
  stop(): Promise<void>
}

export interface TestServerOptions {
  /** Reaproveita uma chave de host (para simular o MESMO servidor ou um servidor trocado). */
  hostKey?: string
  /** Chaves publicas autorizadas para TEST_USER (login por chave). */
  authorizedKeys?: ParsedKey[]
  /** Pede verificacao interativa (ex.: codigo do celular) e confere as respostas. */
  keyboard?: { prompts: { prompt: string; echo: boolean }[]; answers: string[] }
  /** Se false, a senha comum nao e aceita (so chave e/ou verificacao interativa). Padrao: true. */
  allowPassword?: boolean
  /** Pasta raiz usada pelo subsistema SFTP e pelo SCP (`exec scp -t/-f`). */
  sftpRoot?: string
  /** Quando true, recusa o subsistema SFTP mesmo com `sftpRoot` (para testar fallback SCP). */
  disableSftp?: boolean
  /** Quando true, o `exec` so atende `scp`, como em equipamentos sem shell. */
  noShell?: boolean
  /**
   * Como o servidor responde a um pedido que nao conhece, caso do keepalive. O RouterOS (MikroTik)
   * responde UNIMPLEMENTED; `silent` simula uma conexao morta. Padrao: REQUEST_FAILURE (OpenSSH).
   */
  keepaliveReply?: 'unimplemented' | 'silent'
}

/**
 * Gera uma chave ed25519. Ja vimos o gerador do ssh2 devolver, uma vez, uma chave que o proprio
 * ssh2 recusou ("Malformed OpenSSH private key"); sem causa conhecida. Por isso a chave e
 * conferida e, se vier ruim, gerada de novo.
 */
export function generateReadableKeyPair(passphrase?: string): { private: string; public: string } {
  for (let tentativa = 0; tentativa < 10; tentativa++) {
    const pair = passphrase
      ? utils.generateKeyPairSync('ed25519', { passphrase, cipher: 'aes256-ctr', rounds: 16 })
      : utils.generateKeyPairSync('ed25519')
    if (!(utils.parseKey(pair.private, passphrase) instanceof Error)) return pair
  }
  throw new Error('nao foi possivel gerar uma chave valida')
}

export function generateReadableHostKey(): string {
  return generateReadableKeyPair().private
}

export const TEST_USER = 'tester'
export const TEST_PASSWORD = 'senha-de-teste-123'

/** Troca, nos internos do ssh2, a resposta que o servidor de mentira da ao keepalive. */
function replaceRequestFailure(client: object, reply: 'unimplemented' | 'silent'): void {
  const proto = (client as { _protocol: Protocol })._protocol
  proto.requestFailure = () => {
    if (reply === 'silent') return
    const writer = proto._packetRW.write
    const start = writer.allocStart
    const packet = writer.alloc(5)
    packet[start] = 3 // SSH_MSG_UNIMPLEMENTED
    packet.writeUInt32BE(0, start + 1)
    sendPacket(proto, writer.finalize(packet))
  }
}

/** Servidor SSH de mentira: aceita um usuario, abre shell e devolve (eco) o que recebe. */
export async function startTestServer(options: TestServerOptions = {}): Promise<TestServer> {
  const hostKey = options.hostKey ?? generateReadableHostKey()
  const allowPassword = options.allowPassword ?? true
  const env: Record<string, string> = {}
  const clients = new Set<{ end(): void }>()
  const state: TestServer = {
    port: 0,
    resizes: [],
    ptyInfo: null,
    attempts: [],
    hostKey,
    env,
    dropClients: () => clients.forEach((c) => c.end()),
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  }

  const methods: AuthenticationType[] = []
  if (allowPassword) methods.push('password')
  if (options.authorizedKeys) methods.push('publickey')
  if (options.keyboard) methods.push('keyboard-interactive')

  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    clients.add(client)
    if (options.keepaliveReply) replaceRequestFailure(client, options.keepaliveReply)
    client.on('close', () => clients.delete(client))
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      state.attempts.push(ctx.method)
      if (ctx.username !== TEST_USER) return ctx.reject(methods)

      if (ctx.method === 'password' && allowPassword && ctx.password === TEST_PASSWORD) {
        return ctx.accept()
      }

      if (ctx.method === 'publickey' && options.authorizedKeys) {
        const known = options.authorizedKeys.find(
          (k) => k.type === ctx.key.algo && Buffer.compare(k.getPublicSSH(), ctx.key.data) === 0,
        )
        if (!known) return ctx.reject(methods)
        // Sem assinatura e so a sondagem "essa chave serve?"; com assinatura, confere de verdade.
        if (!ctx.signature) return ctx.accept()
        const valid = known.verify(ctx.blob as Buffer, ctx.signature, ctx.hashAlgo)
        return valid === true ? ctx.accept() : ctx.reject(methods)
      }

      if (ctx.method === 'keyboard-interactive' && options.keyboard) {
        const { prompts, answers } = options.keyboard
        return ctx.prompt(prompts, 'Verificação em duas etapas', 'Informe o código.', (given) => {
          const certo = given.length === answers.length && given.every((g, i) => g === answers[i])
          if (certo) ctx.accept()
          else ctx.reject(methods)
        })
      }

      return ctx.reject(methods)
    })
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty, _reject, info) => {
          state.ptyInfo = { cols: info.cols, rows: info.rows, term: info.term }
          acceptPty()
        })
        session.on('env', (acceptEnv, _reject, info) => {
          env[info.key] = info.val
          acceptEnv?.()
        })
        session.on('window-change', (acceptWc, _reject, info) => {
          state.resizes.push({ cols: info.cols, rows: info.rows })
          acceptWc?.()
        })
        session.on('shell', (acceptShell) => {
          const stream = acceptShell()
          stream.write('bem-vindo\r\n')
          stream.on('data', (data: Buffer) => stream.write(data))
        })
        session.on('sftp', (acceptSftp, rejectSftp) => {
          if (!options.sftpRoot || options.disableSftp) {
            rejectSftp()
            return
          }
          attachSftpHandler(acceptSftp(), options.sftpRoot)
        })
        session.on('exec', (acceptExec, rejectExec, info) => {
          if (!options.sftpRoot) {
            rejectExec()
            return
          }
          handleScpExec(acceptExec(), info.command, options.sftpRoot, !options.noShell)
        })
      })
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  state.port = (server.address() as AddressInfo).port
  return state
}

const SFTP_STATUS = utils.sftp.STATUS_CODE

interface SandboxTarget {
  fsPath: string
  posixPath: string
}

function resolveSandboxPath(root: string, remotePath: string): SandboxTarget | null {
  const baseRoot = path.resolve(root)
  const raw = remotePath.trim()
  const normalizedPosix = path.posix.normalize(
    raw === '' || raw === '.' ? '/' : raw.startsWith('/') ? raw : `/${raw}`,
  )
  if (normalizedPosix.startsWith('/..')) return null

  const rel = normalizedPosix === '/' ? '' : normalizedPosix.slice(1)
  const fsPath = path.resolve(baseRoot, rel)
  if (fsPath !== baseRoot && !fsPath.startsWith(baseRoot + path.sep)) return null

  return { fsPath, posixPath: normalizedPosix }
}

function statsToAttrs(st: fs.Stats) {
  return {
    mode: st.mode,
    uid: 1000,
    gid: 1000,
    size: st.size,
    atime: Math.floor(st.atimeMs / 1000),
    mtime: Math.floor(st.mtimeMs / 1000),
  }
}

function mapFsErrorToSftp(err: unknown): number {
  const code = (err as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOENT') return SFTP_STATUS.NO_SUCH_FILE
  if (code === 'EACCES' || code === 'EPERM') return SFTP_STATUS.PERMISSION_DENIED
  return SFTP_STATUS.FAILURE
}

function encodeHandle(id: number): Buffer {
  const buf = Buffer.allocUnsafe(4)
  buf.writeUInt32BE(id, 0)
  return buf
}

function decodeHandle(buf: Buffer): number {
  return buf.length === 4 ? buf.readUInt32BE(0) : -1
}

type SftpHandleEntry =
  { kind: 'file'; fd: fs.promises.FileHandle } | { kind: 'dir'; fsPath: string; readDone: boolean }

function attachSftpHandler(sftp: SFTPWrapper, root: string): void {
  let nextHandleId = 1
  const handles = new Map<number, SftpHandleEntry>()

  const closeAll = (): void => {
    for (const entry of handles.values()) {
      if (entry.kind === 'file') {
        void entry.fd.close().catch(() => undefined)
      }
    }
    handles.clear()
  }

  sftp.on('end', closeAll)
  sftp.on('close', closeAll)

  sftp.on('REALPATH', async (reqId, reqPath) => {
    const target = resolveSandboxPath(root, reqPath)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    try {
      const st = await fs.promises.stat(target.fsPath)
      const real = await fs.promises.realpath(target.fsPath)
      const base = await fs.promises.realpath(root)
      const posixPath = `/${path.relative(base, real).split(path.sep).join('/')}`
      sftp.name(reqId, [{ filename: posixPath, longname: posixPath, attrs: statsToAttrs(st) }])
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  const handleStat = async (reqId: number, reqPath: string, useLstat: boolean): Promise<void> => {
    const target = resolveSandboxPath(root, reqPath)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    try {
      const st = useLstat
        ? await fs.promises.lstat(target.fsPath)
        : await fs.promises.stat(target.fsPath)
      sftp.attrs(reqId, statsToAttrs(st))
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  }

  sftp.on('STAT', (reqId, reqPath) => void handleStat(reqId, reqPath, false))
  sftp.on('LSTAT', (reqId, reqPath) => void handleStat(reqId, reqPath, true))

  sftp.on('FSTAT', async (reqId, handle) => {
    const entry = handles.get(decodeHandle(handle))
    if (!entry || entry.kind !== 'file') {
      sftp.status(reqId, SFTP_STATUS.FAILURE)
      return
    }
    try {
      const st = await entry.fd.stat()
      sftp.attrs(reqId, statsToAttrs(st))
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('OPENDIR', async (reqId, reqPath) => {
    const target = resolveSandboxPath(root, reqPath)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    try {
      const st = await fs.promises.stat(target.fsPath)
      if (!st.isDirectory()) {
        sftp.status(reqId, SFTP_STATUS.FAILURE)
        return
      }
      const id = nextHandleId++
      handles.set(id, { kind: 'dir', fsPath: target.fsPath, readDone: false })
      sftp.handle(reqId, encodeHandle(id))
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('READDIR', async (reqId, handle) => {
    const entry = handles.get(decodeHandle(handle))
    if (!entry || entry.kind !== 'dir') {
      sftp.status(reqId, SFTP_STATUS.FAILURE)
      return
    }
    if (entry.readDone) {
      sftp.status(reqId, SFTP_STATUS.EOF)
      return
    }
    entry.readDone = true
    try {
      const names = await fs.promises.readdir(entry.fsPath)
      const list = await Promise.all(
        names.map(async (name) => {
          const st = await fs.promises.lstat(path.join(entry.fsPath, name))
          const prefix = st.isDirectory() ? 'd' : st.isSymbolicLink() ? 'l' : '-'
          const longname = `${prefix}rwxr-xr-x 1 user group ${st.size} Jan 01 00:00 ${name}`
          return { filename: name, longname, attrs: statsToAttrs(st) }
        }),
      )
      sftp.name(reqId, list)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('OPEN', async (reqId, filename, flags) => {
    const target = resolveSandboxPath(root, filename)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    const modeStr = utils.sftp.flagsToString(flags)
    if (!modeStr) {
      sftp.status(reqId, SFTP_STATUS.BAD_MESSAGE)
      return
    }
    try {
      const fd = await fs.promises.open(target.fsPath, modeStr)
      const id = nextHandleId++
      handles.set(id, { kind: 'file', fd })
      sftp.handle(reqId, encodeHandle(id))
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('READ', async (reqId, handle, offset, len) => {
    const entry = handles.get(decodeHandle(handle))
    if (!entry || entry.kind !== 'file') {
      sftp.status(reqId, SFTP_STATUS.FAILURE)
      return
    }
    try {
      const buf = Buffer.allocUnsafe(len)
      const { bytesRead } = await entry.fd.read(buf, 0, len, offset)
      if (bytesRead === 0) {
        sftp.status(reqId, SFTP_STATUS.EOF)
      } else {
        sftp.data(reqId, buf.subarray(0, bytesRead))
      }
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('WRITE', async (reqId, handle, offset, data) => {
    const entry = handles.get(decodeHandle(handle))
    if (!entry || entry.kind !== 'file') {
      sftp.status(reqId, SFTP_STATUS.FAILURE)
      return
    }
    try {
      await entry.fd.write(data, 0, data.length, offset)
      sftp.status(reqId, SFTP_STATUS.OK)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('CLOSE', async (reqId, handle) => {
    const id = decodeHandle(handle)
    const entry = handles.get(id)
    if (!entry) {
      sftp.status(reqId, SFTP_STATUS.FAILURE)
      return
    }
    handles.delete(id)
    if (entry.kind === 'file') {
      await entry.fd.close().catch(() => undefined)
    }
    sftp.status(reqId, SFTP_STATUS.OK)
  })

  sftp.on('MKDIR', async (reqId, reqPath) => {
    const target = resolveSandboxPath(root, reqPath)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    try {
      await fs.promises.mkdir(target.fsPath)
      sftp.status(reqId, SFTP_STATUS.OK)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('RMDIR', async (reqId, reqPath) => {
    const target = resolveSandboxPath(root, reqPath)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    try {
      await fs.promises.rmdir(target.fsPath)
      sftp.status(reqId, SFTP_STATUS.OK)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('REMOVE', async (reqId, reqPath) => {
    const target = resolveSandboxPath(root, reqPath)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    try {
      await fs.promises.unlink(target.fsPath)
      sftp.status(reqId, SFTP_STATUS.OK)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('RENAME', async (reqId, oldPath, newPath) => {
    const oldTarget = resolveSandboxPath(root, oldPath)
    const newTarget = resolveSandboxPath(root, newPath)
    if (!oldTarget || !newTarget) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    // SFTP v3 (OpenSSH): renomear sobre um arquivo existente falha
    if (fs.existsSync(newTarget.fsPath)) {
      sftp.status(reqId, SFTP_STATUS.FAILURE)
      return
    }
    try {
      await fs.promises.rename(oldTarget.fsPath, newTarget.fsPath)
      sftp.status(reqId, SFTP_STATUS.OK)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('SETSTAT', async (reqId, reqPath, attrs) => {
    const target = resolveSandboxPath(root, reqPath)
    if (!target) {
      sftp.status(reqId, SFTP_STATUS.PERMISSION_DENIED)
      return
    }
    try {
      if (attrs.mode !== undefined) {
        await fs.promises.chmod(target.fsPath, attrs.mode & 0o7777)
      }
      sftp.status(reqId, SFTP_STATUS.OK)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })

  sftp.on('FSETSTAT', async (reqId, handle, attrs) => {
    const entry = handles.get(decodeHandle(handle))
    if (!entry || entry.kind !== 'file') {
      sftp.status(reqId, SFTP_STATUS.FAILURE)
      return
    }
    try {
      if (attrs.mode !== undefined) {
        await entry.fd.chmod(attrs.mode & 0o7777)
      }
      sftp.status(reqId, SFTP_STATUS.OK)
    } catch (err) {
      sftp.status(reqId, mapFsErrorToSftp(err))
    }
  })
}

function unquoteScpArg(arg: string): string {
  const trimmed = arg.trim()
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/'\\''/g, "'")
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseScpCommand(command: string): { mode: 'sink' | 'source'; target: string } | null {
  const match = /^\s*scp\s+(?:-[pq]\s+)*-(t|f)\s+(.+)\s*$/.exec(command)
  if (!match || !match[2]) return null
  return {
    mode: match[1] === 't' ? 'sink' : 'source',
    target: unquoteScpArg(match[2]),
  }
}

// No Windows o `sh` vem com o Git e em geral nao esta no PATH
const SH = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\sh.exe' : 'sh'

/** Roda o script de verdade, com os caminhos trocados para dentro da pasta de teste. */
function runShell(stream: import('ssh2').ServerChannel, command: string, root: string): boolean {
  const match = /^sh -c '([^']*)' sh(.*)$/.exec(command)
  if (!match) return false
  const args = [...(match[2] ?? '').matchAll(/ ('(?:[^']|'\\'')*')/g)].map(
    (m) => resolveSandboxPath(root, unquoteScpArg(m[1] ?? ''))?.fsPath ?? '',
  )
  const run = spawnSync(SH, ['-c', match[1] ?? '', 'sh', ...args])
  if (run.stdout?.length) stream.write(run.stdout)
  stream.exit(run.status ?? 127)
  stream.end()
  return true
}

function handleScpExec(
  stream: import('ssh2').ServerChannel,
  command: string,
  root: string,
  shell: boolean,
): void {
  if (shell && runShell(stream, command, root)) return
  const rm = shell ? /^\s*rm -f -- (.+)$/.exec(command) : null
  if (rm?.[1]) {
    const victim = resolveSandboxPath(root, unquoteScpArg(rm[1]))
    if (victim) fs.rmSync(victim.fsPath, { force: true })
    stream.exit(victim ? 0 : 1)
    stream.end()
    return
  }
  const parsed = parseScpCommand(command)
  if (!parsed) {
    stream.stderr.write('unsupported command\n')
    stream.exit(1)
    stream.end()
    return
  }

  const target = resolveSandboxPath(root, parsed.target)
  if (!target) {
    stream.write('\x01Permission denied\n')
    stream.exit(1)
    stream.end()
    return
  }

  if (parsed.mode === 'sink') {
    handleScpSink(stream, target.fsPath)
  } else {
    void handleScpSource(stream, target.fsPath)
  }
}

function handleScpSink(stream: import('ssh2').ServerChannel, targetFsPath: string): void {
  let phase: 'header' | 'data' | 'eof' | 'done' = 'header'
  let buffer = Buffer.alloc(0)
  let remaining = 0
  let outStream: fs.WriteStream | null = null

  const fail = (message: string): void => {
    phase = 'done'
    outStream?.destroy()
    stream.write(`\x01${message}\n`)
    stream.exit(1)
    stream.end()
  }

  stream.write('\0')

  stream.on('data', (chunk: Buffer) => {
    if (phase === 'done') return
    buffer = Buffer.concat([buffer, chunk])

    while (true) {
      if (phase === 'header') {
        const nl = buffer.indexOf(0x0a)
        if (nl === -1) return
        const line = buffer.subarray(0, nl).toString('utf8')
        buffer = buffer.subarray(nl + 1)

        const match = /^C([0-7]{4})\s+(\d+)\s+(.+)$/.exec(line)
        if (!match || !match[3]) {
          fail('Invalid SCP header')
          return
        }
        const size = Number(match[2])
        const filename = path.posix.basename(match[3])
        if (
          !Number.isSafeInteger(size) ||
          size < 0 ||
          !filename ||
          filename === '.' ||
          filename === '..'
        ) {
          fail('Invalid SCP file metadata')
          return
        }

        let destPath = targetFsPath
        try {
          if (fs.existsSync(targetFsPath) && fs.statSync(targetFsPath).isDirectory()) {
            destPath = path.join(targetFsPath, filename)
          }
        } catch {
          // destPath permanece como targetFsPath
        }

        outStream = fs.createWriteStream(destPath)
        outStream.on('error', () => fail('Write failed'))
        remaining = size
        phase = remaining === 0 ? 'eof' : 'data'
        stream.write('\0')
        continue
      }

      if (phase === 'data') {
        if (buffer.length === 0) return
        const take = Math.min(remaining, buffer.length)
        outStream?.write(buffer.subarray(0, take))
        buffer = buffer.subarray(take)
        remaining -= take
        if (remaining === 0) {
          phase = 'eof'
        }
        continue
      }

      if (phase === 'eof') {
        if (buffer.length === 0) return
        if (buffer[0] !== 0) {
          fail('Expected SCP EOF byte')
          return
        }
        phase = 'done'
        outStream?.end(() => {
          stream.write('\0')
          stream.exit(0)
          stream.end()
        })
        return
      }
    }
  })
}

async function handleScpSource(
  stream: import('ssh2').ServerChannel,
  targetFsPath: string,
): Promise<void> {
  const waitAck = (): Promise<boolean> =>
    new Promise((resolve) => {
      const onData = (chunk: Buffer): void => {
        stream.removeListener('data', onData)
        stream.removeListener('close', onClose)
        resolve(chunk.length > 0 && chunk[0] === 0)
      }
      const onClose = (): void => {
        stream.removeListener('data', onData)
        resolve(false)
      }
      stream.on('data', onData)
      stream.on('close', onClose)
    })

  try {
    if (!(await waitAck())) {
      stream.exit(1)
      stream.end()
      return
    }
    const st = await fs.promises.stat(targetFsPath)
    if (!st.isFile()) {
      stream.write('\x01Not a regular file\n')
      stream.exit(1)
      stream.end()
      return
    }
    const mode = (st.mode & 0o777).toString(8).padStart(4, '0')
    const name = path.basename(targetFsPath)
    stream.write(`C${mode} ${st.size} ${name}\n`)

    if (!(await waitAck())) {
      stream.exit(1)
      stream.end()
      return
    }

    await new Promise<void>((resolve, reject) => {
      const rs = fs.createReadStream(targetFsPath)
      rs.on('data', (chunk) => stream.write(chunk))
      rs.on('error', reject)
      rs.on('end', resolve)
    })

    stream.write('\0')
    await waitAck()
    stream.exit(0)
    stream.end()
  } catch {
    stream.write('\x01No such file\n')
    stream.exit(1)
    stream.end()
  }
}
