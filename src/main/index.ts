import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  net,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  parseConnectionInput,
  parseDeleteFolder,
  parseFolderInput,
  parseSavedConnect,
  type BackupOpenResult,
  type BackupSaveResult,
  type ConnectionsResult,
} from '@shared/connections'
import { t } from '@shared/i18n'
import { IPC, REPOSITORY_URL, type AppInfo } from '@shared/ipc'
import {
  parseSftpCancelTransferRequest,
  parseSftpChmodRequest,
  parseSftpDeleteRequest,
  parseSftpExistsRequest,
  parseSftpListRequest,
  parseSftpMkdirRequest,
  parseSftpPickSaveRequest,
  parseSftpRenameRequest,
  parseSftpStatRequest,
  parseSftpTransferRequest,
  type SftpListResult,
  type SftpExistsResult,
  SftpOpResult,
  type SftpStatResult,
  type SftpTransferStartResult,
} from '@shared/sftp'
import {
  LIMITS,
  parseConnectRequest,
  parseHostTarget,
  parseId,
  parsePromptAnswer,
  parseResize,
  parseWrite,
  type ConnectResult,
} from '@shared/ssh'
import type { UpdateInfo } from '@shared/update'
import { BackupFlow } from './connections/backup-flow'
import { electronCipher, warmUpCipher } from './connections/electron-cipher'
import { ConnectionService } from './connections/service'
import { ConnectionStore } from './connections/store'
import { SecretVault } from './connections/vault'
import { createHostKeyPolicy } from './ssh/host-key-policy'
import { KnownHosts } from './ssh/known-hosts'
import { Prompter } from './ssh/prompter'
import { SessionManager, createSshFactory } from './ssh/session-manager'
import { getLocale, setLocale } from './locale'
import { guardClose, quitMessage } from './quit-guard'
import { sendToWindow } from './send-to-window'
import { checkForUpdate } from './update-check'
import { createWindowOptions, isAllowedNavigation } from './window-options'

// No app instalado a variavel de ambiente e ignorada: ela trocaria a pagina que recebe a ponte IPC.
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const indexPath = join(__dirname, '../renderer/index.html')

let mainWindow: BrowserWindow | null = null

function sendToRenderer(channel: string, payload: unknown): void {
  sendToWindow(mainWindow, channel, payload)
}

// Criados quando o app esta pronto (precisam do caminho de dados do usuario).
let sessions: SessionManager
let knownHosts: KnownHosts
let prompter: Prompter
let connections: ConnectionService
let backup: BackupFlow
let newRelease: UpdateInfo | null = null

function createServices(): void {
  warmUpCipher()
  knownHosts = new KnownHosts(join(app.getPath('userData'), 'known_hosts.json'))
  prompter = new Prompter((event) => sendToRenderer(IPC.sshPrompt, event))
  connections = new ConnectionService(
    new ConnectionStore(join(app.getPath('userData'), 'connections.json')),
    new SecretVault(join(app.getPath('userData'), 'secrets.json'), electronCipher),
  )
  const backupFilters = () => [
    { name: t(getLocale(), 'main.dialog.backupFilter'), extensions: ['feroz-backup'] },
  ]
  backup = new BackupFlow(connections, {
    save: async () => {
      if (!mainWindow) return null
      const locale = getLocale()
      const result = await dialog.showSaveDialog(mainWindow, {
        title: t(locale, 'main.dialog.saveBackup'),
        defaultPath: join(app.getPath('documents'), t(locale, 'main.dialog.defaultBackupName')),
        filters: backupFilters(),
      })
      return result.canceled ? null : result.filePath || null
    },
    open: async () => {
      if (!mainWindow) return null
      const locale = getLocale()
      const result = await dialog.showOpenDialog(mainWindow, {
        title: t(locale, 'main.dialog.openBackup'),
        filters: backupFilters(),
        properties: ['openFile'],
      })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
  })
  sessions = new SessionManager(
    {
      data: (event) => sendToRenderer(IPC.sshData, event),
      state: (event) => sendToRenderer(IPC.sshState, event),
      sftpTransfer: (event) => sendToRenderer(IPC.sftpTransferEvent, event),
    },
    createSshFactory({
      verifyHostKey: createHostKeyPolicy(knownHosts, prompter),
      promptInteractive: (question) => prompter.askInteractive(question),
    }),
  )
}

function stopEverything(): void {
  prompter?.cancelAll()
  sessions?.closeAll()
}

/** So aceita mensagens vindas da pagina do proprio app. */
function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? ''
  return isAllowedNavigation(url, indexPath, devServerUrl)
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow(createWindowOptions(join(__dirname, '../preload/index.js')))
  mainWindow = win

  win.once('ready-to-show', () => win.show())
  guardClose(
    win,
    () => sessions.activeCount,
    (count) => {
      const locale = getLocale()
      return (
        dialog.showMessageBoxSync(win, {
          type: 'warning',
          title: t(locale, 'main.quit.title'),
          message: quitMessage(count, locale),
          detail: t(locale, 'main.quit.detail'),
          buttons: [t(locale, 'main.quit.cancel'), t(locale, 'main.quit.close')],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        }) === 1
      )
    },
  )
  win.on('closed', () => {
    stopEverything()
    if (mainWindow === win) mainWindow = null
  })

  // Nenhuma janela nova e nenhuma navegacao para fora do app.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url, indexPath, devServerUrl)) event.preventDefault()
  })

  if (devServerUrl) {
    void win.loadURL(devServerUrl)
  } else {
    void win.loadFile(indexPath)
  }
  return win
}

