# ADR 0003: Arquivos binários do Vault

- **Estado:** aceita
- **Escopo:** extensão do MVP pessoal para sincronizar arquivos que não são
  Markdown

## Contexto

Vaults do Obsidian costumam conter imagens, PDFs e outros arquivos referenciados
por notas Markdown. A implementação original sincronizava texto Markdown, mas
não transferia esses anexos.

## Decisões

1. Sincronizar todos os arquivos regulares do Vault, exceto os caminhos dentro
   de `.obsidian` e `.trash`. Markdown continua usando a API de operações de
   texto; os demais formatos usam operações binárias.
2. Armazenar os bytes binários em `BYTEA` no PostgreSQL para que os bytes, os
   metadados do arquivo, as alterações de cursor e os recibos idempotentes
   possam ser confirmados na mesma transação.
3. Limitar cada arquivo binário a 50 MiB. Os uploads usam
   `application/octet-stream`; registros de pull carregam metadados e os
   clientes baixam separadamente a versão exata solicitada.
4. Armazenar junto ao registro de arquivo o SHA-256 dos bytes, o tamanho, o ID
   estável, o caminho, a versão e os metadados de tombstone. Preservar edições
   binárias com versão antiga em cópias de conflito, usando a mesma política de
   caminhos gerados pelo servidor que vale para Markdown.
5. Persistir os bytes das operações binárias na outbox do plugin como Base64
   para poder repetir exatamente a operação após uma falha de rede ou
   reinicialização do processo.

## Consequências

- O uso de armazenamento e o tamanho dos backups do banco crescem com o
  conteúdo binário dos Vaults. O deploy do servidor precisa aceitar corpos de
  solicitação de até 50 MiB, além do overhead de HTTP e do banco.
- Nesta etapa, os dados binários não são comparados por diferenças, comprimidos
  nem protegidos com criptografia de ponta a ponta. Cada atualização aceita
  armazena o arquivo completo.
- O arquivo de dados local do plugin pode crescer enquanto houver operações
  binárias grandes pendentes na outbox.
- Uma mudança de extensão entre `.md` e uma extensão não Markdown é representada
  pela exclusão da identidade antiga e criação de uma nova.
