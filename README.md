# feroz-ssh

[Read in English](README.en.md)

Cliente SSH para Windows e Linux, com conexões organizadas em pastas e um terminal por aba.

- Login por senha, chave privada ou agente (Pageant e ssh-agent)
- Confirmação da chave do servidor, com bloqueio se ela mudar
- Senhas cifradas no seu computador
- Favoritos, busca e conexão rápida
- Abas com reconexão, e confirmação antes de encerrar uma sessão
- Ajuda dentro do app
- Backup em um único arquivo
- Temas claro e escuro

![feroz-ssh: conexões em pastas, terminal e painel de arquivos (dados fictícios)](docs/img/principal-pt-BR.png)

Versão atual: **0.4.2** (inclui terminal SSH, gerenciador de conexões, backup e transferência de arquivos via SFTP e SCP).

## Instalar

**Windows:** execute o `feroz-ssh-<versão>-instalador.exe`. O instalador não é assinado, então o Windows pode mostrar um aviso. Antes, [confira o SHA-256 do arquivo](docs/GUIA.md#conferir-o-arquivo-antes-de-instalar). O passo a passo está no [guia do usuário](docs/GUIA.md).

**Linux (64 bits):** instale o `.deb` ou execute o `AppImage`, conforme o [guia](docs/GUIA.md#instalar-no-linux).

## Compilar do código

No Windows, com Git e Node.js (testado com a versão 26):

```powershell
npm ci
npm run dist
```

O instalador sai em `dist/`. No Linux, use `npm run dist:linux` para gerar o `AppImage` e o `.deb`. Para rodar sem instalar, use `npm run dev`. Detalhes na [documentação técnica](docs/TECNICO.md).

## Contribuir e avisar de problemas

Erros e sugestões podem ser abertos nas _issues_ do repositório. Antes de enviar uma mudança, rode `npm test`, `npm run typecheck` e `npm run lint`. Falhas de segurança **não** vão para as _issues_: veja [SECURITY.md](SECURITY.md).

## Documentação

- [Guia do usuário](docs/GUIA.md): como usar o app
- [Documentação técnica](docs/TECNICO.md): como compilar, testar e manter

## Código-fonte e licença

<https://github.com/frozelio/feroz-ssh>

Copyright (C) 2026 feroz. Licença [GPL-2.0-only](LICENSE), sem garantia de nenhum tipo. As licenças das dependências vão no arquivo `THIRD-PARTY-NOTICES`, gerado junto com o instalador.
