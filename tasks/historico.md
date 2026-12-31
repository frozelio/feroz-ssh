# feroz-ssh: historico de tarefas (ate 2026-12-30)

> Copia do `todo.md` como estava em 2026-12-30, guardada para consulta (decisoes, testes e publicacoes). Alguns trechos ja estavam vencidos. O que esta em aberto fica em `todo.md`.

---

# feroz-ssh: lista de tarefas

Plano completo e decisoes: `plan.md`. Marque `[x]` ao concluir (testes verdes + resultado visivel).

## Fase 0: Fundacao
- [x] **T1 Scaffold** - Electron + Vite + React + TS, ESLint/Prettier, Vitest, defaults seguros
  - Aceite: `npm run dev` abre a janela; `npm test` passa; `contextIsolation` ligado e `nodeIntegration` desligado
  - Verificacao: teste que le as opcoes da janela; abrir o app
  - Dependencias: nenhuma | Arquivos: `package.json`, `src/main`, `src/preload`, `src/renderer`, config
- [x] **T2 Tema e shell** - tokens de design, claro/escuro, layout (arvore, abas, status), fontes
  - Aceite: alternar claro/escuro; layout responsivo ao redimensionar; contraste legivel
  - Verificacao: capturas de tela nos dois temas
  - Dependencias: T1

### Checkpoint 0 (apos T2)
- [x] Testes passam, app abre, usuario aprova o visual (escolhido: estilo Ambar)

## Fase 1: Terminal SSH
- [x] **T3 Sessao SSH basica** - `SshSession`, IPC tipado, aba xterm.js, senha, resize, fechar
  - Aceite: conecta ao servidor de teste, digita comandos, ve a saida, redimensiona, fecha sem vazar
  - Verificacao: teste de integracao com `ssh2.Server` local
  - Feito: 107 testes passam; ponta a ponta no Electron real contra servidor local (senha errada, porta fechada, porta invalida, conexao, eco com acentos, resize, duas abas isoladas, fechar tudo, tema claro).
  - Resolvido na T4: a chave do servidor agora e confirmada pelo usuario e guardada (known_hosts).
  - Dependencias: T1, T2
- [x] **T4 Autenticacao e known hosts** - chave + passphrase, Pageant/OpenSSH agent, keyboard-interactive, host key
  - Aceite: primeira conexao pergunta e salva a chave do host; chave diferente bloqueia com aviso
  - Verificacao: testes dos tres metodos; teste de host key trocada
  - Feito: senha, chave (com e sem senha), agente (Pageant + pipe do OpenSSH), keyboard-interactive; known_hosts com confirmacao na primeira conexao e bloqueio de chave trocada (sem "aceitar mesmo assim"; so "Remover chave antiga"). 191 testes, e2e no app real contra servidor local.
  - Nao verificado ainda: Pageant e agente do OpenSSH reais (so testados com agentes de mentira) -> Checkpoint 1.
  - Dependencias: T3

### Checkpoint 1 (apos T4)
- [x] Conectar a um servidor real por senha, chave e Pageant
  - Agente (Pageant/ssh-agent), senha e chave privada testados pelo usuario em servidor real (confirmado em 2026-12-23).

## Fase 2: Conexoes e armazenamento
- [x] **T5 Modelo e armazenamento** - pastas/conexoes, CRUD, JSON versionado, `safeStorage`
  - Aceite: dados sobrevivem a reiniciar; segredos nunca aparecem em texto no arquivo
  - Verificacao: testes de CRUD, migracao e busca de segredo no arquivo
  - Feito: `connections.json` (pastas aninhadas ate 8 niveis + conexoes, sem nenhum segredo) e `secrets.json` (senhas cifradas pelo safeStorage/DPAPI), ambos com gravacao atomica, copia `.bak`, quarentena de arquivo danificado e modo somente leitura para versao mais nova. IPC: `connections.*` e `ssh.connectSaved` (as senhas guardadas so existem no main). 295 testes; e2e no app real com reinicio.
  - Cuidado conhecido: o Electron so grava a chave de cifra em `Local State` ~10 s depois de criada; por isso ela e criada na abertura do app (`warmUpCipher`). Sem isso, matar o app logo depois da primeira senha salva a tornava ilegivel.
  - Fora do escopo da T5 (vai para T6): UI de pastas/conexoes, favoritos na tela, quick connect, pedir a senha quando `secret-missing`.
  - Dependencias: T1
- [x] **T6 UI da arvore** - fatiada em 6a, 6b e 6c (cada uma fecha sozinha e deixa o app funcionando)
  - Aceite geral: fluxo completo sem tocar em arquivo; busca filtra em tempo real
  - Dependencias: T2, T5
  - [x] **T6a Arvore real e conectar** - trocar os dados de exemplo (`demo.ts`) pelo `connections.list()`; pastas que abrem e fecham; duplo clique conecta com `ssh.connectSaved`; se vier `secret-missing`, pedir a senha e conectar; mostrar o `notice` e o `readOnlyReason` do snapshot; estado vazio com convite para criar a primeira conexao
    - Aceite: conexoes salvas (criadas por script/IPC) aparecem na barra lateral e abrem uma sessao; sem senha salva, o app pede e conecta
    - Verificacao: testes da logica da arvore (ordenar, aninhar, filtrar); e2e no app real contra o servidor local de teste, com senha salva e sem senha salva
    - Feito: arvore vinda de `connections.list()` (`tree.ts`; `demo.ts` removido); duplo clique ou Enter conecta; o dialogo so fica aberto se faltar ou falhar algo (chave do servidor, senha ausente ou errada); avisos e estado vazio na barra lateral. 301 testes; e2e no app real contra servidor local (senha salva, sem senha, senha errada salva, busca, recolher pasta, Enter).
    - A senha digitada ao conectar NAO e salva; o "Nova conexao" ainda so conecta (salvar e T6b). Conexao por chave ou agente salva nao foi exercitada no e2e.
  - [x] **T6b Criar e editar** - dialogo de conexao (nome, endereco, porta, usuario, metodo, chave, senha salva, pasta, anotacoes) e de pasta; reaproveitar o `ConnectDialog` atual; botao "Salvar" separado de "Conectar"; avisar quando `warning` vier (senha nao salva)
    - Aceite: criar, editar e renomear conexoes e pastas pela interface; a senha digitada nunca reaparece ao reabrir (so "senha salva")
    - Verificacao: testes de validacao do formulario; e2e: criar, reiniciar o app, a conexao continua la
    - Feito: "Nova conexao" tem Salvar separado de Conectar; editar por lapis na linha ou F2 (conexao e pasta); botao "Nova pasta"; senha salva nunca volta para a tela ("Senha salva" + opcao de apagar). Logica em `connection-form.ts`. e2e no app real com dados isolados: criar, reiniciar, editar, apagar senha, renomear pasta, conectar sem salvar e com senha salva, temas claro e escuro. Chave e agente salvos nao foram exercitados no e2e.
  - [x] **T6c Organizar** - mover (arrastar ou menu), apagar com confirmacao (pasta com conteudo pergunta antes), favoritos no topo, busca em tempo real, conexao rapida (barra `usuario@host:porta`), menu de contexto
    - Aceite: organizar uma lista de 20+ conexoes so pela interface; busca acha por nome, endereco e usuario
    - Verificacao: testes de busca/ordenacao/mover; e2e com capturas em claro e escuro; teclado funciona (setas, Enter, F2, Delete)
    - Feito: menu de contexto, arrastar para pasta (ou para o vazio = raiz), "Mover para", apagar com confirmacao (foco no Cancelar), favoritos no topo, conexao rapida e teclado (setas, Home/End, Enter, F2, Delete). Logica em `organize.ts`. e2e no app real com 22 conexoes, claro e escuro. O arrastar foi exercitado com eventos gerados por script, nao com o mouse.
    - O cancelamento durante "Conectando…" foi resolvido na T7.
