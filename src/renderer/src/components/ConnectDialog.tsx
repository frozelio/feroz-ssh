import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type {
  AuthMethod,
  AuthRequest,
  ConnectErrorCode,
  HostKeyChange,
  PromptEvent,
} from '@shared/ssh'
import type { ConnectionInput, Folder, SavedConnection } from '@shared/connections'
import {
  buildConnectionInput,
  emptyForm,
  formFromSaved,
  type ConnectionForm,
} from '../connection-form'
import { FolderSelect } from './FolderSelect'
import { Icon } from './Icon'

export interface ConnectValues {
  host: string
  port: number
  username: string
  auth: AuthRequest
}

export interface ConnectFailure {
  error: string
  code?: ConnectErrorCode
  hostKeyChange?: HostKeyChange
}

interface ConnectDialogProps {
  /** Conexao salva sendo editada: so salva, nao conecta. */
  editing?: SavedConnection
  folders: Folder[]
  /** Dados da conexao rapida para uma conexao nova. */
  prefill?: { username: string; host: string; port: string }
  /** Falso se a lista de conexoes nao pode ser alterada. */
  canSave: boolean
  encryptionAvailable: boolean
  /** Devolve a mensagem de erro, ou null se salvou. */
  onSave(input: ConnectionInput, thenConnect?: boolean): Promise<string | null>
  /** Conexao salva: o dialogo tenta conectar sozinho e so pede o que faltar ou falhar. */
  saved?: SavedConnection
  /** Devolve a falha (com mensagem em pt-BR) ou null se a conexao foi iniciada. */
  onSubmit(values: ConnectValues): Promise<ConnectFailure | null>
  onClose(): void
  /** Fecha o dialogo e desiste da conexao em andamento. */
  onCancelConnect(): void
}

const METHODS: { id: AuthMethod; label: string }[] = [
  { id: 'password', label: 'Senha' },
  { id: 'key', label: 'Chave' },
  { id: 'agent', label: 'Agente' },
]

const AGENT_HINT =
  'Usa as chaves carregadas no Pageant ou no ssh-agent do Windows. Nada é digitado aqui.'

