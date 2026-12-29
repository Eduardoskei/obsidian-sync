# ADR 0001: Decisões de sincronização do MVP

- **Estado:** aceita
- **Escopo:** sincronização pessoal e própria de Markdown no Obsidian, primeira
  etapa

## Contexto

O sistema precisa aceitar edições offline em Desktop e Android, sobreviver a
tentativas repetidas e reinicializações e preservar edições concorrentes sem
depender dos relógios dos dispositivos. O servidor é confiável até uma futura
etapa de criptografia de ponta a ponta.

## Decisões

1. Usar IDs estáveis de arquivo e versões otimistas por arquivo.
2. Alocar o cursor transacional por Vault, serializando as escritas com lock de
   linha; gravar atomicamente o arquivo, o registro de alteração e o resultado
   idempotente.
3. Usar REST push/pull com páginas incrementais limitadas.
4. Preservar edições de conteúdo com versão antiga como arquivos de conflito.
   Manter inalterado o arquivo canônico do servidor. Renomeações e exclusões
   com versão antiga retornam resultados `manual-resolution` e não alteram o
   arquivo canônico.
5. Representar exclusões com tombstones.
6. Parear dispositivos e emitir credenciais revogáveis individualmente; não é
   necessário oferecer um produto geral de contas multiusuário.
7. Manter o plugin no runtime Web compatível do Obsidian para Desktop e
   dispositivos móveis.

## Consequências

- As escritas de um Vault são serializadas no MVP. Isso prioriza correção e um
  desenho simples em vez de maior volume de gravações concorrentes.
- A aplicação dos arquivos locais e a persistência do cursor não podem ser
  atômicas em conjunto; a aplicação remota deve poder ser repetida e, na
  inicialização, os arquivos precisam ser reconciliados.
- Conflitos de renomeação e exclusão são apresentados nas configurações do
  plugin. A pessoa pode manter a versão do servidor ou tentar novamente a
  alteração local usando a versão atual.
- A criação de cópias de conflito no servidor precisa ser idempotente e
  transacional.