- [x] **T7 Abas** - varias sessoes, estado por aba, atalhos, indicador
  - Aceite: abrir 3 sessoes ao mesmo tempo sem misturar saida
  - Feito: nomes distintos para abas repetidas; Ctrl+Tab / Ctrl+Shift+Tab, Ctrl+1..9, Ctrl+Shift+W (fechar), Ctrl+Shift+T (nova) e botao do meio; "Cancelar" funciona durante "Conectando…"; menu do app reduzido ao de edicao (Ctrl+R e Ctrl+W nao derrubam mais as sessoes). e2e no app real com 3 sessoes contra o servidor local.
  - Depois da T7: menu no clique direito do terminal (Copiar, Colar, Selecionar tudo) e Ctrl+Shift+C / Ctrl+Shift+V. Ctrl+Insert e Shift+Insert ja funcionavam (confirmado pelo usuario).
  - Dependencias: T3, T6

### Checkpoint 2 (apos T7)
- [ ] Uso diario basico funciona: salvar, organizar, abrir varias abas

## Fase 4: Importar do mRemoteNG
- [ ] **T10 Parser do confCons.xml** - so SSH1/SSH2, senha mestra, preservar pastas
  - **Cortada em 2026-12-17:** o usuario tem poucas conexoes e vai cadastrar a mao (vale tambem para a T11)
  - Aceite: fixture sintetica importa igual ao esperado; senha mestra errada falha com clareza
  - Verificacao: testes com fixture gerada pelo mesmo algoritmo; **arquivo real so com autorizacao**
  - Dependencias: T5
- [ ] **T11 UI de importacao** - escolher arquivo, senha mestra, previa, importar
  - Aceite: previa mostra o que sera criado; nada e gravado antes de confirmar
  - Dependencias: T6, T10

- [x] **T11b Backup: exportar e importar do feroz-ssh** - arquivo unico com pastas, conexoes e (opcional) segredos
  - Feito em 2026-12-17: testes passam e o usuario confirmou no app que a senha volta ao importar. Falta testar em outro PC.
  - Aceite: exportar sem senha de backup NAO leva segredos; com senha de backup, leva cifrado (scrypt + AES-256-GCM); importar numa instalacao limpa restaura tudo; senha de backup errada falha com clareza; nada e gravado antes de confirmar
  - Motivo: a DPAPI do `safeStorage` prende as senhas a este usuario do Windows; sem backup proprio, trocar de PC perde as senhas
  - Verificacao: testes de ida e volta, de senha errada e de arquivo adulterado; busca de segredo em texto no arquivo exportado
  - Dependencias: T5, T6
- [ ] **T11c Importar do `~/.ssh/config`** - hosts, usuario, porta e `IdentityFile`
  - **Cortada em 2026-12-17:** o usuario nao quer importar.
  - Aceite: previa do que sera criado; `Host *` e curingas nao viram conexoes; `Include`, `ProxyJump` e opcoes nao suportadas aparecem como avisos, nunca somem em silencio; nada e gravado antes de confirmar
  - Verificacao: testes com arquivos de exemplo sinteticos (nunca o config real do usuario sem autorizacao)
  - Dependencias: T5, T6

### Checkpoint 4 (apos T11b)
- [x] Backup exportado e restaurado numa pasta de dados limpa ou em outro PC (as importacoes foram cortadas)

## Fase 5: Polimento e entrega
- [x] **T12 Preferencias e atalhos** - tema, fonte, tamanho, scrollback
  - Feito em 2026-12-17 (inclui a tela Sobre e o LICENSE); o usuario testou no app. Os tres temas/estilos ficam.
  - Dependencias: T7
- [x] **T13 Instalador** - electron-builder (NSIS), icone, versao
  - Gerado em 2026-12-17 com `npm run dist` (dist/feroz-ssh-0.1.0-instalador.exe); o usuario instalou, conectou e desinstalou com sucesso.
  - Aceite: instala, abre, conecta e desinstala limpo numa pasta nova; inclui `LICENSE` (GPL-2.0), `THIRD-PARTY-NOTICES` e icone proprio (possivel distribuicao futura)
  - Dependencias: T12
- [x] **T14 Revisao de seguranca e testes ponta a ponta**
  - Feito em 2026-12-17: ELECTRON_RENDERER_URL ignorada no app instalado, so o index.html do app e aceito como origem, fuses do Electron desligados. Fluxo no app empacotado (salvar, conectar em servidor local, senha fora de arquivos e log) passou. Restam 13 alertas do npm audit (12 moderados, 1 alto), nenhum critico.
  - Aceite: checklist do Electron ok; nenhuma senha em log; fluxo completo passa; `npm audit` sem criticos; instalador sem dados do usuario
  - Dependencias: todas

### Checkpoint final
- [ ] Todos os criterios de "pronto" do plano atendidos

## Ajustes da 0.1.1 (pedidos em 2026-12-17, feitos em 2026-12-18)

- [x] **T15 Confirmar ao fechar aba** - perguntar antes de encerrar uma sessao conectada
  - Feito em 2026-12-18: botao, botao do meio e Ctrl+Shift+W perguntam; Cancelar e Esc devolvem o foco ao terminal. e2e no app real contra servidor local. `docs/GUIA.md` atualizado. Falta gerar o instalador (depois da T17).
  - Aceite: botao da aba, botao do meio e Ctrl+Shift+W perguntam, com foco no Cancelar; aba encerrada ou com falha fecha direto
- [x] **T18 Confirmar ao fechar a janela** (antes da T16) - perguntar se houver sessao conectada
  - Feito em 2026-12-18: dialogo do Windows com Cancelar como padrao; sem sessao viva fecha direto. Testado no app real.
- [x] **T16 Reconectar** - botao na aba quando a sessao cair ou encerrar
  - Aceite: reconecta na mesma aba; usa a senha salva ou pede de novo; a conferencia da chave do servidor continua valendo
  - Feito em 2026-12-18: botao no aviso da aba; mesma aba e historico preservado; conexao salva usa a senha guardada, as demais abrem o dialogo preenchido (sem senha). e2e no app real contra servidor local.
