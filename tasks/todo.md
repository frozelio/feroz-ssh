# feroz-ssh: lista de tarefas

Versao atual: **0.4.2** (Windows e Linux). Plano e decisoes: `plan.md`. Tarefas concluidas, testes e publicacoes anteriores: `historico.md`.
Marque `[x]` ao concluir (testes verdes + resultado visivel).

## Para a proxima versao (ja no `main`, ainda nao publicado)

Ao publicar, incluir nas notas da release e esvaziar esta lista.

- **T46** (`27885f8`, 2027-01-01): limite de 8 KiB no que o servidor SCP manda antes dos dados, no envio e no download. Conferido no app no Linux; rodar `npm test` no Windows
  - Nota (pt): O app agora encerra a transferencia SCP se o servidor mandar um cabecalho ou mensagem grande demais, em vez de consumir memoria sem limite
  - Nota (en): The app now aborts an SCP transfer if the server sends an oversized header or message, instead of using memory without limit

## Em aberto (do mais rapido ao mais trabalhoso)

- [x] **T45 Nao perder arquivos ao transferir** (prioridade: primeiro desta lista; analise de seguranca de 2026-12-31, visto no codigo, ainda nao reproduzido)
  - Comecar por testes que reproduzam, em SFTP e SCP, envio e download
  - Envio por botao ou arrastar sobrescreve o arquivo remoto sem perguntar: pedir confirmacao
  - Cancelamento ou erro apaga o destino mesmo que ja existisse (remoto no envio, local no download): gravar em `.part` e renomear no final
  - No SFTP, a troca com substituicao depende do servidor (`posix-rename@openssh.com`): prever os que nao aceitam
  - Onde: `sftp-transfers.ts`, `scp-service.ts`, `SftpPanel.tsx`; textos em `pt-BR` e `en`
  - Andamento (2027-01-01, branch `fix/t45-nao-perder-arquivos`): codigo e testes prontos no Linux. Testado pelo usuario no Windows em 2027-01-01 (testes e app, com o instalador 0.4.2). Release `v0.4.2` publicada com o instalador do Windows.
  - [x] No Linux: pacotes anexados a release `v0.4.2` e `.deb` instalado pelo usuario em 2027-01-01
  - Servidor sem shell, so com SCP: o envio continua direto no destino (com confirmacao), porque nao ha como renomear
- [x] **T46 Limitar o cabecalho SCP** (rapido) - no download, um servidor malicioso pode mandar um cabecalho sem fim e consumir memoria (`scp-service.ts`); testar
  - Andamento (2027-01-01, branch `fix/t46-limite-cabecalho-scp`): limite de 8 KiB no envio e no download, com testes. Conferido pelo usuario no app (Linux) em 2027-01-01. Vai na proxima versao
- [ ] **T31 Importacao de backup com selecao** - hoje as conexoes do backup se somam as salvas sem escolha
  - Cada conexao da previa tem caixa de marcacao, com "marcar todas" e "desmarcar todas"; nada e apagado
  - Novas e as que atualizam uma existente vem marcadas; as que parecem repetidas (mesmo servidor, porta e usuario, outro identificador) vem desmarcadas, com aviso
  - Criar so as pastas necessarias para as conexoes marcadas
  - Mostrar quais trazem senha; avisar quando a atualizacao mudar servidor, usuario ou metodo (a senha salva e descartada)
  - Botao com a contagem ("Importar 3 conexoes") e resumo no final (adicionadas, atualizadas, ignoradas)
  - Textos em `pt-BR` e `en`; testes
- [ ] **T38 Reconectar sozinho** (medio) - opcao, desligada por padrao, para quando a sessao cair; nunca depois de `exit` ou de fechar a aba; com limite de tentativas (numero e intervalo a definir)
- [ ] **T27b Trocar `safeStorage` sincrono pelo assincrono** (funcoes obsoletas) - torna o cofre assincrono e mexe nas senhas ja salvas no Windows; testar nos dois sistemas
  - Nao e urgente (hoje so gera avisos no modo dev), mas **conferir antes de subir a versao principal do Electron** (atual: 45): se as funcoes sincronas tiverem sido removidas, o app deixa de salvar e ler senhas
- [ ] **T39 Tuneis SSH** (grande) - redirecionar portas locais pela conexao; planejar antes de implementar

## A decidir

- [ ] **T43: aviso de parcial ao cancelar** - no envio por SCP cancelado, se o arquivo parcial nao puder ser apagado do servidor, o aviso nao aparece (`runScpJob` emite `cancelled` sem texto). Decidir se vale mostrar
- [ ] **T47: assinatura do instalador e `asar`** - sem assinatura configurada e com `asar: false`, outro programa do mesmo usuario pode alterar o codigo instalado. `asar` esta desligado por causa do `pagent.exe` (ver `electron-builder.yml`); avaliar se vale o trabalho
- [ ] **Alerta `tar` (alto, so ferramenta de build)** - em 2026-12-31 o `npm audit fix` (sem `--force`) oferecia correcao; a decisao de 2026-12-22 foi deixar os alertas de desenvolvimento como estao. Em 2026-12-31: nao fazer agora
- [ ] **T30** - so aparece na auditoria do Linux ("fixar Node 24"), sem item proprio. Decidir se entra na fila ou se e cortada

## Conferencias do usuario

Testes confirmados pelo usuario em 2026-12-31.

- [x] **Checkpoint 2** (apos T7): uso diario basico funciona (salvar, organizar, abrir varias abas)
- [x] **Checkpoint final**: todos os criterios de "pronto" do plano atendidos
- [x] **T43:** envio por SCP em link lento, observando a memoria do app
- [x] **T42:** capturas de tela nos READMEs (as atuais bastam)

## Cortadas

- **T10 Parser do confCons.xml** e **T11 UI de importacao** (2026-12-17): poucas conexoes, cadastradas a mao
- **T11c Importar do `~/.ssh/config`** (2026-12-17): o usuario nao quer importar
- **T40 Conectar atraves de outro servidor (bastion)** (2026-12-25): sem necessidade

## Como publicar uma versao

1. Subir a versao (`npm version <n> --no-git-tag-version`) e atualizar a versao citada em `README.md`, `README.en.md`, `docs/GUIA.md` e `docs/GUIDE.en.md`.
2. `npm ci`, `npm test`, `npm run typecheck`, `npm run lint`.
3. No Windows: `npm run dist`; o usuario instala por cima e testa.
4. Perguntar antes de levar para o `main`, criar a tag `vX.Y.Z` e a release com o instalador e o SHA-256.
5. No Linux: `git switch main`, `git pull`, `npm ci`, `npm run dist:linux`; gerar os `.sha256`, anexar com `gh release upload vX.Y.Z` e acrescentar os SHA-256 nas notas, sem apagar o do Windows.
6. O usuario instala o `.deb` e testa; marcar aqui, commit e push.

Alertas do Dependabot nas ferramentas de desenvolvimento: decisao de deixar como esta (2026-12-22). Nao rodar `npm audit fix --force` nem adicionar `overrides`.
