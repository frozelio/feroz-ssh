# Documentação técnica do feroz-ssh

Para quem vai manter o código. O plano e o histórico das decisões estão em `tasks/plan.md`, `tasks/todo.md` (pendências) e `tasks/historico.md`.

## Tecnologias

Electron 45, TypeScript 6.0, React 19, Vite 8 (electron-vite), xterm.js 6, `ssh2`, Vitest, ESLint e Prettier. O TypeScript está fixado em `~6.0` porque o `typescript-eslint` ainda não aceita versões mais novas.

## Comandos

```powershell
npm install
```

```powershell
npm run dev
```

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
npm run lint
```

```powershell
npm run dist
```

`npm run dist` compila, gera o `THIRD-PARTY-NOTICES` e cria o instalador em `dist/`. A versão vem do `package.json`.

Para testar o app sem tocar nos seus dados, abra-o com uma pasta de dados separada:

```powershell
npx electron . --user-data-dir="$env:TEMP\feroz-teste"
```

Esse comando usa o resultado de `npm run build`.

## Arquitetura

```
src/
  main/       processo principal: SSH, arquivos, senhas, janela
    ssh/          sessão, autenticação, agente, known hosts, mensagens de erro
    connections/  armazenamento, cofre de senhas, backup
  preload/    ponte: expõe window.feroz, com uma lista fechada de funções
  renderer/   interface em React (barra lateral, abas, terminal, diálogos)
  shared/     tipos, validadores, canais de IPC e política de conteúdo