- [x] **T17 Ajuda no app** - item "Ajuda" na barra de baixo, ao lado de "Sobre"
  - Aceite: mostra atalhos e o essencial do `docs/GUIA.md`, funcionando sem internet
  - Feito em 2026-12-18: botao "Ajuda" na barra de baixo; conferido no app real. Versao 0.1.1 e instalador gerado.
- Depois das tres: atualizar `docs/GUIA.md` e `docs/TECNICO.md` (hoje dizem que a aba fecha sem confirmar e que nao ha reconectar), rodar os testes e gerar o instalador de novo.
- **Versao (decisao do usuario, 2026-12-18):** so depois de terminar tudo acima, subir para **0.1.1**. A proxima versao "nova" (0.2.0) fica para quando houver **SFTP e SCP**.

## Ajustes da 0.1.2 (pedidos e feitos em 2026-12-18)

- [x] **T19 Prazo do agente** - 10 s por agente; antes, um Pageant mudo deixava "Conectando…" para sempre
- [x] **T20 Botao na conexao rapida** - seta "Conectar (Enter)" quando ha texto
- [x] **T21 Busca** - X e Esc limpam; com um so resultado, Enter conecta
- Testes do usuario na 0.1.1: instalacao por cima, confirmacoes e Reconectar (VPN) ok; backup restaurado no notebook (conexao por Pageant, sem senhas). Falta: chave privada em servidor real e restaurar backup com senhas.

## Ajustes da 0.1.3 (2026-12-18)

- [x] **T22 Atualizar o Electron** - 45.8.1 para 45.8.2; guia e documentacao tecnica explicam o SHA-256. Os 26 alertas do Dependabot ficam: sao so do `electron-builder`.

## Sugestoes de uso real (a fazer)

- [x] **T23 "Salvar e conectar"** - botao principal no dialogo de nova conexao. Hoje "Conectar" abre a sessao sem salvar, e depois nao ha como salvar; a conexao nao aparece na lista.

- [x] **T24 Botoes quebrando em duas linhas** - no tema Lilas, "Só conectar" e "Salvar e conectar" quebram na janela de nova conexao. Corrigido: sem quebra de linha nos botoes e janela de 480 px; conferido nos quatro temas. Saiu na 0.1.5.

- [x] **T25 Idioma ingles** - opcao de idioma em Preferencias (portugues e ingles): telas, mensagens de erro, dialogos do Windows, Ajuda, e depois guia e README. Sugestao: fazer a base antes do SFTP, para as telas novas ja nascerem nos dois idiomas. **E o proximo passo** (decidido em 2026-12-18): planejar antes do SFTP, so o plano primeiro, em tarefas pequenas para uma ou duas por dia. Padrao na instalacao nova: `pt-BR`; `README.md` principal em `pt-BR` + `README.en.md` em ingles.
  - [x] **T25.1 Modulo de i18n em `src/shared/`** - `Locale = 'pt-BR' | 'en'` (padrao `'pt-BR'`), `t(locale, key, params?)` com interpolacao (`{name}`) e pluralizacao (`one`/`other`), mais teste garantindo paridade de chaves e placeholders entre `pt-BR` e `en`
  - [x] **T25.2 Preferencia de idioma e sincronizacao com o `main`** - campo `language` em `Preferences`, seletor em `PreferencesDialog` e canal IPC para sincronizar o idioma ativo com o `main`
  - [x] **T25.3 Erros de SSH, agente e prompts (`src/main/ssh/`)** - traduzir `errors.ts`, `auth.ts`, `agent.ts`, `known-hosts.ts`, `prompter.ts` e `ssh-session.ts` + testes nos dois idiomas
  - [x] **T25.4 Dialogos do Windows, menu e armazenamento (`src/main/`)** - traduzir `quit-guard.ts`, menu/seletores em `index.ts` e `backup-flow.ts`, e mensagens de `service.ts`, `store.ts`, `vault.ts` e `backup.ts`
  - [x] **T25.5 Navegacao principal (`renderer`)** - traduzir `Sidebar`, `TreeItem`, `Tabs`, `Workspace`, `TerminalView`, `StatusBar`, `connection-form.ts`, `sessions.ts` e `shortcuts.ts`
  - [x] **T25.6 Dialogos (`renderer`)** - traduzir `ConnectDialog`, `FolderDialog`, `FolderSelect`, `OrganizeDialogs`, `ContextMenu`, `BackupDialog` e `PreferencesDialog` (conferindo largura dos botoes em ingles)
  - [x] **T25.7 Ajuda e Sobre no app** - traduzir `HelpDialog.tsx` e `AboutDialog.tsx`
  - [x] **T25.8 Documentacao em ingles** - criar `README.en.md` e guia em ingles em `docs/` mantendo `README.md` principal em `pt-BR`
  - [x] **T25.9 Conferencia final** - `npm test`, `npm run typecheck`, `npm run lint` e revisao visual em claro e escuro nos dois idiomas

## Depois da 1.0 (adiado): SFTP e SCP

> Decisao do usuario: o SFTP fica para depois da versao 1.0, para poupar esforco. Os ids T8 e T9 foram mantidos para nao confundir a conversa. Nada na 1.0 depende deles; a arquitetura ja aceita (o `ssh2` fala SFTP). Reavaliar quando a 1.0 estiver pronta.

- [x] **T8 Servico SFTP e SCP** - SFTP (listar, stat, enviar, baixar, mkdir, renomear, apagar, chmod) e SCP (enviar e baixar via `exec`)
  - Aceite: cada operacao funciona e falha com mensagem clara; SCP funciona mesmo quando o servidor nao tem subsistema SFTP
  - Verificacao: testes contra servidor de teste
  - Dependencias: T3
  - [x] **T8.1 Contrato SFTP/SCP, IPC e i18n** - tipos em `src/shared/sftp.ts`, canais em `src/shared/ipc.ts`, mensagens `pt-BR`/`en` em `src/shared/i18n.ts` e teste de contrato
  - [x] **T8.2 Subsistema SFTP e SCP no servidor de teste** - suporte opcional `sftpRoot` (SFTP e `exec` `scp -t`/`-f`) em `tests/helpers/ssh-server.ts` sobre pasta temporaria
  - [x] **T8.3 Servico SFTP basico** - `src/main/ssh/sftp-service.ts` acoplado a `SshSession` (abertura lazy, `list`, `stat`, `mkdir`, `rename`, `delete`, `chmod` e erros traduzidos) + testes de integracao
  - [x] **T8.4 Transferencias SFTP, progresso e cancelamento** - `src/main/ssh/sftp-transfers.ts` com fila, progresso com throttling, cancelamento e limpeza de arquivo parcial + testes
  - [x] **T8.5 Integracao IPC e Preload** - ligar `SessionManager`, handlers em `src/main/index.ts` (incluindo seletores nativos) e `window.feroz.sftp` em `src/preload/index.ts`
  - [x] **T8.6 Servico SCP** - `src/main/ssh/scp-service.ts` via `client.exec('scp -t/-f ...')` na `SshSession` (enviar/baixar arquivo, progresso com throttling, cancelamento e erros traduzidos) + testes contra servidor de teste
    - Cuidado: o caminho vai dentro de um comando no servidor. Escapar/validar nomes de arquivo e ter um teste com nome malicioso (aspas, `;`, `$()`, quebra de linha) que nao pode executar nada; validar tambem o nome que o servidor devolve no download (sem `..` nem separadores).
  - [x] **T8.7 Integracao SCP no IPC/Preload e fallback** - expor `scp` (ou selecao de protocolo `sftp | scp`) em `SessionManager`, `main` e `preload`, com fallback automatico para SCP quando o servidor recusar o subsistema SFTP