function registerIpc(): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
  }))

  ipcMain.on(IPC.appOpenRepository, (event) => {
    if (isTrustedSender(event)) void shell.openExternal(REPOSITORY_URL)
  })

  ipcMain.handle(IPC.appCheckUpdate, async (event): Promise<UpdateInfo | null> => {
    if (!isTrustedSender(event)) return null
    newRelease = await checkForUpdate(app.getVersion(), (url, init) => net.fetch(url, init))
    return newRelease
  })

  // O endereco e montado aqui, com a versao ja validada: o renderer nao escolhe o que abrir.
  ipcMain.on(IPC.appOpenRelease, (event) => {
    if (isTrustedSender(event) && newRelease) {
      void shell.openExternal(`${REPOSITORY_URL}/releases/tag/v${newRelease.version}`)
    }
  })

  ipcMain.on(IPC.appSetLanguage, (event, language: unknown) => {
    if (isTrustedSender(event)) setLocale(language)
  })

  ipcMain.handle(IPC.clipboardRead, (event): Promise<string> | string =>
    isTrustedSender(event) ? clipboard.readText() : '',
  )

  ipcMain.on(IPC.clipboardWrite, (event, text: unknown) => {
    if (isTrustedSender(event) && typeof text === 'string' && text.length <= LIMITS.writeMax) {
      void clipboard.writeText(text)
    }
  })

  ipcMain.handle(IPC.sshConnect, async (event, raw: unknown): Promise<ConnectResult> => {
    if (!isTrustedSender(event)) return { ok: false, error: t(getLocale(), 'main.untrustedSender') }
    const parsed = parseConnectRequest(raw)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    return sessions.connect(parsed.value)
  })

  ipcMain.on(IPC.sshCancelConnect, (event) => {
    if (!isTrustedSender(event)) return
    sessions.cancelPending()
    prompter.cancelAll()
  })

  ipcMain.on(IPC.sshAttach, (event, raw: unknown) => {
    const p = parseId(raw)
    if (isTrustedSender(event) && p.ok) sessions.attach(p.value.id)
  })

  ipcMain.on(IPC.sshWrite, (event, raw: unknown) => {
    const p = parseWrite(raw)
    if (isTrustedSender(event) && p.ok) sessions.write(p.value.id, p.value.data)
  })

  ipcMain.on(IPC.sshResize, (event, raw: unknown) => {
    const p = parseResize(raw)
    if (isTrustedSender(event) && p.ok) sessions.resize(p.value.id, p.value.cols, p.value.rows)
  })

  ipcMain.on(IPC.sshClose, (event, raw: unknown) => {
    const p = parseId(raw)
    if (isTrustedSender(event) && p.ok) sessions.close(p.value.id)
  })

  ipcMain.on(IPC.sshPromptAnswer, (event, raw: unknown) => {
    const p = parsePromptAnswer(raw)
    if (isTrustedSender(event) && p.ok) prompter.answer(p.value.requestId, p.value.value)
  })

  ipcMain.handle(IPC.sshPickKey, async (event): Promise<string | null> => {
    if (!isTrustedSender(event) || !mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: t(getLocale(), 'main.dialog.pickKey'),
      defaultPath: join(homedir(), '.ssh'),
      properties: ['openFile', 'showHiddenFiles'],
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(IPC.sshConnectSaved, async (event, raw: unknown): Promise<ConnectResult> => {
    if (!isTrustedSender(event)) return { ok: false, error: t(getLocale(), 'main.untrustedSender') }
    const parsed = parseSavedConnect(raw)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const built = connections.buildConnectRequest(
      parsed.value.id,
      parsed.value.cols,
      parsed.value.rows,
    )
    if (!built.ok)
      return { ok: false, error: built.error, ...(built.code ? { code: built.code } : {}) }
    return sessions.connect(built.request)
  })

  const untrusted = (): ConnectionsResult => ({
    ok: false,
    error: t(getLocale(), 'main.untrustedSender'),
  })

  ipcMain.handle(IPC.connectionsList, (event): ConnectionsResult => {
    return isTrustedSender(event) ? connections.list() : untrusted()
  })

  ipcMain.handle(IPC.connectionsSave, (event, raw: unknown): ConnectionsResult => {
    if (!isTrustedSender(event)) return untrusted()
    const parsed = parseConnectionInput(raw)
    return parsed.ok ? connections.saveConnection(parsed.value) : { ok: false, error: parsed.error }
  })

  ipcMain.handle(IPC.connectionsDelete, (event, raw: unknown): ConnectionsResult => {
    if (!isTrustedSender(event)) return untrusted()
    const parsed = parseId(raw)
    return parsed.ok
      ? connections.deleteConnection(parsed.value.id)
      : { ok: false, error: parsed.error }
  })

  ipcMain.handle(IPC.folderSave, (event, raw: unknown): ConnectionsResult => {
    if (!isTrustedSender(event)) return untrusted()
    const parsed = parseFolderInput(raw)
    return parsed.ok ? connections.saveFolder(parsed.value) : { ok: false, error: parsed.error }
  })

  ipcMain.handle(IPC.folderDelete, (event, raw: unknown): ConnectionsResult => {
    if (!isTrustedSender(event)) return untrusted()
    const parsed = parseDeleteFolder(raw)
    return parsed.ok ? connections.deleteFolder(parsed.value) : { ok: false, error: parsed.error }
  })

  const refused = () => ({ ok: false, error: t(getLocale(), 'main.untrustedSender') }) as const
  const isPassword = (raw: unknown): raw is string =>
    typeof raw === 'string' && raw.length <= LIMITS.passwordMax

  ipcMain.handle(IPC.backupExport, async (event, raw: unknown): Promise<BackupSaveResult> => {
    if (!isTrustedSender(event)) return refused()
    if (raw !== undefined && !isPassword(raw)) {
      return { ok: false, error: t(getLocale(), 'main.invalidPassword') }
    }
    return backup.export(raw)
  })

  ipcMain.handle(IPC.backupOpen, async (event): Promise<BackupOpenResult> => {
    return isTrustedSender(event) ? backup.open() : refused()
  })

  ipcMain.handle(IPC.backupUnlock, (event, raw: unknown): BackupOpenResult => {
    if (!isTrustedSender(event)) return refused()
    return isPassword(raw)
      ? backup.unlock(raw)
      : { ok: false, error: t(getLocale(), 'main.invalidPassword') }
  })

  ipcMain.handle(IPC.backupApply, (event): ConnectionsResult => {
    return isTrustedSender(event) ? backup.apply() : untrusted()
  })

  ipcMain.on(IPC.backupDiscard, (event) => {
    if (isTrustedSender(event)) backup.discard()
  })

  ipcMain.handle(IPC.sshForgetHostKey, (event, raw: unknown): boolean => {
    if (!isTrustedSender(event)) return false
    const p = parseHostTarget(raw)
    return p.ok ? knownHosts.forget(p.value.host, p.value.port) : false
  })

  ipcMain.handle(IPC.sftpList, async (event, raw: unknown): Promise<SftpListResult> => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpListRequest(raw, getLocale())
    return p.ok ? sessions.sftpList(p.value.sessionId, p.value.path) : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpStat, async (event, raw: unknown): Promise<SftpStatResult> => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpStatRequest(raw, getLocale())
    return p.ok ? sessions.sftpStat(p.value.sessionId, p.value.path) : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpExists, async (event, raw: unknown): Promise<SftpExistsResult> => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpExistsRequest(raw, getLocale())
    return p.ok
      ? sessions.sftpExists(p.value.sessionId, p.value.path, p.value.protocol)
      : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpMkdir, async (event, raw: unknown): Promise<SftpOpResult> => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpMkdirRequest(raw, getLocale())
    return p.ok
      ? sessions.sftpMkdir(p.value.sessionId, p.value.path)
      : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpRename, async (event, raw: unknown): Promise<SftpOpResult> => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpRenameRequest(raw, getLocale())
    return p.ok
      ? sessions.sftpRename(p.value.sessionId, p.value.oldPath, p.value.newPath)
      : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpDelete, async (event, raw: unknown): Promise<SftpOpResult> => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpDeleteRequest(raw, getLocale())
    return p.ok
      ? sessions.sftpDelete(p.value.sessionId, p.value.path, p.value.isDir)
      : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpChmod, async (event, raw: unknown): Promise<SftpOpResult> => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpChmodRequest(raw, getLocale())
    return p.ok
      ? sessions.sftpChmod(p.value.sessionId, p.value.path, p.value.mode)
      : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpUpload, (event, raw: unknown): SftpTransferStartResult => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpTransferRequest(raw, 'upload', getLocale())
    return p.ok
      ? sessions.sftpUpload(
          p.value.sessionId,
          p.value.localPath,
          p.value.remotePath,
          p.value.protocol,
        )
      : { ok: false, error: p.error }
  })

  ipcMain.handle(IPC.sftpDownload, (event, raw: unknown): SftpTransferStartResult => {
    if (!isTrustedSender(event)) return refused()
    const p = parseSftpTransferRequest(raw, 'download', getLocale())
    return p.ok
      ? sessions.sftpDownload(
          p.value.sessionId,
          p.value.localPath,
          p.value.remotePath,
          p.value.protocol,
        )
      : { ok: false, error: p.error }
  })

  ipcMain.on(IPC.sftpCancelTransfer, (event, raw: unknown) => {
    if (!isTrustedSender(event)) return
    const p = parseSftpCancelTransferRequest(raw, getLocale())
    if (p.ok) sessions.sftpCancelTransfer(p.value.transferId)
  })

  ipcMain.handle(IPC.sftpPickUploadFiles, async (event): Promise<string[] | null> => {
    if (!isTrustedSender(event) || !mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: t(getLocale(), 'main.dialog.pickUploadFiles'),
      properties: ['openFile', 'multiSelections'],
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths
  })

  ipcMain.handle(IPC.sftpPickDownloadPath, async (event, raw: unknown): Promise<string | null> => {
    if (!isTrustedSender(event) || !mainWindow) return null
    const p = parseSftpPickSaveRequest(raw)
    const defaultName = p.ok ? p.value.defaultName : undefined
    const result = await dialog.showSaveDialog(mainWindow, {
      title: t(getLocale(), 'main.dialog.pickDownloadPath'),
      ...(defaultName ? { defaultPath: defaultName } : {}),
      // No Linux, sem isto o dialogo pode nao perguntar antes de substituir
      properties: ['showOverwriteConfirmation'],
    })
    return result.canceled || !result.filePath ? null : result.filePath
  })
}

// Uma unica instancia do app.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  void app.whenReady().then(() => {
    // Nega qualquer pedido de permissao do renderer (camera, notificacoes, etc.).
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
      callback(false),
    )
    session.defaultSession.setPermissionCheckHandler(() => false)
    // O menu padrao do Electron tem Ctrl+R (recarregar) e Ctrl+W (fechar a janela), que
    // derrubariam as sessoes. Fica so o de edicao, pelos atalhos de copiar e colar.
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }]))
    createServices()
    registerIpc()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('will-quit', () => stopEverything())

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
