import { SHORTCUTS } from '../shortcuts'
import { Modal } from './Modal'

/** O essencial do docs/GUIA.md dentro do app, sem precisar de internet. */
export function HelpDialog({ onClose }: { onClose(): void }) {
  return (
    <Modal title="Ajuda" onClose={onClose} onSubmit={onClose} wide>
      <div className="help">
        <h3>Conectar</h3>
        <p>
          Em <b>Nova conexão</b>, informe servidor, porta e usuário. <b>Salvar e conectar</b> guarda
          na lista e abre o terminal; <b>Só conectar</b> não salva. Numa conexão salva, dê um duplo
          clique ou aperte Enter. A senha digitada ao abrir uma conexão já salva não é guardada:
          para isso, edite a conexão.
        </p>
        <p>
          No campo <b>usuario@servidor:porta</b>, digite o endereço e aperte Enter (ou o botão de
          seta) para uma conexão rápida. Na busca, quando sobra uma só conexão, Enter conecta nela;
          Esc limpa.
        </p>

        <h3>Formas de entrar</h3>
        <ul>
          <li>
            <b>Senha:</b> usuário e senha.
          </li>
          <li>
            <b>Chave:</b> arquivo de chave privada (OpenSSH, PEM ou PuTTY .ppk) e a senha dela, se
            tiver.
          </li>
          <li>
            <b>Agente:</b> usa as chaves do Pageant ou do ssh-agent do Windows.
          </li>
        </ul>

        <h3>Chave do servidor</h3>
        <p>
          Na primeira conexão, confira a impressão digital e clique em <b>Confiar e conectar</b>. Se
          aparecer <b>A chave deste servidor mudou</b>, confirme com quem administra o servidor
          antes de remover a chave antiga.
        </p>

        <h3>Organizar</h3>
        <p>
          Arraste conexões para as pastas. O botão direito tem <b>Editar</b>, <b>Mover para…</b>,{' '}
          <b>Marcar como favorito</b> e <b>Apagar…</b>. F2 edita e Delete apaga. Apagar uma pasta
          apaga tudo dentro dela, e não dá para desfazer.
        </p>

        <h3>Sessões</h3>
        <p>
          Fechar uma aba ou a janela com sessão ativa pede confirmação. Se a conexão cair, use{' '}
          <b>Reconectar</b> na própria aba. O botão direito no terminal copia e cola; Ctrl+C e
          Ctrl+V vão para o servidor.
        </p>

        <h3>Atalhos</h3>
        <dl className="shortcut-list">
          {SHORTCUTS.map(([keys, action]) => (
            <div key={keys}>
              <dt>{keys}</dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>

        <h3>Backup</h3>
        <p>
          As senhas salvas só abrem neste usuário do Windows. Para trocar de computador, use o botão
          de backup no alto da barra lateral e defina uma <b>senha de backup</b>: sem ela, as senhas
          não vão no arquivo. Arquivos de chave privada não vão junto.
        </p>

        <h3>Se não conectar</h3>
        <p>
          Confira endereço, porta, usuário e senha, e se a rede ou a VPN estão ligadas. Com agente,
          veja se o Pageant ou o ssh-agent está aberto com a chave carregada.
        </p>
      </div>
      <footer className="modal-actions">
        <button type="submit" className="btn primary" autoFocus>
          Fechar
        </button>
      </footer>
    </Modal>
  )
}