- [x] **T9 Painel de arquivos (SFTP e SCP)** - lista/arvore, arrastar e soltar, fila com progresso e cancelamento
  - Aceite: enviar e baixar arquivo grande com progresso e cancelamento (SFTP e SCP)
  - Dependencias: T7, T8
  - [x] **T9.1 Estado e logica pura do painel e da fila** - `src/renderer/src/sftp.ts` (diretorio atual, historico, ordenacao, filtro, selecao, fila com protocolo SFTP/SCP) + testes unitarios
  - [x] **T9.2 Painel acoplado a aba no `Workspace`** - `SftpPanel.tsx` com abrir/fechar na sessao conectada, barra de caminho, subir nivel, atualizar e ocultos
  - [x] **T9.3 Listagem e acoes de arquivo/pasta** - tabela/lista com teclado, nova pasta, renomear, apagar com confirmacao, `chmod`, enviar e baixar
  - [x] **T9.4 Drag-and-drop e fila visual** - arrastar arquivos para enviar e `TransferQueue` com progresso, cancelar e limpar concluidas
  - [x] **T9.5 Suporte a SCP na interface** - indicador de protocolo (SFTP/SCP) na fila, acao direta de enviar/baixar via SCP (para servidores sem SFTP) e aviso claro quando o servidor so aceitar SCP
    - Cuidado: SCP so transfere arquivos, nao lista pastas. Num servidor sem SFTP o painel nao navega; o usuario informa o caminho para enviar ou baixar, e a tela precisa explicar isso.
  - [x] **T9.6 Polimento, i18n, docs e verificacao final** - conferir os 4 temas e `pt-BR`/`en`, atualizar `HelpDialog.tsx`, `docs/GUIA.md` e `docs/TECNICO.md`, e rodar `npm test`, `typecheck` e `lint`

### Checkpoint (apos T8 e T9)
- [x] SFTP e SCP completos no uso real


## Ajustes da 0.2.1 (uso real da 0.2.0)

- [x] Acentos no terminal: o app pede `LC_CTYPE=C.UTF-8` (servidor com locale `C`)
- [x] Barra do painel de arquivos reorganizada: Enviar, Baixar, Nova pasta e SCP
- [x] Menu de contexto no painel: abrir/baixar, renomear, permissoes, copiar caminho, apagar

## Suporte a Linux (planejamento em fases)

> Mesmo repositório e base Electron (`electron-builder.yml`, `src/main`, `src/renderer`), evitando duplicar código e documentação.

- [x] **T25-L Auditoria para Linux (so leitura, 2026-12-19)** - "T25-L" porque T25 ja e o idioma ingles
  - Nativos: excluir do pacote os `.node` opcionais (`cpu-features`, cifra do `ssh2`) e, no Linux, `pagent.exe`
  - T27: checar o backend do `safeStorage`; avisar sobre caminhos de chave do Windows em backup restaurado; backup exportado com permissao 600; avisar de chave com permissao aberta (sem alterar)
  - T28: fontes Linux; testar Ctrl+Shift+V com o menu `editMenu`; comparacao de caminho em `window-options.ts` diferenciando maiusculas
  - T29: secao `linux`, `homepage` e mantenedor do `.deb`; conferir se o AppImage inicia com `--no-sandbox`; AppArmor so se reproduz em Ubuntu 24.04
  - T30: fixar Node 24; corrigir antes o teste de cancelamento em `tests/sftp-transfers.test.ts`, que falha no Linux
  - `npm audit`: 0 em producao; 13 em desenvolvimento (12 moderados, 1 alto em `tar`)
- **Decisoes do usuario (2026-12-19):** sem chaveiro (`basic_text`), nao salvar senhas; `.deb` com e-mail `noreply` do GitHub

### Fase L1: Processo principal no Linux
- [x] **T26 Agente SSH no Linux (`SSH_AUTH_SOCK`)** - adaptar `src/main/ssh/agent.ts` para usar `process.env.SSH_AUTH_SOCK` fora do Windows e ajustar mensagens `ssh.agent.*` (`src/shared/i18n.ts`) para não citar Pageant no Linux + testes
- [x] **T27 Cofre de segredos e diálogos no Linux** - validar `safeStorage` com `libsecret`/KWallet e aviso claro quando indisponível, conferir `quit-guard.ts` e seletores nativos no Linux
  - Feito no codigo (2026-12-20), com testes: sem chaveiro (`basic_text`) nao salva senha e avisa; textos sem citar Windows; avisos de caminho de chave do Windows e de chave com permissao aberta (ao salvar e ao importar; nada e alterado); backup exportado com permissao 600
  - Medido no Linux Mint (Cinnamon): o Electron usa `gnome_libsecret`
  - Conferido no app pelo usuario (2026-12-20): senha salva apos reabrir, confirmacao ao fechar, backup com permissao 600 e importacao. Login por chave (criada no Linux) e por `ssh-agent` tambem confirmados

### Fase L2: Interface, fontes e atalhos
- [x] **T28 Fontes, janela e atalhos no Linux** - incluir fallbacks de fontes Linux (`Ubuntu`, `Cantarell`, `DejaVu Sans Mono`, `Liberation Mono`) em `tokens.css` / `terminal-theme.ts`, revisar `window-options.ts` e validar atalhos (`Ctrl+Shift+C`/`V`) e drag-and-drop no Linux
  - Feito em 2026-12-20 e conferido pelo usuario: no Linux, fontes do sistema (lista propria no terminal) dicas e caixas de escolha com o tema do app; Windows sem mudanca visual. Arrastar, atalhos e colar com o botao do meio ok. Caminho da pagina diferencia maiusculas fora do Windows

### Fase L3: Empacotamento e documentação
- [x] **T29 Empacotamento Linux (`AppImage` e `.deb`)** - configurar seção `linux` em `electron-builder.yml`, adicionar script `dist:linux` em `package.json`, e documentar instalação/SHA-256 no Linux em `docs/GUIA.md`, `docs/GUIDE.en.md` e `docs/TECNICO.md`
  - Feito em 2026-12-20: `npm run dist:linux` gera os dois pacotes; conteudo conferido (so `out`, `package.json` e dependencias de producao); AppImage abriu; guias e TECNICO atualizados
  - Conferido pelo usuario no Linux Mint: `.deb` e AppImage; senha salva, agente e download ok; icone no menu aparece apos reiniciar o Cinnamon

