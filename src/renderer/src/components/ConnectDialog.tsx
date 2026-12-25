import { isPickerOpen } from '../picker'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { platformKey, t, type TranslationKey } from '@shared/i18n'
import type {
  AuthMethod,
  AuthRequest,
  ConnectErrorCode,
  HostKeyChange,
  PromptEvent,
} from '@shared/ssh'
import {
  sameTarget,
  type ConnectionInput,
  type Folder,
  type SavedConnection,
} from '@shared/connections'
import {
  buildConnectionInput,
  duplicateForm,
  emptyForm,
  formFromSaved,
  type ConnectionForm,
} from '../connection-form'
import { useLocale } from '../locale'
import { FolderSelect } from './FolderSelect'
import { Icon } from './Icon'

export interface ConnectValues {
  host: string
  port: number
  username: string
  auth: AuthRequest
  /** Gravar esta autenticacao na conexao salva, se conectar. */
  remember?: boolean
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
  /** Conexao de origem de uma copia: preenche o formulario de uma conexao nova. */
  duplicating?: SavedConnection
  /** Nomes ja usados, para o da copia nao repetir. */
  takenNames?: string[]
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
  /** Desiste da conexao em andamento; o dialogo continua aberto. */
  onCancelConnect(): void
}

const METHODS: { id: AuthMethod; labelKey: TranslationKey }[] = [
  { id: 'password', labelKey: 'connect.methodPassword' },
  { id: 'key', labelKey: 'connect.methodKey' },
  { id: 'agent', labelKey: 'connect.methodAgent' },
]

