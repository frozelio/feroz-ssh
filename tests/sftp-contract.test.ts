import { describe, expect, it } from 'vitest'
import { IPC } from '../src/shared/ipc'
import {
  SFTP_LIMITS,
  parseLocalPath,
  parseRemotePath,
  parseSftpCancelTransferRequest,
  parseSftpChmodRequest,
  parseSftpDeleteRequest,
  parseSftpListRequest,
  parseSftpMkdirRequest,
  parseSftpPickSaveRequest,
  parseSftpRenameRequest,
  parseSftpStatRequest,
  parseSftpTransferRequest,
  parseTransferProtocol,
} from '../src/shared/sftp'

describe('IPC SFTP channels', () => {
  it('expoe canais unicos e prefixados com sftp:', () => {
    const allChannels = Object.values(IPC)
    expect(new Set(allChannels).size).toBe(allChannels.length)

    const sftpChannels = Object.entries(IPC)
      .filter(([key]) => key.startsWith('sftp'))
      .map(([, value]) => value)
    expect(sftpChannels.length).toBeGreaterThanOrEqual(12)
    for (const channel of sftpChannels) {
      expect(channel.startsWith('sftp:')).toBe(true)
    }
  })
})

describe('parseRemotePath / parseLocalPath / parseTransferProtocol', () => {
  it('normaliza espacos e valida caminhos remotos e locais', () => {
    expect(parseRemotePath('  /var/log/syslog  ')).toEqual({ ok: true, value: '/var/log/syslog' })
    expect(parseLocalPath('  C:\\temp\\a.txt  ')).toEqual({ ok: true, value: 'C:\\temp\\a.txt' })
    expect(parseTransferProtocol(undefined)).toEqual({ ok: true, value: undefined })
    expect(parseTransferProtocol('sftp')).toEqual({ ok: true, value: 'sftp' })
    expect(parseTransferProtocol('scp')).toEqual({ ok: true, value: 'scp' })
  })

  it.each([
    ['vazio', '   '],
    ['nulo', null],
    ['byte nulo', '/tmp/a\0b'],
    ['quebra de linha', '/tmp/a\nb'],
    ['retorno de carro', '/tmp/a\rb'],
    ['enorme', 'a'.repeat(SFTP_LIMITS.pathMax + 1)],
  ])('recusa caminho remoto: %s', (_nome, entrada) => {
    expect(parseRemotePath(entrada).ok).toBe(false)
  })

  it.each([
    ['vazio', ''],
    ['byte nulo', 'C:\\temp\\a\0b'],
    ['enorme', 'a'.repeat(SFTP_LIMITS.pathMax + 1)],
  ])('recusa caminho local: %s', (_nome, entrada) => {
    expect(parseLocalPath(entrada).ok).toBe(false)
  })

  it('recusa protocolo desconhecido e traduz erro em ingles', () => {
    expect(parseTransferProtocol('ftp', 'pt-BR')).toEqual({
      ok: false,
      error: 'Protocolo de transferência inválido.',
    })
    expect(parseTransferProtocol('ftp', 'en')).toEqual({
      ok: false,
      error: 'Invalid transfer protocol.',
    })
  })
})

describe('parsers de operacoes SFTP/SCP', () => {
  it('valida list, stat, mkdir, rename, delete e chmod', () => {
    expect(parseSftpListRequest({ sessionId: 's1' })).toEqual({
      ok: true,
      value: { sessionId: 's1' },
    })
    expect(parseSftpListRequest({ sessionId: 's1', path: ' /home/ana ' })).toEqual({
      ok: true,
      value: { sessionId: 's1', path: '/home/ana' },
    })
    expect(parseSftpListRequest({ sessionId: '../bad' }).ok).toBe(false)
    expect(parseSftpListRequest(null).ok).toBe(false)

    expect(parseSftpStatRequest({ sessionId: 's1', path: '/etc/hosts' })).toEqual({
      ok: true,
      value: { sessionId: 's1', path: '/etc/hosts' },
    })
    expect(parseSftpMkdirRequest({ sessionId: 's1', path: '/tmp/nova' })).toEqual({
      ok: true,
      value: { sessionId: 's1', path: '/tmp/nova' },
    })
    expect(parseSftpRenameRequest({ sessionId: 's1', oldPath: '/a', newPath: '/b' })).toEqual({
      ok: true,
      value: { sessionId: 's1', oldPath: '/a', newPath: '/b' },
    })
    expect(parseSftpRenameRequest({ sessionId: 's1', oldPath: '/a', newPath: '' }).ok).toBe(false)

    expect(parseSftpDeleteRequest({ sessionId: 's1', path: '/tmp/d', isDir: true })).toEqual({
      ok: true,
      value: { sessionId: 's1', path: '/tmp/d', isDir: true },
    })
    expect(parseSftpDeleteRequest({ sessionId: 's1', path: '/tmp/d', isDir: 'sim' }).ok).toBe(false)

    expect(parseSftpChmodRequest({ sessionId: 's1', path: '/tmp/f', mode: 0o755 })).toEqual({
      ok: true,
      value: { sessionId: 's1', path: '/tmp/f', mode: 0o755 },
    })
    expect(parseSftpChmodRequest({ sessionId: 's1', path: '/tmp/f', mode: -1 }).ok).toBe(false)
    expect(parseSftpChmodRequest({ sessionId: 's1', path: '/tmp/f', mode: 0o10000 }).ok).toBe(false)
    expect(parseSftpChmodRequest({ sessionId: 's1', path: '/tmp/f', mode: 755.5 }).ok).toBe(false)
  })

  it('valida upload, download, cancelamento e seletor de destino', () => {
    expect(
      parseSftpTransferRequest(
        { sessionId: 's1', localPath: 'C:\\a.txt', remotePath: '/tmp/a.txt' },
        'upload',
      ),
    ).toEqual({
      ok: true,
      value: {
        sessionId: 's1',
        direction: 'upload',
        localPath: 'C:\\a.txt',
        remotePath: '/tmp/a.txt',
      },
    })

    expect(
      parseSftpTransferRequest(
        { sessionId: 's1', localPath: 'C:\\a.txt', remotePath: '/tmp/a.txt', protocol: 'scp' },
        'download',
      ),
    ).toEqual({
      ok: true,
      value: {
        sessionId: 's1',
        direction: 'download',
        localPath: 'C:\\a.txt',
        remotePath: '/tmp/a.txt',
        protocol: 'scp',
      },
    })

    expect(
      parseSftpTransferRequest(
        { sessionId: 's1', localPath: '', remotePath: '/tmp/a.txt' },
        'upload',
        'en',
      ),
    ).toEqual({
      ok: false,
      error: 'Enter the local path.',
    })

    expect(parseSftpCancelTransferRequest({ transferId: 'tr-1' })).toEqual({
      ok: true,
      value: { transferId: 'tr-1' },
    })
    expect(parseSftpCancelTransferRequest({ transferId: '' }, 'en')).toEqual({
      ok: false,
      error: 'Invalid transfer.',
    })

    expect(parseSftpPickSaveRequest(undefined)).toEqual({ ok: true, value: {} })
    expect(parseSftpPickSaveRequest({ defaultName: '  log.txt  ' })).toEqual({
      ok: true,
      value: { defaultName: 'log.txt' },
    })
    expect(parseSftpPickSaveRequest({ defaultName: 'bad\nname' })).toEqual({ ok: true, value: {} })
  })
})