### Checkpoint Linux (após T29)
- [x] Testar `AppImage` e `.deb` em Linux real: login (senha, chave e `ssh-agent`), cofre de senhas, SFTP/SCP e restauração de backup
  - Pelos pacotes: senha salva, agente e SFTP. Em modo dev: chave e backup. SCP tambem ok (2026-12-20)
  - Antes de publicar: subir para 0.3.0 (os pacotes de teste sairam como 0.2.2) e gerar tambem o instalador do Windows

## Ajustes da 0.2.2 (uso real no Linux)

- [x] SFTP lento: 255 MB levavam 6 min no app e 26 s no `scp`. Envio e download agora mantem varios pedidos em paralelo; confirmado no uso real
- [x] Cancelamento feito no primeiro evento `active` nao interrompia a transferencia (teste falhava no Linux)
- [x] Envio por SFTP deixava o arquivo remoto com permissao 666; agora vale o padrao do servidor
- [x] Falha na origem ou recusa do servidor nao apaga nem trunca mais um destino que ja existia
- [x] Gerar e testar o instalador no Windows (ver "Proximo passo: no Windows")

## Proximo passo: no Windows

> Para o Claude na maquina Windows. Escrito no Linux em 2026-12-19. Branch `linux-0.3.0`, versao 0.2.2.

Estado: a correcao das transferencias (`src/main/ssh/sftp-copy.ts` e `sftp-transfers.ts`) passou em `npm test`, `typecheck` e `lint` no Linux. No app em modo dev no Linux, o usuario confirmou download bem mais rapido e um envio que chegou com permissao 664. Nada da 0.2.2 foi testado no Windows.

- [x] `git switch linux-0.3.0`, `git pull`, `npm ci`
- [x] `npm test`, `npm run typecheck`, `npm run lint` (atencao aos testes de transferencia: apagar arquivo parcial aberto falha no Windows)
- [x] `npm run dist` e o usuario instala `dist/feroz-ssh-0.2.2-instalador.exe` por cima
- [x] Usuario testa: login por Pageant (T26 mexeu no agente), download e envio de arquivo grande (velocidade), cancelar no meio sem sobrar arquivo parcial
- [x] Se passar: perguntar antes de levar para o `main` e publicar a release 0.2.2 com o SHA-256 novo
  - Publicada a pedido do usuario em 2026-12-19
  - Depois da publicacao, o usuario confirmou no Windows: login, download, cancelamento, envio e permissoes do arquivo enviado ok
- [x] Lembrar o usuario: arquivos enviados por SFTP em versoes anteriores podem ter ficado com permissao 666 no servidor

Depois, de volta ao Linux: T27, T28 e T29. Login por chave e por `ssh-agent` confirmados no Linux em 2026-12-20.


## Publicar a 0.3.0

> Para o Claude na maquina Windows. Escrito no Linux em 2026-12-20. Branch `linux-0.3.0`.

A 0.3.0 traz o suporte a Linux (T26 a T29), testado pelo usuario no Linux Mint. No Windows, mudou codigo compartilhado (cofre de senhas, backup, avisos ao salvar, dialogos): nada da 0.3.0 foi testado no Windows.

**No Windows:**

- [x] `git fetch`, `git switch linux-0.3.0`, `git pull`, `npm ci`
- [x] `npm test`, `npm run typecheck`, `npm run lint`
- [x] `npm run dist` e o usuario instala `dist/feroz-ssh-0.3.0-instalador.exe` por cima
- [x] Usuario testa: senhas ja salvas continuam abrindo, login por Pageant, SFTP, backup (exportar e importar), fontes e listas como antes
- [x] Se passar: perguntar antes de levar para o `main`, criar a tag `v0.3.0` e a release com o instalador e o SHA-256

**Depois, de volta ao Linux:**

- [x] `git switch main`, `git pull`; se algum arquivo do app mudou no Windows, gerar os pacotes de novo (`npm run dist:linux`)
- [x] `gh release upload v0.3.0 dist/feroz-ssh-0.3.0-linux-*.AppImage dist/feroz-ssh-0.3.0-linux-*.deb` e acrescentar os `sha256sum` nas notas da release
  - Feito em 2026-12-20: pacotes e `.sha256` anexados a release; nao precisaram ser gerados de novo (so o `todo.md` mudou desde o build)

Depois da 0.3.0: T27b (`safeStorage` assincrono).

## Publicar a 0.3.1

> Para o Claude na maquina Windows. Escrito no Linux em 2026-12-22. Branch `correcao-0.3.1`.

Defeito: no MikroTik (`SSH-2.0-ROSSSH`), a sessao caia cerca de 60 s depois de conectar, com "Nao foi possivel conectar ao servidor". O RouterOS responde ao keepalive com `UNIMPLEMENTED`, que o `ssh2` ignora, e a contagem terminava em `Keepalive timeout`. O `ssh` do sistema nao caia.

Correcao: `src/main/ssh/ssh-session.ts` conta o `UNIMPLEMENTED` como sinal de vida (usa o `_resetKA`, interno do `ssh2`). Testes em `tests/ssh-session.test.ts`, com a opcao `keepaliveReply` em `tests/helpers/ssh-server.ts`.

Estado no Linux: `npm test`, `typecheck` e `lint` passaram; no app em modo dev, o usuario confirmou que o MikroTik nao caiu mais. Nada da 0.3.1 foi testado no Windows.

A versao ja e 0.3.1 no `package.json`. Os pacotes do Linux (`.deb` e `AppImage`) ja foram gerados no computador Linux, em `dist/`, a partir do commit `25aae4c`; o pacote instalado em si ainda nao foi testado. Falta o instalador do Windows, que sera gerado no notebook, e a publicacao.

Alertas do Dependabot (`tar` e `minimatch`, so ferramentas de desenvolvimento): o usuario decidiu em 2026-12-22 deixar como esta. Nao rodar `npm audit fix --force` nem adicionar `overrides`.

**No Windows:**

- [x] `git fetch`, `git switch correcao-0.3.1`, `git pull`, `npm ci` (se o `npm run dev` falhar com `Electron uninstall`, rodar `npx install-electron`)
- [x] `npm test`, `npm run typecheck`, `npm run lint`
- [x] `npm run dist` e o usuario instala `dist/feroz-ssh-0.3.1-instalador.exe` por cima
- [x] Usuario testa: MikroTik conectado por uns 3 minutos sem cair; um servidor Linux continua normal
- [x] Se passar: atualizar a versao citada em `README.md`, `README.en.md` e nos guias; perguntar antes de levar para o `main`, criar a tag `v0.3.1` e a release com o instalador e o SHA-256

**Depois, de volta ao Linux:**

- [x] `git switch main`, `git pull`; anexar `feroz-ssh-0.3.1-linux-*` e os `.sha256` a release `v0.3.1` (gerar de novo com `npm run dist:linux` se algum arquivo do app mudou no Windows)
  - Feito em 2026-12-22: pacotes e `.sha256` anexados a release, SHA-256 nas notas; nao precisaram ser gerados de novo (desde o build so mudaram documentos)
  - O pacote `.deb` foi instalado e testado pelo usuario no Linux
  - As quedas com "A conexao foi interrompida pelo servidor" vistas no mesmo dia nao eram do app: dois aparelhos usavam a mesma chave e o mesmo IP na VPN

