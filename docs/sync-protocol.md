# Protocolo de sincronização do MVP

## Escopo

- Um proprietário pessoal, vários dispositivos revogáveis e um ou mais Vaults
  privados.
- Todos os arquivos regulares do Vault, exceto `.obsidian` e `.trash`, incluindo
  notas Markdown e anexos binários. Cada arquivo tem um ID estável, independente
  do caminho.
- Envio e busca por REST; sem colaboração em tempo real nem criptografia de
  ponta a ponta.
- O servidor é a autoridade das versões aceitas e da ordem das alterações.

## Envelope da operação

Cada operação tem um `opId` globalmente único, o `deviceId` de origem, um
`noteId` estável, um tipo e, exceto na criação, um `baseVersion`. A criação usa
versão 1 e `baseVersion: null`. Alterações de Markdown levam o texto completo.
Criações e alterações de arquivos binários levam os bytes brutos e aceitam até
50 MiB. Renomeações levam um novo caminho relativo; exclusões não levam
conteúdo. Os caminhos são relativos ao Vault. A API rejeita caminhos absolutos,
segmentos de travessia e caminhos dentro de `.obsidian` ou `.trash`.

## Semântica de envio

1. Autentique o dispositivo e confirme sua autorização para o Vault.
2. Procure `(deviceId, opId)`. Se já existir, retorne exatamente o resultado
   armazenado.
3. Bloqueie a linha do cursor transacional do Vault. Isso serializa as
   alterações e impede que um cursor posterior fique visível antes do commit de
   uma transação anterior.
4. Compare `baseVersion` com a versão atual do arquivo e tome a decisão em
   `packages/sync-core`.
5. Na mesma transação do banco, persista o arquivo ou tombstone, o registro da
   alteração, a atualização do cursor e o resultado idempotente. Um resultado
   que exija resolução manual também é armazenado para que uma tentativa
   repetida não reabra o conflito.

Mutações aceitas incrementam a versão do arquivo. Resultados sem alteração ou
de conflito não mudam a versão canônica. Cada alteração emitida recebe o
próximo cursor do Vault. Não use timestamps nem uma sequência PostgreSQL comum
como garantia de ordem do pull.

## Política de conflitos

- Alteração na versão atual: substitua o conteúdo e incremente a versão.
- Alteração com versão antiga ou contra um tombstone: preserve o conteúdo
  enviado como um novo arquivo, com novo ID e caminho determinístico. Mantenha
  inalterado o arquivo atual (ou tombstone). Persista atomicamente o resultado
  da operação original e a alteração da cópia de conflito.
- Exclusão na versão atual: grave um tombstone, incremente a versão e mantenha
  a identidade e o caminho.
- Exclusão com versão antiga: mantenha o arquivo atual e retorne
  `manual-resolution` com o snapshot atual.
- Renomeação na versão atual: atualize o caminho e incremente a versão.
- Renomeação com versão antiga ou contra um tombstone: mantenha o caminho
  canônico e retorne `manual-resolution`, incluindo o caminho tentado.
- A repetição da exclusão de um tombstone existente pode retornar
  `already-deleted`.
- Rejeite a criação de um ID estável duplicado. Uma colisão de caminho é um
  caso separado e deve preservar o conteúdo em vez de sobrescrevê-lo.

## Garantia de pull e cursor

Uma solicitação de pull informa `afterCursor` e um tamanho de página limitado.
No início da solicitação, o servidor captura o maior cursor confirmado e visível
do Vault como `upperBound`, e retorna as alterações ordenadas no intervalo
`(afterCursor, upperBound]`. A resposta contém `upperBound`, `nextCursor`, as
alterações e `hasMore`. Em uma página não vazia, `nextCursor` é o cursor do
último registro. Uma página vazia avança até o `upperBound` capturado. Commits
posteriores a esse limite serão lidos em um pull futuro. A serialização de
escritas por Vault garante que um cursor visível não esconda um cursor menor
que ainda possa ser confirmado depois.

