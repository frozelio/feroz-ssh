import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type FerozApi } from '@shared/ipc'
import type { PromptEvent, SshDataEvent, SshStateEvent } from '@shared/ssh'

/** Assina um canal do main e devolve a funcao de cancelar. O evento bruto do Electron nunca chega ao renderer. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T) => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: FerozApi = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    openRepository: () => ipcRenderer.send(IPC.appOpenRepository),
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
}

contextBridge.exposeInMainWorld('feroz', api)