## Publicar a 0.3.2

> Para o Claude na maquina Windows. Escrito no Linux em 2026-12-23. Branch `t32-ppk-v3`.

A 0.3.2 traz a T32: o login por chave agora le `.ppk` versao 3 do PuTTY (e Ed25519/ECDSA na versao 2). Arquivo novo `src/main/ssh/ppk.ts`, chamado em `auth.ts`, e dependencia nova `hash-wasm` (Argon2), porque o `crypto` do Electron nao tem. Detalhes em `docs/TECNICO.md`, secao "Chaves .ppk".

Estado no Linux: `npm test`, `typecheck` e `lint` passaram; no app em modo dev, o usuario conectou com a propria chave. Nada da 0.3.2 foi testado no Windows, e os pacotes instalados do Linux tambem nao.

A versao ja e 0.3.2 no `package.json`. Os pacotes do Linux (`.deb` e `AppImage`) ja foram gerados no computador Linux, em `dist/`.

**No Windows:**

- [x] `git fetch`, `git switch t32-ppk-v3`, `git pull`, `npm ci` (se o `npm run dev` falhar com `Electron uninstall`, rodar `npx install-electron`)
- [x] `npm test`, `npm run typecheck`, `npm run lint`
- [x] `npm run dist` e o usuario instala `dist/feroz-ssh-0.3.2-instalador.exe` por cima
- [x] Usuario testa: metodo **Chave** apontando o `.ppk` (sem usar o Pageant); login por Pageant e senha salva continuam funcionando
- [x] Se passar: atualizar a versao citada em `README.md`, `README.en.md` e nos guias; perguntar antes de levar para o `main`, criar a tag `v0.3.2` e a release com o instalador e o SHA-256

**Depois, de volta ao Linux:**

- [x] `git switch main`, `git pull`; anexar `feroz-ssh-0.3.2-linux-*` e os `.sha256` a release `v0.3.2` (gerar de novo com `npm run dist:linux` se algum arquivo do app mudou no Windows)
- [x] O usuario instala o `.deb` e testa o login com o `.ppk`
  - Feito em 2026-12-23: pacotes e `.sha256` anexados a release, SHA-256 nas notas (sem gerar de novo: desde o build so mudaram documentos); o usuario instalou o `.deb` e o login com o `.ppk` funcionou

## Melhorias ja feitas (Windows e Linux)

- [x] **T32 Ler chave `.ppk` atual do PuTTY** - suporte a versao 3 (hoje so versao 2, RSA ou DSA)
  - Feito no codigo (2026-12-23), branch `t32-ppk-v3`: `src/main/ssh/ppk.ts` le v3 (RSA, Ed25519, ECDSA; Argon2 via `hash-wasm`) e tambem Ed25519/ECDSA em v2; testes com chaves do `puttygen` 0.83
  - DSA nao autentica dentro do Electron (BoringSSL), com ou sem `.ppk`
  - Conferido pelo usuario no Linux em 2026-12-23 (modo dev), conectando com a propria chave. Testado pelo usuario no Windows em 2026-12-23, com o instalador 0.3.2 (chave `.ppk`, Pageant e senha salva). Release `v0.3.2` publicada com o instalador do Windows; faltam os pacotes do Linux (ver "Publicar a 0.3.2")
- [x] **T33 Avisar quando houver versao nova** - link para a release e opcao de desligar (seria o primeiro acesso do app a internet alem dos servidores do usuario)
  - Feito no codigo (2026-12-23), branch `t33-aviso-versao`: consulta a release mais recente ao abrir; botao na barra de baixo abre a pagina; opcao em Preferencias (ligada por padrao). Testes, typecheck e lint passam; conferido no app em modo producao no Linux, fingindo ser a 0.3.1
  - Conferido pelo usuario no Linux em 2026-12-23: aviso, clique que abre a pagina da release, desligar e religar. Testado pelo usuario no Windows em 2026-12-23 (modo dev, fingindo ser a 0.3.1)

## Testar a T33 no Windows

> Para o Claude na maquina Windows. Escrito no Linux em 2026-12-23. Branch `t33-aviso-versao`. Nao e uma release: a versao continua 0.3.2.

- [x] `git fetch`, `git switch t33-aviso-versao`, `git pull`, `npm ci` (se o `npm run dev` falhar com `Electron uninstall`, rodar `npx install-electron`)
- [x] `npm test`, `npm run typecheck`, `npm run lint`
- [x] Para o aviso aparecer, trocar **so localmente** a versao do `package.json` para 0.3.1, rodar `npm run dev` e depois desfazer com `git restore package.json` (nao fazer commit da troca)
- [x] Usuario testa: aparece "Versao 0.3.2 disponivel"; o clique abre a release no navegador; desligar e religar em Preferencias
- [x] Se passar: marcar aqui, fazer commit e push, e perguntar antes de levar para o `main`

## Publicar a 0.3.3

> Para o Claude na maquina Linux. Escrito no Windows em 2026-12-23. Tudo ja esta no `main`; a tag `v0.3.3` e a release estao publicadas so com o instalador do Windows. Traz a T33 (aviso de versao nova). Versao, READMEs e guias ja atualizados.

- [x] `npm test`, `npm run typecheck`, `npm run lint`, `npm run dist` no Windows
- [x] Usuario instala `dist/feroz-ssh-0.3.3-instalador.exe` por cima e testa
- [x] Se passar: perguntar antes de levar para o `main`, criar a tag `v0.3.3` e a release com o instalador e o SHA-256
- [x] `git switch main`, `git pull`, `npm ci`, `npm run dist:linux`
- [x] Gerar o `.sha256` de cada pacote (se o build nao gerar), no mesmo formato das releases anteriores, e anexar `feroz-ssh-0.3.3-linux-*` com `gh release upload v0.3.3`
- [x] Acrescentar os SHA-256 do Linux nas notas da release, no mesmo formato da `v0.3.2` (`gh release view v0.3.2`), sem apagar o do Windows
- [x] Usuario instala o `.deb` e testa
- [x] Marcar aqui, fazer commit e push
  - Feito em 2026-12-23: pacotes e `.sha256` anexados a release, SHA-256 nas notas; o usuario instalou o `.deb` no Linux e confirmou que esta tudo ok

## T34: trocar a autenticacao sem passar pelo Editar (pedido em 2026-12-23)

- [x] **T34 Cancelar sem fechar e lembrar o metodo** - branch `t34-cancelar-e-metodo`
  - "Cancelar", X e Esc durante "Conectando..." interrompem so a tentativa; a janela fica aberta, e um segundo Cancelar fecha
  - Ao trocar o metodo numa conexao salva, opcao "Usar este metodo das proximas vezes" (desmarcada), que grava so se a conexao der certo
  - Testar no Linux e no Windows
  - Feito no codigo (2026-12-23): testes, typecheck e lint passam; conferido no app em modo producao no Linux com servidor local (cancelar, fechar no segundo, trocar de agente para senha e gravar)
  - Conferido pelo usuario no Linux em 2026-12-23: cancelar (nao fecha no primeiro) e lembrar o metodo
  - Testado pelo usuario no Windows em 2026-12-23 (modo dev)

