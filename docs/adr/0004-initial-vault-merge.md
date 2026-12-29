# ADR 0004: Mesclagem guiada no primeiro sync

- **Estado:** aceita
- **Escopo:** onboarding quando os Vaults local e remoto já contêm arquivos

## Contexto

O plugin não consegue inferir IDs estáveis para arquivos criados antes do
pareamento. A proteção anterior do primeiro sync parava quando os dois lados
continham arquivos, exigindo que a pessoa esvaziasse um deles antes de começar.

## Decisões

1. Antes de alterar qualquer lado, mostrar uma prévia e exigir que a pessoa
   escolha **Mesclar Vaults** ou **Cancelar**.
2. Cancelar não grava nada no Vault local nem no remoto.
3. Durante a mesclagem, associar ao ID remoto existente os arquivos com mesmo
   caminho normalizado, hash de conteúdo e tipo binário ou texto.
4. Enviar os arquivos que só existem localmente e baixar os que só existem
   remotamente. Se o mesmo caminho tiver conteúdos diferentes, manter o arquivo
   remoto nesse caminho e preservar o conteúdo local como uma cópia de conflito
   criada pelo servidor.
5. Manter como arquivos separados conteúdos iguais em caminhos diferentes. A
   mesclagem não infere identidade apenas pelo conteúdo.

## Consequências

- Não é necessário esvaziar um dos Vaults antes do primeiro sync.
- A mesclagem pode criar cópias de conflito quando os arquivos diferem no mesmo
  caminho; a prévia mostra a quantidade de colisões antes da confirmação.
- A mesclagem usa as operações idempotentes e os checkpoints de pull
  existentes, para que um processo interrompido possa continuar sem repetir
  gravações já aceitas.
