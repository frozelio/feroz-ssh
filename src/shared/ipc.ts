import type {
  BackupOpenResult,
  BackupSaveResult,
  ConnectionInput,
  ConnectionsResult,
  DeleteFolderRequest,
  FolderInput,
} from './connections'
import type { Locale } from './i18n'
import type {
  SftpChmodRequest,
  SftpDeleteRequest,
  SftpExistsRequest,
  SftpExistsResult,
  SftpListRequest,
  SftpListResult,
  SftpMkdirRequest,
  SftpOpResult,
  SftpPickSaveRequest,
  SftpRenameRequest,
  SftpStatRequest,
  SftpStatResult,
  SftpTransferEvent,
  SftpTransferRequest,
  SftpTransferStartResult,
} from './sftp'
import type { UpdateInfo } from './update'
import type { ConnectRequest, ConnectResult, PromptEvent, SshDataEvent, SshStateEvent } from './ssh'

/** Contrato IPC entre main e renderer. Lista fechada de canais: nada alem disto atravessa a ponte. */
export const REPOSITORY_URL = 'https://github.com/frozelio/feroz-ssh'

export const IPC = {
  appInfo: 'app:info',
  appOpenRepository: 'app:open-repository',
  appSetLanguage: 'app:set-language',
  appCheckUpdate: 'app:check-update',
  appOpenRelease: 'app:open-release',
  clipboardRead: 'clipboard:read',
  clipboardWrite: 'clipboard:write',
  sshConnect: 'ssh:connect',
  sshCancelConnect: 'ssh:cancel-connect',
  sshAttach: 'ssh:attach',
  sshWrite: 'ssh:write',
  sshResize: 'ssh:resize',
  sshClose: 'ssh:close',
  sshData: 'ssh:data',
  sshState: 'ssh:state',
  sshPrompt: 'ssh:prompt',
  sshPromptAnswer: 'ssh:prompt-answer',
  sshPickKey: 'ssh:pick-key',
  sshForgetHostKey: 'ssh:forget-host-key',
  sshConnectSaved: 'ssh:connect-saved',
  connectionsList: 'connections:list',
  connectionsSave: 'connections:save',
  connectionsDelete: 'connections:delete',
  folderSave: 'connections:folder-save',
  folderDelete: 'connections:folder-delete',
  backupExport: 'backup:export',
  backupOpen: 'backup:open',
  backupUnlock: 'backup:unlock',
  backupApply: 'backup:apply',
  backupDiscard: 'backup:discard',
  sftpList: 'sftp:list',
  sftpStat: 'sftp:stat',
  sftpExists: 'sftp:exists',
  sftpMkdir: 'sftp:mkdir',
  sftpRename: 'sftp:rename',
  sftpDelete: 'sftp:delete',
  sftpChmod: 'sftp:chmod',
  sftpUpload: 'sftp:upload',
  sftpDownload: 'sftp:download',
  sftpCancelTransfer: 'sftp:cancel-transfer',
  sftpTransferEvent: 'sftp:transfer-event',
  sftpPickUploadFiles: 'sftp:pick-upload-files',
  sftpPickDownloadPath: 'sftp:pick-download-path',
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

export interface AppInfo {
  name: string
  version: string
  platform: string
  electron: string
}

export type Unsubscribe = () => void

export interface FerozApi {
  app: {
    /** `process.platform`, para os textos que mudam fora do Windows. */
    platform: string
    info(): Promise<AppInfo>
    /** Abre o repositorio do projeto no navegador (endereco fixo, definido no main). */
    openRepository(): void
    /** Pergunta ao GitHub se ha versao mais nova; null se nao houver ou se a consulta falhar. */
    checkUpdate(): Promise<UpdateInfo | null>
    /** Abre no navegador a pagina da versao nova encontrada. */
    openRelease(): void
    /** Sincroniza o idioma escolhido no renderer com o processo principal. */
    setLanguage(language: Locale): void
  }
  /** Area de transferencia (so texto), para copiar e colar no terminal. */
  clipboard: {
    read(): Promise<string>
    write(text: string): void
  }
  ssh: {
    connect(request: ConnectRequest): Promise<ConnectResult>
    /** Desiste da conexao que ainda esta sendo estabelecida. */
    cancelConnect(): void
    /** Avisa que o terminal ja esta ouvindo; o main entrega o que ficou retido. */
    attach(id: string): void
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    close(id: string): void
    onData(listener: (event: SshDataEvent) => void): Unsubscribe
    onState(listener: (event: SshStateEvent) => void): Unsubscribe
    /** Perguntas do main durante a conexao (confirmar chave do servidor, codigo de verificacao). */
    onPrompt(listener: (event: PromptEvent) => void): Unsubscribe
    /**
     * Responde a uma pergunta: `true`/`false` para a chave do servidor; a lista de respostas
     * (ou `null` para cancelar) para a verificacao interativa.
     */
    answerPrompt(requestId: string, value: boolean | string[] | null): void
    /** Abre o seletor de arquivos do sistema e devolve o caminho, ou null se cancelou. */
    pickKeyFile(): Promise<string | null>
    /** Remove a chave guardada de um servidor (depois de ela ter mudado). Devolve se havia algo. */
    forgetHostKey(host: string, port: number): Promise<boolean>
    /** Conecta usando uma conexao salva; as senhas guardadas sao usadas so no main. */
    connectSaved(id: string, cols: number, rows: number): Promise<ConnectResult>
  }
  connections: {
    list(): Promise<ConnectionsResult>
    /** Cria (sem `id`) ou altera (com `id`) uma conexao. Segredos so entram em `secrets`. */
    save(input: ConnectionInput): Promise<ConnectionsResult>
    remove(id: string): Promise<ConnectionsResult>
    saveFolder(input: FolderInput): Promise<ConnectionsResult>
    removeFolder(request: DeleteFolderRequest): Promise<ConnectionsResult>
  }
  /** Backup em arquivo. O main escolhe o arquivo; o renderer nunca ve os segredos dele. */
  backup: {
    export(password?: string): Promise<BackupSaveResult>
    open(): Promise<BackupOpenResult>
    unlock(password: string): Promise<BackupOpenResult>
    /** Grava o que a previa mostrou. */
    apply(): Promise<ConnectionsResult>
    discard(): void
  }
  sftp: SftpApi
}

export interface SftpApi {
  list(request: SftpListRequest): Promise<SftpListResult>
  stat(request: SftpStatRequest): Promise<SftpStatResult>
  exists(request: SftpExistsRequest): Promise<SftpExistsResult>
  mkdir(request: SftpMkdirRequest): Promise<SftpOpResult>
  rename(request: SftpRenameRequest): Promise<SftpOpResult>
  remove(request: SftpDeleteRequest): Promise<SftpOpResult>
  chmod(request: SftpChmodRequest): Promise<SftpOpResult>
  upload(request: Omit<SftpTransferRequest, 'direction'>): Promise<SftpTransferStartResult>
  download(request: Omit<SftpTransferRequest, 'direction'>): Promise<SftpTransferStartResult>
  cancelTransfer(transferId: string): void
  onTransferEvent(listener: (event: SftpTransferEvent) => void): Unsubscribe
  pickUploadFiles(): Promise<string[] | null>
  pickDownloadPath(request?: SftpPickSaveRequest): Promise<string | null>
  getDroppedFilePath?(file: File): string
}