## Testar a T34 no Windows

> Para o Claude na maquina Windows. Escrito no Linux em 2026-12-23. Branch `t34-cancelar-e-metodo`. Nao e uma release: a versao continua 0.3.3.

- [x] `git fetch`, `git switch t34-cancelar-e-metodo`, `git pull`, `npm ci`
- [x] `npm test`, `npm run typecheck`, `npm run lint`
- [x] `npm run dev` (fechar antes o feroz-ssh instalado) e o usuario testa numa conexao salva:
  - com o Pageant fechado ou um servidor que nao responde, "Cancelar" durante "Conectando..." mantem a janela aberta; o segundo fecha
  - trocar o metodo, marcar "Usar este metodo das proximas vezes", conectar e conferir que o proximo duplo clique ja usa o novo
- [x] Se passar: marcar aqui, fazer commit e push, e perguntar antes de levar para o `main`

## Publicar a 0.3.4

> Para o Claude na maquina Linux. Escrito no Windows em 2026-12-23. Tudo ja esta no `main`; a tag `v0.3.4` e a release estao publicadas so com o instalador do Windows. Traz a T34 (cancelar sem fechar e lembrar o metodo). Versao, READMEs e guias ja atualizados.

- [x] `npm test`, `npm run typecheck`, `npm run lint`, `npm run dist` no Windows (instalador publicado a pedido do usuario, sem teste do pacote instalado; a T34 foi testada em modo dev)
- [x] `git switch main`, `git pull`, `npm ci`, `npm run dist:linux`
- [x] Gerar o `.sha256` de cada pacote (se o build nao gerar), no mesmo formato das releases anteriores, e anexar `feroz-ssh-0.3.4-linux-*` com `gh release upload v0.3.4`
- [x] Acrescentar os SHA-256 do Linux nas notas da release, no mesmo formato da `v0.3.2` (`gh release view v0.3.2`), sem apagar o do Windows
- [x] Usuario instala o `.deb` e testa
- [x] Marcar aqui, fazer commit e push
  - Feito em 2026-12-23: pacotes e `.sha256` anexados a release, SHA-256 nas notas; o usuario instalou o `.deb` no Linux e confirmou que esta tudo ok

## Fila de melhorias (do mais rapido ao mais trabalhoso, 2026-12-23)

> Lista unica das tarefas em aberto, ordenada por esforco estimado. Windows e Linux.

- [x] 1. **T35 Limpar o erro ao trocar de metodo** (minimo) - na janela de conexao, ao escolher Senha, Chave ou Agente, o erro da tentativa anterior some. Feita em 2026-12-25 (branch `t35-limpar-erro`), conferida no app; o aviso de chave do servidor alterada continua na tela
- [x] 2. **T36 Duplicar conexao** (pequeno) - item no menu de contexto que abre uma copia para editar. Feita em 2026-12-25 (branch `t36-duplicar-conexao`), conferida no app no Linux; a senha salva vai junto so se servidor, porta, usuario e metodo (e arquivo de chave) continuarem iguais
- [x] 3. **T37 Buscar no terminal** (pequeno) - `Ctrl+Shift+F`, proxima e anterior, `Esc` fecha. Feita em 2026-12-25 (branch `t37-buscar-no-terminal`), conferida no app no Linux; `Enter` sobe, `Shift+Enter` desce; tambem no botao direito do terminal
- [ ] 4. **T31 Importacao de backup com selecao** - hoje as conexoes do backup se somam as salvas sem escolha
  - Cada conexao da previa tem caixa de marcacao, com "marcar todas" e "desmarcar todas"; nada e apagado
  - Novas e as que atualizam uma existente vem marcadas; as que parecem repetidas (mesmo servidor, porta e usuario, outro identificador) vem desmarcadas, com aviso
  - Criar so as pastas necessarias para as conexoes marcadas
  - Mostrar quais trazem senha; avisar quando a atualizacao mudar servidor, usuario ou metodo (a senha salva e descartada)
  - Botao com a contagem ("Importar 3 conexoes") e resumo no final (adicionadas, atualizadas, ignoradas)
  - Textos em `pt-BR` e `en`; testes
- [ ] 5. **T38 Reconectar sozinho** (medio) - opcao, desligada por padrao, para quando a sessao cair; nunca depois de `exit` ou de fechar a aba; com limite de tentativas
- [ ] 6. **T27b Trocar `safeStorage` sincrono pelo assincrono** (funcoes obsoletas) - separado da T27 porque torna o cofre assincrono e mexe nas senhas ja salvas no Windows; testar nos dois sistemas
  - Nao e urgente (hoje so gera avisos no modo dev), mas **conferir antes de subir a versao principal do Electron** (atual: 45): se as funcoes sincronas tiverem sido removidas, o app deixa de salvar e ler senhas
- [ ] 7. **T39 Tuneis SSH** (grande) - redirecionar portas locais pela conexao; planejar antes de implementar
- [x] 8. **T41 Destaques da busca por cima das janelas** (minimo) - **feita em 2026-12-30 (branch `t41-destaques-busca`, so local): `isolation: isolate` no terminal e `z-index` no fundo do dialogo; conferida no app em 2026-12-30 (claro e escuro; dialogos, menu de contexto e barra de busca ok; no main o defeito aparecia)** - com a busca do terminal aberta, os destaques aparecem sobre os dialogos (ex.: confirmar ao fechar a aba). So visual; presente na 0.4.0. Achado em 2026-12-25; pode sair numa 0.4.1 ou junto com a T31
- [x] 9. **T42 Capturas de tela no README** (pequeno) - feita em 2026-12-30 (branch `t42-capturas`, ja junto no `main` local): `docs/img/principal-pt-BR.png` (no `README.md`) e `docs/img/principal-en.png` (no `README.en.md`), tema Ambar claro no Linux, app aberto com pasta de dados isolada e servidor SSH de demonstracao local (usuario `demo`, hosts `192.0.2.x`, `198.51.100.x` e `example.com`). Conferidas uma a uma: sem usuario, host, caminho ou arquivo reais. Falta: captura no Windows e no tema escuro, se quiser
- [x] 10. **T43 Envio por SCP** (pequeno; **prioridade** entre os itens novos) - **feita em 2026-12-30 (branch `t43-scp-envio`, so local): espera o `drain`, progresso conta o que o canal aceitou, `rm -f` do parcial com aviso se falhar; testes escritos antes e confirmados falhando no codigo antigo; conferida pelo usuario no app em 2026-12-30: barra de progresso certa e parcial removido ao cancelar; contra OpenSSH real (200 MB) tambem ok; falta so o Windows e a memoria em link lento; limitacao conhecida: ao cancelar, o aviso de parcial nao apagado nao aparece (`runScpJob` emite `cancelled` sem texto), decidir se vale mostrar** - achado em analise critica, conferido so no codigo em 2026-12-29
  - `scp-service.ts` chama `stream.write()` sem esperar a rede: em arquivo grande e link lento a memoria cresce; usar `pipe` ou pausar ate o `drain`, com teste que reproduza antes
  - O progresso conta o que foi lido do disco, nao o enviado: a barra deve chegar perto de 100% cedo (conferir ao corrigir)
  - Envio cancelado ou com falha deixa o arquivo parcial no servidor: tentar apagar e, se nao der, avisar que ficou incompleto (nem todo aparelho so com SCP aceita `rm`)
  - Testar no Linux e no Windows