export function ConnectDialog(props: ConnectDialogProps) {
  const locale = useLocale()
  const {
    saved,
    editing,
    duplicating,
    folders,
    canSave,
    encryptionAvailable,
    onSave,
    onSubmit,
    onClose,
  } = props
  const [initial] = useState<ConnectionForm>(() =>
    editing
      ? formFromSaved(editing)
      : saved
        ? formFromSaved(saved)
        : duplicating
          ? duplicateForm(duplicating, props.takenNames ?? [], t(locale, 'connect.copySuffix'))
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
  const [remember, setRemember] = useState(false)
  // So a ultima tentativa mexe na tela; uma cancelada pode responder depois.
  const attemptRef = useRef(0)
  const canRemember = !!saved && canSave && method !== saved.auth.method
  // O segredo da origem so vai para a copia se o destino continuar o mesmo (o main confere).
  const copiesSecrets =
    !!duplicating &&
    sameTarget(duplicating, {
      host: host.trim(),
      port: Number(port),
      username: username.trim(),
      auth: method === 'key' ? { method, keyPath: keyPath.trim() } : { method },
    })
  const sourceHasSecret =
    method === 'password'
      ? !!duplicating?.hasPassword
      : method === 'key' && !!duplicating?.hasPassphrase
  // Conectando, o primeiro "Cancelar" so interrompe a tentativa; o seguinte fecha.
  const dismiss = connecting ? stop : onClose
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
      if (e.key === 'Escape' && !e.repeat && !locked && !isPickerOpen()) dismiss()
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

  /** O erro e o aviso eram do metodo anterior. A chave de servidor alterada continua na tela. */
  function chooseMethod(next: AuthMethod) {
    if (next === method) return
    setMethod(next)
    setNotice(null)
    setFailure((prev) => (prev?.code === 'host-key-changed' ? prev : null))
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
    setNotice(t(locale, removed ? 'connect.oldKeyRemoved' : 'connect.oldKeyMissing'))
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
      duplicating?.id,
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

  function stop() {
    attemptRef.current += 1
    props.onCancelConnect()
    setBusy(false)
    setConnecting(false)
    setPrompt(null)
    setNotice(t(locale, 'connect.cancelled'))
  }

  async function attempt() {
    if (busy) return
    setFailure(null)
    setNotice(null)
    const portNumber = Number(port)
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      setFailure({ error: t(locale, 'ssh.validation.portRange') })
      return
    }
    setBusy(true)
    setConnecting(true)
    const mine = ++attemptRef.current
    const result = await onSubmit({
      host,
      port: portNumber,
      username,
      auth: buildAuth(),
      remember: canRemember && remember,
    })
    if (mine !== attemptRef.current) return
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
      onMouseDown={(e) => e.target === e.currentTarget && !isPickerOpen() && !busy && onClose()}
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
            {editing
              ? t(locale, 'connect.titleEdit')
              : saved
                ? saved.name
                : t(locale, duplicating ? 'connect.titleDuplicate' : 'connect.titleNew')}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={dismiss}
            aria-label={t(locale, 'common.close')}
            disabled={locked}
          >
            <Icon name="close" />
          </button>
        </header>

        {prompt?.kind === 'host-key' && (
          <section className="prompt" aria-live="polite">
            <h3>{t(locale, 'connect.hostKeyNewTitle')}</h3>
            <p>
              {t(locale, 'connect.hostKeyNewBefore')}
              <strong>
                {prompt.host}:{prompt.port}
              </strong>
              {t(locale, 'connect.hostKeyNewAfter')}
            </p>
            <dl className="fingerprint">
              <dt>{t(locale, 'connect.keyType')}</dt>
              <dd>{prompt.keyType}</dd>
              <dt>{t(locale, 'connect.fingerprint')}</dt>
              <dd className="mono" data-testid="fingerprint">
                {prompt.fingerprint}
              </dd>
            </dl>
            <div className="modal-actions">
              <button type="button" className="btn ghost" onClick={() => answerHostKey(false)}>
                {t(locale, 'common.cancel')}
              </button>
              <button type="button" className="btn primary" onClick={() => answerHostKey(true)}>
                {t(locale, 'connect.trustAndConnect')}
              </button>
            </div>
          </section>
        )}

        {prompt?.kind === 'interactive' && (
          <section className="prompt" aria-live="polite">
            <h3>{prompt.name || t(locale, 'connect.verifyTitle')}</h3>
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
                {t(locale, 'common.cancel')}
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => answerInteractive(false)}
              >
                {t(locale, 'connect.send')}
              </button>
            </div>
          </section>
        )}

        {!prompt && (
          <>
            <div
              className="segmented"
              role="radiogroup"
              aria-label={t(locale, 'connect.methodLabel')}
            >
              {METHODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={method === m.id}
                  className={method === m.id ? 'on' : ''}
                  onClick={() => chooseMethod(m.id)}
                  disabled={busy}
                >
                  {t(locale, m.labelKey)}
                </button>
              ))}
            </div>

            {!saved && (
              <div className="field-row">
                <label className="field grow">
                  <span>{t(locale, 'common.name')}</span>
                  <input
                    name="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t(locale, 'connect.namePlaceholder')}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <FolderSelect folders={folders} value={folderId} onChange={setFolderId} />
              </div>
            )}

            <div className="field-row">
              <label className="field grow">
                <span>{t(locale, 'connect.host')}</span>
                <input
                  ref={hostRef}
                  name="host"
                  readOnly={!!saved}
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder={t(locale, 'connect.hostPlaceholder')}
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </label>
              <label className="field port">
                <span>{t(locale, 'connect.port')}</span>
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
              <span>{t(locale, 'connect.username')}</span>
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
                <span>{t(locale, 'connect.password')}</span>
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
                      ? t(locale, 'connect.passwordSavedKeep')
                      : saved?.hasPassword
                        ? t(locale, 'connect.passwordSavedUse')
                        : copiesSecrets && duplicating?.hasPassword
                          ? t(locale, 'connect.passwordSavedCopy')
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
                {t(locale, 'connect.forgetPassword')}
              </label>
            )}

            {method === 'key' && (
              <>
                <div className="field">
                  <span>{t(locale, 'connect.keyPath')}</span>
                  <div className="field-inline">
                    <input
                      ref={keyPathRef}
                      name="keyPath"
                      aria-label={t(locale, 'connect.keyPath')}
                      value={keyPath}
                      onChange={(e) => setKeyPath(e.target.value)}
                      placeholder="~/.ssh/id_ed25519"
                      autoComplete="off"
                      spellCheck={false}
                      required
                    />
                    <button type="button" className="btn ghost" onClick={chooseKeyFile}>
                      {t(locale, 'connect.browse')}
                    </button>
                  </div>
                </div>
                <label className="field">
                  <span>{t(locale, 'connect.passphrase')}</span>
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
                        ? t(locale, 'connect.passwordSavedKeep')
                        : saved?.hasPassphrase
                          ? t(locale, 'connect.passwordSavedUse')
                          : copiesSecrets && duplicating?.hasPassphrase
                            ? t(locale, 'connect.passwordSavedCopy')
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
                    {t(locale, 'connect.forgetPassphrase')}
                  </label>
                )}
              </>
            )}

            {method === 'agent' && (
              <p className="hint">
                {t(locale, platformKey('connect.agentHint', window.feroz?.app.platform ?? 'win32'))}
              </p>
            )}

            {sourceHasSecret && !copiesSecrets && (
              <p className="hint">{t(locale, 'connect.secretNotCopied')}</p>
            )}

            {canRemember && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  disabled={busy}
                />
                {t(
                  locale,
                  method !== 'agent' && encryptionAvailable
                    ? 'connect.rememberWithSecret'
                    : 'connect.remember',
                )}
              </label>
            )}

            {!saved && (
              <>
                <label className="field">
                  <span>{t(locale, 'connect.notes')}</span>
                  <textarea
                    name="notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </label>
                {method !== 'agent' && (
                  <p className="hint">
                    {t(
                      locale,
                      encryptionAvailable
                        ? 'connect.encryptionOn'
                        : platformKey(
                            'connect.encryptionOff',
                            window.feroz?.app.platform ?? 'win32',
                          ),
                    )}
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
            <h3>{t(locale, 'connect.hostKeyChangedTitle')}</h3>
            <p>{t(locale, 'connect.hostKeyChangedBody')}</p>
            <dl className="fingerprint">
              <dt>{t(locale, 'connect.storedKey', { keyType: changed.keyType })}</dt>
              <dd className="mono">{changed.stored}</dd>
              <dt>{t(locale, 'connect.receivedKey')}</dt>
              <dd className="mono">{changed.received}</dd>
            </dl>
            <div className="modal-actions">
              <button type="button" className="btn ghost" onClick={() => setFailure(null)}>
                {t(locale, 'common.close')}
              </button>
              <button type="button" className="btn danger" onClick={forgetOldKey}>
                {t(locale, 'connect.removeOldKey')}
              </button>
            </div>
          </section>
        )}

        {!prompt && !changed && (
          <footer className="modal-actions">
            <button type="button" className="btn ghost" onClick={dismiss} disabled={locked}>
              {t(locale, 'common.cancel')}
            </button>
            {!saved && !editing && (
              <>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void save()}
                  disabled={busy || !canSave}
                >
                  {t(locale, 'common.save')}
                </button>
                {canSave && !duplicating && (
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
                    {t(locale, 'connect.onlyConnect')}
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
                ? t(locale, 'common.save')
                : busy
                  ? t(locale, 'connect.connecting')
                  : saved || !canSave
                    ? t(locale, 'connect.connect')
                    : t(locale, 'connect.saveAndConnect')}
            </button>
          </footer>
        )}
      </form>
    </div>
  )
}