tests/        testes (Vitest); helpers/ tem um servidor SSH local e uma cifra falsa
```

A interface não acessa rede nem disco. Ela pede ao processo principal pelos canais definidos em `src/shared/ipc.ts`.

Para conectar uma conexão salva, a interface envia só o identificador (`ssh.connectSaved`). O processo principal monta o pedido e lê a senha do cofre. A interface nunca recebe senhas guardadas, só os indicadores `hasPassword` e `hasPassphrase`.

## Sessões

- Fechar uma aba com sessão ativa pede confirmação na interface (`closeNeedsConfirm` em `sessions.ts`).
- Fechar a janela pergunta por um diálogo do Windows, no processo principal (`src/main/quit-guard.ts`). As sessões só são encerradas em `will-quit`, depois da resposta.
- Reconectar abre uma sessão nova na mesma aba. A aba tem uma chave própria (`SessionInfo.key`), que não muda, para o terminal manter o histórico.

## SFTP e SCP

- `SftpService` (`src/main/ssh/sftp-service.ts`) abre o canal SFTP de forma lazy por `SshSession` (`list`, `stat`, `mkdir`, `rename`, `delete`, `chmod`) e sinaliza `sftpUnsupported` quando o servidor recusa o subsistema.
- `ScpService` (`src/main/ssh/scp-service.ts`) executa `scp -t`/`scp -f` via `client.exec`, escapando caminhos com aspas simples POSIX (rejeitando caracteres de controle) e validando nomes retornados pelo servidor no download. No envio, o `write` respeita o `drain` do canal (a leitura do disco pausa enquanto a rede não esvazia, então a memória não cresce com o arquivo) e o progresso conta só o que o canal aceitou; o job só vira concluído com a confirmação do servidor (a barra pode marcar 100% um instante antes). Se o envio falhar ou for cancelado depois de o servidor aceitar o cabeçalho, tenta `rm -f -- <caminho>` (prazo de 5 s, inclusive para abrir o canal); se não conseguir (por exemplo, aparelho só com SCP), anexa ao erro o aviso `sftp.error.scpPartialRemote`. Esse aviso só chega à tela quando o envio falha; ao cancelar, a fila emite `cancelled` sem texto (`sftp-transfers.ts`, `runScpJob`), então o usuário não vê o aviso (limitação conhecida). Falha antes do aceite do cabeçalho não apaga nada, para não remover um arquivo que já existia.
- `SftpTransferQueue` (`src/main/ssh/sftp-transfers.ts`) gerencia a fila sequencial com progresso com throttling, cancelamento com remoção de arquivo parcial e fallback automático para SCP quando `protocol` é omitido e o SFTP não é suportado. A cópia SFTP (`sftp-copy.ts`) mantém 64 pedidos de 32 KiB em voo; um bloco por vez fica limitado pela latência da rede.
- Os contratos e parsers ficam em `src/shared/sftp.ts`, os canais em `src/shared/ipc.ts` e o estado puro do painel em `src/renderer/src/sftp.ts`.

## Pacotes do Linux

`npm run dist:linux` (rodar no Linux) gera `AppImage` e `.deb` em `dist/`. Configurado na seção `linux` do `electron-builder.yml`.

- A lista `files` da seção `linux` substitui a principal: precisa repetir `out/**` e `package.json`, senão o projeto inteiro vai no pacote.
- `pagent.exe`, `cpu-features` e os módulos `.node` ficam de fora.
- Para distribuir, calcular `sha256sum` de cada arquivo.
- O `AppRun` do AppImage só acrescenta `--no-sandbox` se o sistema não permitir namespaces de usuário. O arquivo `.desktop` de dentro do AppImage traz essa opção sempre, o que vale para quem o integra ao menu por uma ferramenta.
- No `.deb`, o `postinst` instala um perfil do AppArmor quando o sistema suporta.

## Antes de distribuir

1. Ver se há versão nova do `electron` e do `ssh2` (`npm outdated`). Vale uma revisão por mês.
2. Rodar os testes e `npm run dist`.
3. Calcular o SHA-256 (`Get-FileHash dist\feroz-ssh-<versão>-instalador.exe`) e enviar junto, de preferência por outro canal.

## Agente

Cada agente (Pageant e OpenSSH) tem 10 segundos para listar as chaves (`AGENT_TIMEOUT_MS`, em `src/main/ssh/agent.ts`). É preciso porque o `ssh2` nunca responde se o `pagent.exe` terminar sem saída ou travar, e o prazo de conexão só começa depois dessa consulta.

## Chaves .ppk

O `ssh2` só lê `.ppk` versão 2 com RSA ou DSA. O resto (versão 3 e, na versão 2, Ed25519 e ECDSA) é aberto em `src/main/ssh/ppk.ts` e reescrito no formato do OpenSSH, só em memória. A versão 3 deriva a chave com Argon2, que vem do `hash-wasm` porque o `crypto` do Electron (BoringSSL) não tem. As chaves de `tests/fixtures/ppk` são descartáveis, geradas com o `puttygen` 0.83.

Como o Electron usa outra biblioteca de criptografia, rode também os testes dentro dele ao mexer com chaves ou ao atualizar o Electron:

```
ELECTRON_RUN_AS_NODE=1 ./node_modules/electron/dist/electron node_modules/vitest/vitest.mjs run tests/ppk.test.ts
```

Nele, só o caso da chave DSA falha (ver "Limitações conhecidas").

## Ajuda no app

O texto está em `src/renderer/src/components/HelpDialog.tsx`, um resumo do `docs/GUIA.md`. **Ao mudar um, revise o outro.** Os atalhos vêm de `src/renderer/src/shortcuts.ts`, usado também nas Preferências.

## Dados

Em `%APPDATA%\feroz-ssh`:

| Arquivo            | Conteúdo                                                     |
| ------------------ | ------------------------------------------------------------ |
| `connections.json` | Pastas (até 8 níveis) e conexões, sem segredos               |
| `secrets.json`     | Senhas e senhas de chave, cifradas com `safeStorage` (DPAPI) |
| `known_hosts.json` | Chaves de servidor confirmadas                               |

- A gravação é atômica (arquivo temporário e renomeação).
- `connections.json` e `secrets.json` mantêm uma cópia `.bak` da versão anterior. Um arquivo ilegível é renomeado para `.ilegivel-<data>`.
- Um arquivo de versão mais nova é aberto somente para leitura.
- Mudou o formato? Suba `CURRENT_VERSION` e escreva a migração em `MIGRATIONS` (`src/main/connections/store.ts`).
- Sem cifra disponível, a senha não é salva. Nunca há gravação em texto puro.

A cifra é criada na abertura do app (`warmUpCipher`), porque o Electron demora cerca de 10 segundos para gravar a chave no disco. Sem isso, fechar o app à força logo após a primeira senha salva a tornaria ilegível. Ainda há um caso raro: o app ser morto nos primeiros segundos da primeira execução.

Aparência e preferências do terminal ficam no `localStorage`.

## Backup

Arquivo `.feroz-backup` (JSON), em `src/main/connections/backup.ts`. Com senha de backup (mínimo de 8 caracteres), os segredos são cifrados com scrypt e AES-256-GCM, e a lista de pastas e conexões entra como dado autenticado: alterar um endereço no arquivo faz a leitura falhar. Sem senha, o arquivo não tem segredos nem essa proteção contra alteração.

## Segurança

- `contextIsolation` e `sandbox` ligados, `nodeIntegration` desligado.
- Política de conteúdo (CSP) aplicada na compilação; janelas novas e permissões são negadas; a navegação é restrita.
- Cada chamada de IPC confere o remetente e valida os dados recebidos (`src/shared/`).
- Chave de servidor desconhecida exige confirmação. Chave trocada bloqueia a conexão, sem opção de aceitar mesmo assim.
- Fuses do Electron desligam `runAsNode`, `NODE_OPTIONS` e a inspeção por linha de comando.
- `ELECTRON_RENDERER_URL` é ignorada no app instalado.

## Empacotamento

Configurado em `electron-builder.yml`:

- `asar: false`, porque o `ssh2` executa `util/pagent.exe`, que não funciona de dentro do pacote.
- `npmRebuild: false`: o módulo opcional `cpu-features` exigiria um compilador.
- `deleteAppDataOnUninstall: false`: desinstalar mantém os dados do usuário.

## Versões

O número fica no `package.json` (`npm version <n> --no-git-tag-version` atualiza também o `package-lock.json`). A numeração segue as versões publicadas no GitHub (`git tag`); SFTP e SCP já estão no app desde a 0.2.0.

## Aviso de versão nova

`src/main/update-check.ts` consulta `api.github.com/repos/frozelio/feroz-ssh/releases/latest` uma vez ao abrir (preferência `checkUpdates`, ligada por padrão), com `net.fetch`, sem cookies e com prazo de 10 s. Qualquer falha é ignorada. Só conta uma tag `vX.Y.Z` maior que a versão instalada; o link aberto é montado no processo principal. O aviso só aparece para releases publicadas (rascunhos e pré-lançamentos não entram).

## Limitações conhecidas

- O instalador não é assinado e não há atualização automática.
- Não há importação do mRemoteNG nem do `~/.ssh/config` (cortadas).
- A atualização instalando por cima ainda não foi testada.
- Chaves DSA não autenticam: o BoringSSL do Electron não assina com elas.
- A restauração do backup em outro computador ainda não foi testada.
- `npm audit` aponta alertas nas ferramentas de empacotamento (`electron-builder`), que não vão no app. Atenção: `npm audit --omit=dev` deixa o Electron de fora, mas ele é distribuído junto; confira também a auditoria completa. Em 31/12/2026 a auditoria sem o `--omit=dev` não apontava nada para o Electron; os alertas restantes eram de `tar`, `minimatch` e `semver`, via `electron-builder`.

## Licença

GPL-2.0-only (`LICENSE`). Quem distribuir o instalador precisa disponibilizar o código-fonte correspondente. As licenças das dependências vão no `THIRD-PARTY-NOTICES`.
