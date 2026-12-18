# Plano de implementacao: feroz-ssh

Cliente SSH para Windows (SFTP adiado para depois da 1.0), com visual moderno e limpo. Substitui o uso do mRemoteNG 1.76.20 (WinForms, multi-protocolo, visual antigo) por um app novo focado em SSH (e, mais tarde, SFTP).

Fonte da especificacao: conversa com o usuario (sem SPEC.md separado). O codigo do mRemoteNG (GPL v2, publico no GitHub) serve de **referencia de comportamento**; nao ha engenharia reversa e o REA nao e necessario.

## Situacao em 2026-12-18

Versao **0.1.2** com instalador gerado. Versoes: os ajustes sobem o ultimo numero (0.1.x); a **0.2.0** fica para quando houver **SFTP e SCP** (decisao do usuario). O que este plano chama de "1.0" e o conjunto ja entregue como 0.1.x. Andamento detalhado em `todo.md`.

## Objetivo e criterio de "pronto" (versao 1.0)

1. Arvore de conexoes com pastas, busca e favoritos.
2. Abas de terminal SSH (xterm.js): copiar/colar, historico de rolagem, fonte Cascadia.
3. Login por senha, chave privada (com senha da chave) e agente (Pageant / OpenSSH).
4. Verificacao da chave do servidor (known hosts), com aviso forte se ela mudar.
5. ~~Painel SFTP~~ **adiado para depois da 1.0** (ver a secao "Depois da 1.0"). Ate la, `scp`/`sftp` rodam numa aba do terminal.
6. ~~Importar do mRemoteNG (`confCons.xml`)~~ **cortado** em 2026-12-17: poucas conexoes, cadastradas a mao. Em troca, backup proprio (exportar e importar).
7. Tema escuro e claro, visual limpo e atual.
8. Instalador para Windows.

**Fora do escopo:** RDP, VNC, Telnet, HTTP, ICA, serial, e qualquer outro protocolo.
**Fase 2 (depois da 1.0):** paleta de comandos (Ctrl+K), paineis divididos, trechos de comandos, reconexao automatica (a manual, por botao, ja existe), etiquetas, jump host, tuneis (port forwarding).

## Decisoes de arquitetura

| Decisao | Escolha | Motivo |
|---|---|---|
| Shell do app | Electron (main + preload + renderer) | `ssh2` e mais maduro que as alternativas em Rust; xterm.js roda direto |
| Linguagem | TypeScript estrito em tudo | tipos compartilhados entre main e renderer |
| UI | React + Vite (electron-vite) + CSS com tokens (variaveis) | tema claro/escuro por tokens; renderer testavel no navegador integrado |
| Terminal | xterm.js (+ addon fit, search, webgl opcional) | mesmo terminal do VS Code |
| SSH/SFTP | `ssh2` (JS puro; modulos nativos opcionais ignorados) | shell, SFTP, chaves, agente (Pageant), keyboard-interactive |
| Dados | JSON em `%APPDATA%/feroz-ssh`; segredos cifrados com `safeStorage` (DPAPI) | sem banco; senhas nunca em texto puro nem em log |
| Testes | Vitest (unidade/integracao) + servidor SSH de teste com `ssh2.Server` | nao depende de host externo |
| Seguranca do Electron | `contextIsolation: true`, `nodeIntegration: false`, sandbox, CSP, IPC tipado e com lista fechada de canais | o renderer nunca toca em rede/arquivos diretamente |
| Licenca | GPL-2.0-only | obrigatoria se portarmos logica do mRemoteNG; adotada por seguranca |
| Idioma | pt-BR (textos centralizados para facilitar traducao) | |

### Estrutura prevista

```
feroz-ssh/
  src/main/        # processo principal: SshSession, SftpService, Store, KnownHosts, Import
  src/preload/     # ponte IPC tipada
  src/renderer/    # React: shell, arvore, abas, terminal, painel SFTP, tema
  src/shared/      # tipos e contratos IPC
  tests/           # Vitest; fixtures sinteticas (nunca o confCons.xml real)
  tasks/           # este plano e a lista de tarefas
```

