# Guia do usuário do feroz-ssh

O feroz-ssh é um cliente SSH para Windows e Linux: você guarda suas conexões em pastas e abre cada uma numa aba de terminal. Também transfere arquivos por SFTP e SCP.

## Instalar

1. Execute `feroz-ssh-0.4.2-instalador.exe`. Antes, [confira o arquivo](#conferir-o-arquivo-antes-de-instalar).
2. O instalador não tem assinatura digital, então o Windows pode mostrar "O Windows protegeu o computador". Só continue (**Mais informações** → **Executar assim mesmo**) se o arquivo veio de uma fonte em que você confia.
3. Escolha a pasta, se quiser, e conclua. A instalação é só para o seu usuário.

## Conferir o arquivo antes de instalar

O SHA-256 é a "impressão digital" do instalador. Se o arquivo for trocado ou corrompido no caminho, o valor muda.

1. Peça o SHA-256 a quem enviou o instalador, de preferência por outro caminho (se o arquivo veio por nuvem, receba o valor por mensagem).
2. Abra a pasta do instalador, clique com o botão direito num espaço vazio e escolha **Abrir no Terminal** (ou, com `Shift`, **Abrir janela do PowerShell aqui**).
3. Rode o comando, com o nome do arquivo que você recebeu:

```powershell
(Get-FileHash .\feroz-ssh-0.4.2-instalador.exe).Hash
```

4. Compare com o valor recebido. Maiúsculas e minúsculas não fazem diferença. Para não comparar no olho, troque `COLE_AQUI` pelo valor recebido; a resposta deve ser `True`:

```powershell
(Get-FileHash .\feroz-ssh-0.4.2-instalador.exe).Hash -eq 'COLE_AQUI'
```

**Se for diferente (`False`), não instale.** Apague o arquivo e peça de novo.

A conferência mostra que o arquivo é o mesmo que a pessoa enviou. Ela não substitui confiar em quem enviou.

## Instalar no Linux

Há dois pacotes para computadores de 64 bits (x86_64). Antes de usar, confira o arquivo:

```bash
sha256sum feroz-ssh-0.4.2-linux-amd64.deb
```

Compare o resultado com o SHA-256 recebido de quem enviou. **Se for diferente, não instale.**

**Pacote `.deb`** (Debian, Ubuntu, Linux Mint). Instala no menu de aplicativos:

```bash
sudo apt install ./feroz-ssh-0.4.2-linux-amd64.deb
```

Para remover: `sudo apt remove feroz-ssh`. Suas conexões ficam em `~/.config/feroz-ssh`.

**AppImage** (não instala; é um arquivo que se executa):

```bash
chmod +x feroz-ssh-0.4.2-linux-x86_64.AppImage
./feroz-ssh-0.4.2-linux-x86_64.AppImage
```

Se aparecer erro sobre FUSE, instale `libfuse2` (no Ubuntu 24.04 ou mais novo, `libfuse2t64`).

No Linux, as senhas só são salvas se houver um chaveiro do sistema (GNOME Keyring ou KWallet). Para entrar com agente, o app usa o `ssh-agent` (variável `SSH_AUTH_SOCK`).

## Atualizar

O app não se atualiza sozinho, mas avisa: ao abrir, ele consulta o GitHub e, se houver versão nova, mostra **Versão X disponível** na barra de baixo, que abre a página para baixar. Nenhum dado seu é enviado (o GitHub vê o seu endereço IP, como em qualquer acesso a um site). Para desligar, desmarque **Avisar quando houver versão nova** em **Preferências**.

Para instalar uma versão nova, exporte um backup, feche o app e rode o instalador novo por cima. Suas conexões ficam. A versão instalada aparece em **Sobre**.

## Primeira conexão

1. Clique em **Nova conexão** (o botão **+** no alto da barra lateral, ou `Ctrl+Shift+T`).
2. Escolha como entrar: **Senha**, **Chave** ou **Agente**.
3. Preencha **Servidor**, **Porta** (22 é o padrão) e **Usuário**. **Nome**, **Pasta** e **Anotações** são opcionais.
4. **Salvar e conectar** guarda a conexão na lista e abre o terminal. **Só conectar** abre sem salvar, para um acesso único. **Salvar** guarda sem conectar.

Para conectar numa conexão salva, dê um duplo clique nela, ou selecione e aperte `Enter`. Se faltar a senha, o app pede.

Com **Só conectar** nada é salvo. A senha digitada ao abrir uma conexão já salva também não: para guardá-la, edite a conexão.

Se uma conexão salva falhar, dá para escolher outra autenticação (senha, chave ou agente) na própria janela. Marque **Usar este método das próximas vezes** para gravar a troca (com a senha digitada) assim que conectar. Durante o **Conectando…**, o primeiro **Cancelar** só interrompe a tentativa; o segundo fecha a janela.

### A pergunta sobre a chave do servidor

Na primeira vez que você conecta num servidor, aparece **Primeira conexão com este servidor** com uma **impressão digital**. Ela identifica o servidor. Se puder, confira com quem o administra e clique em **Confiar e conectar**.

Se depois aparecer **A chave deste servidor mudou**, a conexão é bloqueada. Pode ser uma reinstalação do servidor, ou alguém se passando por ele. Confirme com o administrador antes de clicar em **Remover chave antiga**.

## Formas de entrar

| Forma      | Quando usar                                                         | O que informar                                         |
| ---------- | ------------------------------------------------------------------- | ------------------------------------------------------ |
| **Senha**  | Usuário e senha comuns                                              | A senha                                                |
| **Chave**  | Você tem um arquivo de chave privada (OpenSSH, PEM ou PuTTY `.ppk`) | O arquivo (**Procurar…**) e a senha da chave, se tiver |
| **Agente** | Suas chaves já estão no Pageant ou no ssh-agent do sistema          | Nada                                                   |

Se o servidor pedir um código (verificação em duas etapas, por exemplo), o app mostra o campo durante a conexão.

## Conexão rápida e busca

- No campo **usuario@servidor:porta**, digite o endereço e aperte `Enter` ou clique na seta. A tela de conexão abre preenchida. A porta é opcional. Para IPv6 com porta, use `[endereço]:porta`.
- Em **Buscar conexão**, digite parte do nome, do endereço ou do usuário. Quando sobra uma só conexão, `Enter` conecta nela. O **X** ou `Esc` limpa a busca.

## Organizar

- **Nova pasta:** botão no alto da barra lateral. Pastas podem ficar dentro de pastas.
- **Mover:** arraste a conexão ou a pasta para outra pasta. Soltar no espaço vazio leva para a raiz. No menu do botão direito há **Mover para…**.
- **Favoritos:** botão direito → **Marcar como favorito**. Eles aparecem no topo.
- **Duplicar:** botão direito → **Duplicar**. Abre uma cópia para você ajustar e salvar. A senha salva vai junto somente se o servidor, a porta, o usuário e a forma de entrar (e o arquivo de chave) continuarem iguais.
- **Editar:** clique no lápis, aperte `F2` ou use o menu do botão direito.
- **Apagar:** tecla `Delete` ou botão direito → **Apagar…**. O app pede confirmação. Apagar uma pasta apaga tudo dentro dela, com as senhas salvas, e **não dá para desfazer**.

Ao editar, o campo de senha vazio mantém a senha salva. Para removê-la, marque **Apagar a senha salva**. A senha salva nunca volta a aparecer na tela. Se você mudar a forma de entrar, a senha que não se aplica mais é descartada.

## Usar o terminal

Cada conexão abre numa aba. Para fechar, use o botão da aba, o botão do meio do mouse ou `Ctrl+Shift+W`. Fechar encerra a sessão, então o app **pede confirmação** se ela estiver ativa. Uma aba que já caiu ou terminou fecha direto. Fechar a janela do app com sessões ativas também pede confirmação. Se a conexão cair ou a sessão terminar, clique em **Reconectar** no aviso da aba: ela volta na mesma aba, com o texto anterior preservado. Numa conexão salva o app usa a senha guardada; nos outros casos, pede os dados de novo. O que estava rodando no servidor antes da queda não é retomado.

| Atalho                        | Ação                       |
| ----------------------------- | -------------------------- |
| `Ctrl+Shift+T`                | Nova conexão               |
| `Ctrl+Shift+W`                | Fechar a aba               |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Próxima aba / aba anterior |
| `Ctrl+1` a `Ctrl+8`           | Ir para a aba pelo número  |
| `Ctrl+9`                      | Ir para a última aba       |
| `Ctrl+Shift+C`                | Copiar o texto selecionado |
| `Ctrl+Shift+V`                | Colar                      |
| `Ctrl+Shift+F`                | Buscar no terminal         |

`Ctrl+Shift+F` (ou botão direito → **Buscar…**) procura no texto do terminal. `Enter` vai para o resultado anterior, acima; `Shift+Enter`, para o próximo, abaixo; `Esc` fecha.

O botão direito no terminal mostra **Copiar**, **Colar** e **Selecionar tudo**. `Ctrl+C` e `Ctrl+V` vão para o servidor, como em qualquer terminal.

## Arquivos (SFTP e SCP)

Em uma sessão conectada, clique em **Arquivos** na barra superior do terminal para abrir o painel lateral:

- **Navegar:** duplo clique em uma pasta abre; a barra de caminho aceita digitar o caminho e `Enter`; **Voltar**, **Avançar**, **Subir nível**, **Atualizar** e **Mostrar ocultos** ficam no cabeçalho.
- **Ações:** **Enviar** (ou arrastar arquivos do computador para o painel), **Baixar** (ou duplo clique/Enter em um arquivo), **Nova pasta**, **Renomear** (`F2`), **Permissões** (em octal, como `755` ou `644`) e **Apagar** (`Delete`, com confirmação). Renomear, permissões, copiar caminho e apagar também estão no menu do botão direito sobre o item.
- **Substituir:** se o arquivo já existir no servidor, o app pergunta antes de enviar (**Substituir**, **Cancelar** ou, se houver arquivos novos na mesma leva, **Pular existentes**). Se não der para verificar, ele avisa e pede a mesma confirmação. No download, quem pergunta é a janela de salvar.
- **Cancelamento e erro:** o arquivo que já existia no destino continua como estava. O app grava num arquivo temporário (`.part`) na mesma pasta e só troca no final, por isso é preciso poder criar arquivos nessa pasta e ter espaço livre para o novo.
- **Fila de transferências:** mostra o progresso, o protocolo (**SFTP** ou **SCP**), permite cancelar uma transferência em andamento e limpar as concluídas.
- **Servidores só com SCP:** se o servidor recusar SFTP, o painel avisa que o SCP não lista pastas e mostra campos para enviar ou baixar informando o caminho remoto completo. Também é possível abrir o envio/download direto pelo botão **SCP**.
- **Servidores só com SCP e sem shell** (comum em equipamentos de rede): não há como renomear, então o envio grava direto no destino, depois da confirmação. Se for cancelado ou falhar, o arquivo no servidor pode ficar incompleto. Numa falha a mensagem avisa; ao cancelar não há aviso, então confira no servidor.

## Aparência e preferências

Na barra de baixo:

- **Aparência:** tema (**Sistema**, **Escuro**, **Claro**) e estilo (**Âmbar** ou **Lilás**).
- **Preferências:** fonte, tamanho da letra e quantas linhas ficam guardadas para rolar para cima.
- **Ajuda:** o essencial deste guia e os atalhos, dentro do app e sem internet.
- **Sobre:** versão, licença e endereço do projeto.

## Backup

As senhas salvas ficam presas ao seu usuário do sistema neste computador. **Para trocar de computador ou reinstalar o sistema, faça um backup.** Copiar a pasta de dados não basta.

**Exportar** (botão de backup no alto da barra lateral):

1. Para levar as senhas, defina uma **senha de backup** com pelo menos 8 caracteres e repita. Sem ela, o arquivo leva só pastas e conexões.
2. Clique em **Exportar** e escolha onde salvar.

Se você esquecer a senha de backup, não há como recuperar as senhas do arquivo. Os arquivos de chave privada **não** vão no backup: copie-os separadamente.

**Importar:** abra o backup, escolha **Importar**, depois **Escolher arquivo**, digite a senha se for pedida, confira a lista e confirme. Conexões novas são adicionadas, as já importadas são atualizadas e nada é apagado.

As chaves de servidor que você confirmou não vão no backup. No computador novo, o app pergunta de novo.

## Problemas comuns

| Mensagem                                           | O que verificar                                               |
| -------------------------------------------------- | ------------------------------------------------------------- |
| Usuário ou senha incorretos                        | Usuário e senha; se o servidor aceita senha                   |
| O servidor recusou a chave                         | O usuário e se a chave pública está autorizada no servidor    |
| O servidor não aceitou nenhuma chave do agente     | Se o Pageant ou o ssh-agent está aberto com a chave carregada |
| O agente não respondeu (depois de uns 10 segundos) | Feche e abra o Pageant e carregue a chave                     |
| Conexão recusada                                   | Endereço, porta e se o servidor SSH está ligado               |
| Servidor não encontrado                            | Se o endereço está certo                                      |
| Tempo esgotado ou servidor inacessível             | Rede, VPN e firewall                                          |

## Onde ficam os dados e como desinstalar

Os dados ficam em `%APPDATA%\feroz-ssh` (cole esse caminho no Explorador de Arquivos).

Para desinstalar, use **Configurações** → **Aplicativos**. **Suas conexões e senhas continuam** na pasta de dados. Para apagar tudo, exclua essa pasta depois.
