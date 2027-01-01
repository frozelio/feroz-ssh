import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC, type FerozApi } from '@shared/ipc'
import type { SftpTransferEvent } from '@shared/sftp'
import type { PromptEvent, SshDataEvent, SshStateEvent } from '@shared/ssh'

/** Assina um canal do main e devolve a funcao de cancelar. O evento bruto do Electron nunca chega ao renderer. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T) => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: FerozApi = {
  app: {
    platform: process.platform,
    info: () => ipcRenderer.invoke(IPC.appInfo),
    openRepository: () => ipcRenderer.send(IPC.appOpenRepository),
    checkUpdate: () => ipcRenderer.invoke(IPC.appCheckUpdate),
    openRelease: () => ipcRenderer.send(IPC.appOpenRelease),
    setLanguage: (language) => ipcRenderer.send(IPC.appSetLanguage, language),
  },
  clipboard: {
    read: () => ipcRenderer.invoke(IPC.clipboardRead),
    write: (text) => ipcRenderer.send(IPC.clipboardWrite, text),
  },
  ssh: {
    connect: (request) => ipcRenderer.invoke(IPC.sshConnect, request),
    cancelConnect: () => ipcRenderer.send(IPC.sshCancelConnect),
    attach: (id) => ipcRenderer.send(IPC.sshAttach, { id }),
    write: (id, data) => ipcRenderer.send(IPC.sshWrite, { id, data }),
    resize: (id, cols, rows) => ipcRenderer.send(IPC.sshResize, { id, cols, rows }),
    close: (id) => ipcRenderer.send(IPC.sshClose, { id }),
    onData: (listener) => subscribe<SshDataEvent>(IPC.sshData, listener),
    onState: (listener) => subscribe<SshStateEvent>(IPC.sshState, listener),
    onPrompt: (listener) => subscribe<PromptEvent>(IPC.sshPrompt, listener),
    answerPrompt: (requestId, value) => ipcRenderer.send(IPC.sshPromptAnswer, { requestId, value }),
    pickKeyFile: () => ipcRenderer.invoke(IPC.sshPickKey),
    forgetHostKey: (host, port) => ipcRenderer.invoke(IPC.sshForgetHostKey, { host, port }),
    connectSaved: (id, cols, rows) => ipcRenderer.invoke(IPC.sshConnectSaved, { id, cols, rows }),
  },
  connections: {
    list: () => ipcRenderer.invoke(IPC.connectionsList),
    save: (input) => ipcRenderer.invoke(IPC.connectionsSave, input),
    remove: (id) => ipcRenderer.invoke(IPC.connectionsDelete, { id }),
    saveFolder: (input) => ipcRenderer.invoke(IPC.folderSave, input),
    removeFolder: (request) => ipcRenderer.invoke(IPC.folderDelete, request),
  },
  backup: {
    export: (password) => ipcRenderer.invoke(IPC.backupExport, password),
    open: () => ipcRenderer.invoke(IPC.backupOpen),
    unlock: (password) => ipcRenderer.invoke(IPC.backupUnlock, password),
    apply: () => ipcRenderer.invoke(IPC.backupApply),
    discard: () => ipcRenderer.send(IPC.backupDiscard),
  },
  sftp: {
    list: (request) => ipcRenderer.invoke(IPC.sftpList, request),
    stat: (request) => ipcRenderer.invoke(IPC.sftpStat, request),
    exists: (request) => ipcRenderer.invoke(IPC.sftpExists, request),
    mkdir: (request) => ipcRenderer.invoke(IPC.sftpMkdir, request),
    rename: (request) => ipcRenderer.invoke(IPC.sftpRename, request),
    remove: (request) => ipcRenderer.invoke(IPC.sftpDelete, request),
    chmod: (request) => ipcRenderer.invoke(IPC.sftpChmod, request),
    upload: (request) => ipcRenderer.invoke(IPC.sftpUpload, request),
    download: (request) => ipcRenderer.invoke(IPC.sftpDownload, request),
    cancelTransfer: (transferId) => ipcRenderer.send(IPC.sftpCancelTransfer, { transferId }),
    onTransferEvent: (listener) => subscribe<SftpTransferEvent>(IPC.sftpTransferEvent, listener),
    pickUploadFiles: () => ipcRenderer.invoke(IPC.sftpPickUploadFiles),
    pickDownloadPath: (request) => ipcRenderer.invoke(IPC.sftpPickDownloadPath, request),
    getDroppedFilePath: (file) => webUtils.getPathForFile(file),
  },
}

contextBridge.exposeInMainWorld('feroz', api)