## Principios de verificacao

- Cada tarefa termina com testes verdes **e** algo visivel/usavel.
- O renderer e verificado por captura de tela no navegador integrado (Vite dev server) ate o Electron estar pronto; depois, no app real.
- Nada de host real nos testes: servidor `ssh2.Server` local, em porta efemera.
- O `confCons.xml` real do usuario so e lido na tarefa de importacao, **com autorizacao explicita**, e nunca vai para log, teste ou relatorio.

## Lista de tarefas

### Fase 0: Fundacao
- **T1 Scaffold** (M): Electron + Vite + React + TS, ESLint/Prettier, Vitest, janela com defaults seguros. 
- **T2 Tema e shell** (M): tokens de design, claro/escuro, layout (barra lateral com arvore, area de abas, barra de status), fontes.

### Fase 1: Terminal SSH (fatia vertical)
- **T3 Sessao SSH basica** (M): `SshSession` no main, IPC, aba com xterm.js, login por senha, resize, fechar. Teste contra servidor `ssh2` local.
- **T4 Autenticacao e known hosts** (M): chave + senha da chave, Pageant e agente OpenSSH, keyboard-interactive, verificacao de host key (primeira vez pergunta; mudou, bloqueia com aviso).

### Fase 2: Conexoes e armazenamento
- **T5 Modelo e armazenamento** (M): pastas e conexoes, CRUD, JSON versionado, segredos com `safeStorage`, migracao de versao.
- **T6 UI da arvore** (L, fatiada em 3 para caber em sessoes curtas): **6a** arvore real + conectar (e pedir a senha quando falta); **6b** criar/editar conexoes e pastas; **6c** mover, apagar com confirmacao, favoritos, busca, conexao rapida.
- **T7 Abas** (S): varias sessoes, estado por aba, atalhos, indicador de conexao.

### Fase 4: Importar e backup

> **Cortadas em 2026-12-17:** T10, T11 e T11c. So a T11b (backup) foi feita.

- **T10 Parser do confCons.xml** (M): ler so entradas SSH1/SSH2, descriptografar (senha mestra, algoritmo conforme o codigo do mRemoteNG), preservar pastas. Fixture **sintetica**.
- **T11 UI de importacao** (S): escolher arquivo, pedir senha mestra, previa, importar.
- **T11b Backup do feroz-ssh** (M): exportar/importar um arquivo unico. Segredos so entram se o usuario definir uma senha de backup (cifra scrypt + AES-256-GCM, independente da DPAPI); sem ela, o arquivo leva so pastas e conexoes. Existe porque a DPAPI prende as senhas ao usuario do Windows desta maquina.
- **T11c Importar do `~/.ssh/config`** (S): hosts, usuario, porta e `IdentityFile`; curingas, `Include` e `ProxyJump` viram avisos na previa. O PuTTY ficou de fora (decisao: so se o usuario usar).

### Fase 5: Polimento e entrega
- **T12 Preferencias e atalhos** (S): tema, fonte, tamanho, scrollback, atalhos.
- **T13 Instalador** (M): electron-builder (NSIS), icone, nome, versao; verificacao do instalador numa pasta limpa.
- **T14 Revisao de seguranca e testes ponta a ponta** (M): checklist do Electron, varredura de segredos em logs, teste de fluxo completo.

### Ajustes da 0.1.1 (feitos em 2026-12-18)
- **T15** confirmar ao fechar aba; **T18** confirmar ao fechar a janela; **T16** reconectar; **T17** ajuda no app.

## Depois da 1.0 (adiado por decisao do usuario)

SFTP e SCP (versao 0.2.0): nada na 1.0 depende deles e a arquitetura ja aceita. Ids mantidos para nao confundir.