O cliente só persiste o cursor retornado depois de aplicar todas as alterações
até `nextCursor`. Registros de alteração binária contêm metadados e hash do
conteúdo; o cliente baixa os bytes antes de aplicar a alteração e confirmar o
cursor. A aplicação de alterações remotas deve poder ser repetida com segurança
após uma falha. Cópias de conflito são snapshots de arquivos comuns, com IDs
estáveis próprios.

## Durabilidade local e inicialização

Persista uma operação na outbox local antes de enviá-la. Mantenha-a até o
servidor retornar um resultado idempotente durável. Ao iniciar, examine os
arquivos visíveis, reconcilie-os com o estado local de ID, caminho e hash e
depois faça pull a partir do cursor persistido. Ignore `.obsidian` e `.trash`.
Se os dois lados tiverem arquivos sem rastreamento no primeiro sync, mostre uma
prévia e peça à pessoa que escolha mesclar ou cancelar. A mesclagem associa
arquivos com mesmo caminho e hash aos IDs remotos, envia arquivos que só existem
localmente, baixa arquivos que só existem remotamente e preserva conteúdo
diferente em um caminho colidente como cópia de conflito local. A versão remota
continua no caminho original. Cancelar não faz gravações. O plugin deve impedir
que suas próprias gravações remotas virem novas operações locais e ainda deve
reconciliar arquivos após uma falha ocorrida entre aplicar uma mudança e
persistir o cursor.

O plugin do Obsidian inicia um sync quando o Vault abre e, por padrão, cinco
segundos depois da criação, alteração, renomeação ou exclusão de um arquivo
local. Essa opção pode ser desativada. O plugin não consulta o servidor
periodicamente: mudanças remotas são encontradas na inicialização, em um sync
disparado por uma mudança local ou quando a pessoa inicia um sync manualmente.

## Valores padrão escolhidos para a etapa da API

- Caminhos de cópia de conflito seguem o formato literal
  `name (conflict from <device> <UTC time> <op suffix>).md`; o servidor usa hora
  UTC e acrescenta um sufixo numérico se o caminho já existir. A extensão
  original do arquivo é mantida.
- Normalize caminhos para Unicode NFC e separadores `/`. Rejeite caminhos
  absolutos, barras invertidas, segmentos vazios, `.` e `..` e qualquer
  segmento `.obsidian` ou `.trash`, sem diferenciar maiúsculas de minúsculas. No
  MVP, a unicidade de caminho diferencia maiúsculas de minúsculas.
- O corpo Markdown aceita até 2 MiB em UTF-8; arquivos binários aceitam até
  50 MiB. O pull retorna 100 registros por padrão e limita cada página a 250.
- Códigos de pareamento são aleatórios, de uso único e válidos por 10 minutos.
  O pareamento retorna tokens aleatórios de acesso e renovação; o servidor
  guarda somente seus hashes SHA-256. O token de acesso expira em 15 minutos.
  O refresh token expira após 30 dias sem uso e, em qualquer caso, 180 dias
  após sua emissão. Cada renovação rotaciona ambos os tokens. Uma tentativa
  repetida com o mesmo UUID recebe a mesma resposta por até cinco minutos.
  Dispositivos já pareados trocam seu token antigo na primeira atualização do
  plugin, sem novo pareamento. Tokens antigos continuam válidos até essa troca
  ou até o proprietário revogar o dispositivo; não há prazo global de migração.
- Um nome de usuário e uma senha administrativos são provisionados uma única
  vez pelo CLI do servidor; a senha é armazenada como hash scrypt. A página
  pública de instalação envia essas credenciais por HTTP Basic a
  `POST /v1/admin/pairing-codes` no servidor escolhido. A rota exige HTTPS fora
  do loopback, retorna o código de uso único uma vez e aceita chamadas da página
  via CORS. Nenhuma sessão administrativa é armazenada no navegador.
- Tokens ficam no `SecretStorage` do Obsidian. O estado de sincronização local,
  incluindo a outbox, é cifrado com AES-GCM antes de ser salvo pelo plugin.