- [x] 11. **T44 Textos e documentacao** (minimo) - feita em 2026-12-30 (branch `t44-textos`): as duas mensagens passaram para o i18n (`connections.loadFailed` e `connections.saveFailed`, pt-BR e en) e o `TECNICO.md` foi corrigido; testes, typecheck e lint ok
  - `App.tsx`: "Nao foi possivel ler as conexoes salvas" e "Nao foi possivel gravar" estao fixas em portugues; passar para o i18n
  - (corrigido) `docs/TECNICO.md` dizia que nao havia SFTP nem SCP, que o login por chave nao fora testado em servidor real e tratava a 0.2.0 como futura

### Branches locais de 2026-12-30 (nada publicado, exceto `t44-textos`, que ja foi para o GitHub)

Todos partem do `main` em `44f989d`. Cada um tem seus proprios commits de codigo e do `todo.md`; o branch `docs-t41-t43-t44` junta os quatro (`t44-textos`, `t41-destaques-busca`, `t43-scp-envio`, `t42-capturas-readme`, so a nota; as imagens vieram depois no `t42-capturas`, ja junto no `main` local) e acrescenta a documentacao (TECNICO, GUIA, GUIDE, Ajuda do app em pt-BR/en, `plan.md`). Para publicar, basta juntar so o `docs-t41-t43-t44` no `main` (o merge ja foi feito sem conflito pendente).

- Conferido no app no Linux: T41 (claro e escuro; dialogos, menu de contexto e barra de busca) e T43 (barra de progresso e cancelamento com parcial removido, pelo usuario; contra OpenSSH real com 200 MB tambem)
- Pendente: T43 no Windows e com link lento (memoria); T44 so provavel se a leitura/gravacao das conexoes falhar; T42 feita (capturas no Linux, claro; falta Windows e tema escuro, se quiser)
- Nao mudou a versao do `package.json` (continua 0.4.0)

## Testar no Windows (T41, T43, T44)

> Escrito no Linux em 2026-12-30. O branch `teste-windows` do GitHub tem tudo da `main` local (T41 a T44 e a documentacao); a `main` do GitHub ainda nao recebeu nada disso. No Windows: `git fetch origin`, `git switch teste-windows`, `npm ci`, `npm run dev`.

- [x] **T43 (SCP):** botao **SCP** do painel Arquivos, informar o caminho remoto completo do arquivo e **Enviar via SCP** com um arquivo grande. Conferir: a barra acompanha a rede; a fila mostra **SCP**; cancelar no meio e conferir no servidor que o parcial sumiu (`ls -l`); a memoria do app nao cresce com o tamanho do arquivo
- [x] **T41 (busca):** `Ctrl+Shift+F`, procurar algo com varios resultados e fechar a aba (ou abrir **Nova conexao**): os destaques nao podem aparecer por cima do dialogo; menu do botao direito e barra de busca normais; nos temas claro e escuro
- [x] **T44 (textos):** abrir em portugues e em ingles e ver que nada quebrou; as duas mensagens novas so aparecem se a leitura ou a gravacao das conexoes falhar
  - Feito em 2026-12-30: testado pelo usuario no Windows com `npm run dev` ("deu certo"); antes, `npm test` (475 passaram, 3 pulados), typecheck e lint sem falhas
- [x] Se tudo passar: avisar, e so entao enviar a `main` ao GitHub (sem tag e sem mudar a versao, a menos que seja para a 0.4.1)
  - Feito em 2026-12-30: o usuario pediu o envio junto com a release 0.4.1 (abaixo)

## Publicar a 0.4.1

> Preparada no Windows em 2026-12-30. Traz a T41 (destaques da busca abaixo dos dialogos), a T43 (envio por SCP) e a T44 (textos no i18n). Versao, READMEs e guias ja atualizados.

- [x] No Windows: `npm run dist`, tag `v0.4.1` e release com o instalador e o SHA-256
  - Feito em 2026-12-30: https://github.com/frozelio/feroz-ssh/releases/tag/v0.4.1. O app gerado abriu em `dist/win-unpacked`; o instalador nao foi instalado
- [x] No Linux: `git switch main`, `git pull`, `npm ci`, `npm run dist:linux`, gerar os `.sha256`, anexar `feroz-ssh-0.4.1-linux-*` com `gh release upload v0.4.1` e acrescentar os SHA-256 do Linux nas notas, sem apagar o do Windows
  - Feito em 2026-12-30: `.deb` e AppImage da 0.4.1 e os `.sha256` anexados a release, SHA-256 do Linux nas notas (Windows mantido). Os pacotes nao foram abertos antes do envio; o app foi testado em modo dev (Linux e Windows)

Cortada em 2026-12-25: **T40 Conectar atraves de outro servidor (bastion)** - o usuario nao ve necessidade.

## Publicar a 0.4.0

> Preparada no Linux em 2026-12-25. Tudo ja esta no `main`; ainda **sem tag e sem release**. Traz a T35 (erro some ao trocar de metodo), a T36 (duplicar conexao) e a T37 (buscar no terminal). So a versao do `package.json` mudou: os READMEs e guias ainda dizem 0.3.4.

- [x] Usuario testa no Linux com o `.deb` ou o AppImage de `dist/` (2026-12-25: tudo ok)
- [x] No Windows: `git pull`, `npm ci`, `npm run dist` e usuario testa (principalmente `Ctrl+Shift+F` e duplicar conexao com senha salva)
- [x] Se passar: perguntar antes de atualizar a versao nos READMEs e guias, criar a tag `v0.4.0` e a release com os pacotes e os SHA-256

**Depois, de volta ao Linux** (escrito no Windows em 2026-12-25; a tag `v0.4.0` e a release estao publicadas so com o instalador do Windows):

- [x] `git switch main`, `git pull`. Os pacotes ja testados em `dist/` podem ser anexados sem gerar de novo (desde a versao 0.4.0 so mudaram documentos); se nao estiverem mais la, `npm ci` e `npm run dist:linux`
- [x] Gerar o `.sha256` de cada pacote (se nao houver), no mesmo formato das releases anteriores, e anexar `feroz-ssh-0.4.0-linux-*` com `gh release upload v0.4.0`
- [x] Acrescentar os SHA-256 do Linux nas notas da release, no mesmo formato da `v0.3.4` (`gh release view v0.3.4`), sem apagar o do Windows
- [x] Marcar aqui, fazer commit e push
  - Feito em 2026-12-25: pacotes testados pelo usuario e `.sha256` anexados a release, SHA-256 nas notas