- **T8 Servico SFTP** (M): listar, stat, enviar, baixar, mkdir, renomear, apagar, chmod; testes contra servidor de teste.
- **T9 Painel de arquivos** (M): arvore/lista, arrastar e soltar, fila com progresso e cancelamento.
- **Checkpoint:** SFTP completo no uso real (so quando T8 e T9 forem feitos).

## Checkpoints

- **Apos T2:** app abre, tema claro/escuro, visual aprovado pelo usuario antes de seguir.
- **Apos T4:** conectar a um servidor real (escolhido pelo usuario) por senha, chave e Pageant.
- **Apos T7:** uso diario basico: salvar, organizar, abrir varias abas.
- **Apos T11b:** backup exportado e restaurado numa pasta limpa (as importacoes foram cortadas).
- **Final:** instalador instala, abre, conecta, desinstala limpo.

## Riscos e mitigacoes

| Risco | Impacto | Mitigacao |
|---|---|---|
| `ssh2` e Electron em Node/Electron muito novos (Node 26 local) | Medio | Fixar versoes testadas; modulos nativos opcionais desligados; testar cedo (T3) |
| Pageant via `ssh2` em Windows | Medio | Testar na T4 com o Pageant ja ativo; fallback para o agente do OpenSSH |
| Compatibilidade da criptografia do `confCons.xml` | Alto | Ler o algoritmo no codigo-fonte do mRemoteNG; fixtures sinteticas geradas com o mesmo algoritmo; validar com o arquivo real so com autorizacao |
| Segredos vazando em log ou erro | Alto | Redacao central de logs; teste que procura senhas de teste em toda saida |
| Instalador sem assinatura (SmartScreen / antivirus) | Baixo | Uso pessoal; aviso esperado; documentar |
| Escopo crescer (Fase 2) | Medio | Fase 2 so depois do checkpoint final |
| Desempenho do terminal com muita saida | Baixo | Buffer/chunking no IPC; renderizador WebGL opcional |

## Decisoes do usuario (respondidas)

0. **Arquivos de configuracao:** o usuario pediu para acrescentar exportar/importar backup (T11b) e importar do `~/.ssh/config` (T11c). O feroz-ssh **nao** escreve `confCons.xml` (fluxo so do mRemoteNG para ca) e nao importa PuTTY.

1. **Visual:** o usuario escolheu o estilo **Ambar** (denso, plano, destaque ambar) no Checkpoint 0. E o padrao; o Lilas continua disponivel (na T12 decidiu-se manter).
2. **Servidor de teste (T4):** o usuario nao tem servidor proprio; podera conectar a VPN do trabalho e testar num servidor de la. Regras: o usuario digita as proprias credenciais no app (nunca no chat); o teste e so de leitura (conectar, `whoami`, `ls`); o app nao grava segredos em log; respeitar a politica de TI do trabalho. Antes disso, os testes automatizados usam o servidor `ssh2` local.
3. **Distribuicao:** talvez compartilhe um dia. Consequencias:
   - Licenca GPL-2.0-only fica obrigatoria na pratica (quem receber o instalador pode pedir o codigo-fonte): incluir `LICENSE`, `THIRD-PARTY-NOTICES` e link para o codigo.
   - Nao copiar assets (icones, textos) do mRemoteNG; icone e nome proprios.
   - T13: assinatura de codigo e opcional (custa dinheiro; sem ela o SmartScreen avisa); auto-update fica fora da 1.0; revisar licencas das dependencias.
   - T14: auditoria de dependencias (`npm audit`) e checagem de que nenhum dado do usuario vai no instalador.
- **SFTP adiado:** o usuario decidiu deixar o SFTP (T8 e T9) para depois da 1.0, para gastar menos esforco agora. A 1.0 sai como cliente SSH com terminal, conexoes salvas, importacao e instalador. Reavaliar ao fim da 1.0.