export function ConnectDialog(props: ConnectDialogProps) {
  const { saved, editing, folders, canSave, encryptionAvailable, onSave, onSubmit, onClose } = props
  const [initial] = useState<ConnectionForm>(() =>
    editing
      ? formFromSaved(editing)
      : saved
        ? formFromSaved(saved)
        : { ...emptyForm(), ...props.prefill },
  )
  const [name, setName] = useState(initial.name)
  const [folderId, setFolderId] = useState(initial.folderId)
  const [notes, setNotes] = useState(initial.notes)
  const [forgetPassword, setForgetPassword] = useState(false)
  const [forgetPassphrase, setForgetPassphrase] = useState(false)
  const [host, setHost] = useState(initial.host)
  const [port, setPort] = useState(initial.port)
  const [username, setUsername] = useState(initial.username)
  const [method, setMethod] = useState<AuthMethod>(initial.method)
  const [password, setPassword] = useState('')
  const [keyPath, setKeyPath] = useState(initial.keyPath)
  const [passphrase, setPassphrase] = useState('')
  const [failure, setFailure] = useState<ConnectFailure | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [connecting, setConnecting] = useState(false)
  // Conectando da para desistir; gravando, nao.
  const locked = busy && !connecting
  const dismiss = connecting ? props.onCancelConnect : onClose
  const [prompt, setPrompt] = useState<PromptEvent | null>(null)
  const [answers, setAnswers] = useState<string[]>([])
  const hostRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const keyPathRef = useRef<HTMLInputElement>(null)
  const passphraseRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // Com servidor e usuario ja preenchidos, o foco vai direto para a senha.
    const target = !editing && host && username ? passwordRef.current : hostRef.current
    target?.focus()
  }, []) // so no primeiro desenho

  useEffect(() => {
    const onKey = (e: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !locked) dismiss()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [locked, dismiss])

  // Perguntas do main durante a conexao (confirmar a chave do servidor, codigo de verificacao).
  useEffect(() => {
    return window.feroz?.ssh.onPrompt((event) => {
      setPrompt(event)
      setAnswers(event.kind === 'interactive' ? event.prompts.map(() => '') : [])
    })
  }, [])

  function answerHostKey(trust: boolean) {
    if (prompt?.kind !== 'host-key') return
    window.feroz?.ssh.answerPrompt(prompt.requestId, trust)
    setPrompt(null)
  }

  function answerInteractive(cancel: boolean) {
    if (prompt?.kind !== 'interactive') return
    window.feroz?.ssh.answerPrompt(prompt.requestId, cancel ? null : answers)
    setPrompt(null)
  }

  async function chooseKeyFile() {
    const picked = await window.feroz?.ssh.pickKeyFile()
    if (picked) {
      setKeyPath(picked)
      passphraseRef.current?.focus()
    }
  }

  async function forgetOldKey() {
    const port1 = Number(port)
    const removed = await window.feroz?.ssh.forgetHostKey(host.trim(), port1)
    setFailure(null)
    setNotice(
      removed
        ? 'Chave antiga removida. Conecte de novo: você poderá conferir a nova impressão digital.'
        : 'Não havia chave guardada para este servidor.',
    )
  }

  function buildAuth(): AuthRequest {
    if (method === 'password') return { method, password }
    if (method === 'key') return passphrase ? { method, keyPath, passphrase } : { method, keyPath }
    return { method: 'agent' }
  }

  // Conexao salva: tenta direto. A trava impede uma segunda sessao se o efeito rodar de novo.
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!saved || autoStarted.current) return
    autoStarted.current = true
    void attempt()
  }, []) // so no primeiro desenho

  // "So conectar" envia o mesmo formulario (para validar os campos), sem salvar.
  const onlyConnect = useRef(false)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (editing) void save()
    else if (saved || !canSave || onlyConnect.current) void attempt()
    else void save(true)
  }

  async function save(thenConnect = false) {
    if (busy) return
    setFailure(null)
    setNotice(null)
    const built = buildConnectionInput(
      {
        name,
        host,
        port,
        username,
        method,
        password,
        keyPath,
        passphrase,
        forgetPassword,
        forgetPassphrase,
        folderId,
        notes,
      },
      editing,
    )
    if (!built.ok) {
      setFailure({ error: built.error })
      return
    }
    setBusy(true)
    const error = await onSave(built.value, thenConnect)
    setBusy(false)
    if (error) setFailure({ error })
  }

  async function attempt() {
    if (busy) return
    setFailure(null)
    setNotice(null)
    const portNumber = Number(port)
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      setFailure({ error: 'A porta deve ser um número de 1 a 65535.' })
      return
    }
    setBusy(true)
    setConnecting(true)
    const result = await onSubmit({ host, port: portNumber, username, auth: buildAuth() })
    setBusy(false)
    setConnecting(false)
    setPrompt(null)
    if (!result) return
    // Faltar a senha salva nao e um erro: e so o pedido dela.
    if (result.code === 'secret-missing') setNotice(result.error)
    else setFailure(result)
    if (method === 'password') {
      setPassword('')
      passwordRef.current?.focus()
    } else if (method === 'key') {
      if (result.code === 'passphrase-wrong') setPassphrase('')
      const target =
        result.code === 'passphrase-required' || result.code === 'passphrase-wrong'
          ? passphraseRef.current
          : keyPathRef.current
      target?.focus()
    }
  }

  function onAnswerKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      answerInteractive(false)
    }
  }

  const changed = failure?.code === 'host-key-changed' ? failure.hostKeyChange : undefined

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-title"
        onSubmit={submit}
      >
        <header className="modal-head">
          <h2 id="connect-title">
            {editing ? 'Editar conexão' : saved ? saved.name : 'Nova conexão'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={dismiss}
            aria-label="Fechar"
            disabled={locked}
          >
            <Icon name="close" />
          </button>
        </header>

        {prompt?.kind === 'host-key' && (
          <section className="prompt" aria-live="polite">
            <h3>Primeira conexão com este servidor</h3>
            <p>
              Você ainda não confiou em{' '}
              <strong>
                {prompt.host}:{prompt.port}
              </strong>
              . Se puder, confira a impressão digital abaixo com quem administra o servidor antes de
              continuar.
            </p>
            <dl className="fingerprint">
              <dt>Tipo da chave</dt>
              <dd>{prompt.keyType}</dd>
              <dt>Impressão digital</dt>
              <dd className="mono" data-testid="fingerprint">
                {prompt.fingerprint}
              </dd>
            </dl>
            <div className="modal-actions">
              <button type="button" className="btn ghost" onClick={() => answerHostKey(false)}>
                Cancelar
              </button>
              <button type="button" className="btn primary" onClick={() => answerHostKey(true)}>
                Confiar e conectar
              </button>
            </div>
          </section>
        )}

        {prompt?.kind === 'interactive' && (
          <section className="prompt" aria-live="polite">
            <h3>{prompt.name || 'Verificação do servidor'}</h3>
            {prompt.instructions && <p>{prompt.instructions}</p>}
            {prompt.prompts.map((p, i) => (
              <label className="field" key={i}>
                <span>{p.text.replace(/:\s*$/, '')}</span>
                <input
                  name={`verify-${i}`}
                  type={p.echo ? 'text' : 'password'}
                  value={answers[i] ?? ''}
                  onChange={(e) =>
                    setAnswers((prev) => prev.map((a, j) => (j === i ? e.target.value : a)))
                  }
                  onKeyDown={onAnswerKey}
                  autoComplete="off"
                  autoFocus={i === 0}
                />
              </label>
            ))}
            <div className="modal-actions">
              <button type="button" className="btn ghost" onClick={() => answerInteractive(true)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => answerInteractive(false)}
              >
                Enviar
              </button>
            </div>
          </section>
        )}

        {!prompt && (
          <>
            <div className="segmented" role="radiogroup" aria-label="Método de autenticação">
              {METHODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={method === m.id}
                  className={method === m.id ? 'on' : ''}
                  onClick={() => setMethod(m.id)}
                  disabled={busy}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {!saved && (
              <div className="field-row">
                <label className="field grow">
                  <span>Nome</span>
                  <input
                    name="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Em branco: usa o endereço"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <FolderSelect folders={folders} value={folderId} onChange={setFolderId} />
              </div>
            )}

            <div className="field-row">
              <label className="field grow">
                <span>Servidor</span>
                <input
                  ref={hostRef}
                  name="host"
                  readOnly={!!saved}
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="exemplo.com ou 192.168.0.10"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </label>
              <label className="field port">
                <span>Porta</span>
                <input
                  name="port"
                  readOnly={!!saved}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  required
                />
              </label>
            </div>

            <label className="field">
              <span>Usuário</span>
              <input
                name="username"
                readOnly={!!saved}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                required
              />
            </label>

            {method === 'password' && (
              <label className="field">
                <span>Senha</span>
                <input
                  ref={passwordRef}
                  name="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="off"
                  disabled={forgetPassword}
                  placeholder={
                    editing?.hasPassword
                      ? 'Senha salva (em branco: mantém)'
                      : saved?.hasPassword
                        ? 'Em branco: usa a senha salva'
                        : undefined
                  }
                />
              </label>
            )}

            {method === 'password' && editing?.hasPassword && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={forgetPassword}
                  onChange={(e) => setForgetPassword(e.target.checked)}
                />
                Apagar a senha salva
              </label>
            )}

            {method === 'key' && (
              <>
                <div className="field">
                  <span>Arquivo da chave privada</span>
                  <div className="field-inline">
                    <input
                      ref={keyPathRef}
                      name="keyPath"
                      aria-label="Arquivo da chave privada"
                      value={keyPath}
                      onChange={(e) => setKeyPath(e.target.value)}
                      placeholder="~/.ssh/id_ed25519"
                      autoComplete="off"
                      spellCheck={false}
                      required
                    />
                    <button type="button" className="btn ghost" onClick={chooseKeyFile}>
                      Procurar…
                    </button>
                  </div>
                </div>
                <label className="field">
                  <span>Senha da chave (se tiver)</span>
                  <input
                    ref={passphraseRef}
                    name="passphrase"
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="off"
                    disabled={forgetPassphrase}
                    placeholder={
                      editing?.hasPassphrase
                        ? 'Senha salva (em branco: mantém)'
                        : saved?.hasPassphrase
                          ? 'Em branco: usa a senha salva'
                          : undefined
                    }
                  />
                </label>
                {editing?.hasPassphrase && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={forgetPassphrase}
                      onChange={(e) => setForgetPassphrase(e.target.checked)}
                    />
                    Apagar a senha da chave salva
                  </label>
                )}
              </>
            )}

            {method === 'agent' && <p className="hint">{AGENT_HINT}</p>}

            {!saved && (
              <>
                <label className="field">
                  <span>Anotações</span>
                  <textarea
                    name="notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </label>
                {method !== 'agent' && (
                  <p className="hint">
                    {encryptionAvailable
                      ? 'Ao salvar, a senha digitada fica cifrada neste computador.'
                      : 'Este computador não permite cifrar senhas: ela não será salva.'}
                  </p>
                )}
              </>
            )}
          </>
        )}

        {notice && !prompt && (
          <p className="form-notice" role="status">
            {notice}
          </p>
        )}

        {failure && !prompt && !changed && (
          <p className="form-error" role="alert">
            {failure.error}
          </p>
        )}

        {changed && !prompt && (
          <section className="alert danger" role="alert">
            <h3>A chave deste servidor mudou</h3>
            <p>
              Isso pode ser uma reinstalação legítima do servidor, ou alguém se passando por ele. A
              conexão foi bloqueada. Só remova a chave antiga se você tiver certeza de que o
              servidor foi reinstalado.
            </p>
            <dl className="fingerprint">
              <dt>Guardada ({changed.keyType})</dt>
              <dd className="mono">{changed.stored}</dd>
              <dt>Recebida agora</dt>
              <dd className="mono">{changed.received}</dd>
            </dl>
            <div className="modal-actions">
              <button type="button" className="btn ghost" onClick={() => setFailure(null)}>
                Fechar
              </button>
              <button type="button" className="btn danger" onClick={forgetOldKey}>
                Remover chave antiga
              </button>
            </div>
          </section>
        )}

        {!prompt && !changed && (
          <footer className="modal-actions">
            <button type="button" className="btn ghost" onClick={dismiss} disabled={locked}>
              Cancelar
            </button>
            {!saved && !editing && (
              <>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void save()}
                  disabled={busy || !canSave}
                >
                  Salvar
                </button>
                {canSave && (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={(e) => {
                      onlyConnect.current = true
                      e.currentTarget.form?.requestSubmit()
                      onlyConnect.current = false
                    }}
                    disabled={busy}
                  >
                    Só conectar
                  </button>
                )}
              </>
            )}
            <button
              type="submit"
              className="btn primary"
              disabled={busy || (!!editing && !canSave)}
            >
              {editing
                ? 'Salvar'
                : busy
                  ? 'Conectando…'
                  : saved || !canSave
                    ? 'Conectar'
                    : 'Salvar e conectar'}
            </button>
          </footer>
        )}
      </form>
    </div>
  )
}
