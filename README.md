# feroz-ssh

Cliente SSH para Windows, com conexões organizadas em pastas e um terminal por aba.

- Login por senha, chave privada ou agente (Pageant e ssh-agent)
- Confirmação da chave do servidor, com bloqueio se ela mudar
- Senhas cifradas no seu computador
- Favoritos, busca e conexão rápida
- Abas com reconexão, e confirmação antes de encerrar uma sessão
- Ajuda dentro do app
- Backup em um único arquivo
- Temas claro e escuro

Versão atual: **0.1.3**. Ainda não há transferência de arquivos: SFTP e SCP estão previstos para a 0.2.0.

## Instalar

Execute o `feroz-ssh-<versão>-instalador.exe`. O instalador não é assinado, então o Windows pode mostrar um aviso. Antes, [confira o SHA-256 do arquivo](docs/GUIA.md#conferir-o-arquivo-antes-de-instalar). O passo a passo está no [guia do usuário](docs/GUIA.md).

## Documentação

- [Guia do usuário](docs/GUIA.md): como usar o app
- [Documentação técnica](docs/TECNICO.md): como compilar, testar e manter

## Código-fonte e licença

<https://github.com/frozelio/feroz-ssh>

Licença [GPL-2.0-only](LICENSE). As licenças das dependências vão no arquivo `THIRD-PARTY-NOTICES`, gerado junto com o instalador.
