# Modelo de domínio inicial: sincronização

Este modelo é conceitual e não representa ainda o schema Prisma final. Cada entidade e restrição deve ser validada durante a especificação de identidade/Vaults e dos contratos HTTP.

## User

Proprietário dos Vaults. Deve existir uma regra de autorização que impeça acesso cruzado entre usuários.

## Device

Instalação do plugin associada a um usuário. Campos conceituais: ID, proprietário, rótulo, estado (ativo/revogado), credencial/token revogável, datas de criação e última atividade. Segredos não devem ser persistidos/logados em texto puro.

## Vault

Conjunto lógico de notas associado a um proprietário no MVP. Campos conceituais: ID, proprietário, nome, contador transacional de cursor e datas relevantes. `cursor` é por Vault; não representa timestamp.

## Note

Identidade lógica estável independente do caminho.

- `id`: identificador estável.
- `vaultId`: proprietário lógico.
- `path`: caminho relativo atual.
- `content`: texto Markdown enquanto ativa.
- `version`: versão monotônica da nota para concorrência otimista.
- `contentHash`: hash do conteúdo para detectar reconciliação/no-op.
- `deletedAt`/estado de exclusão: representa tombstone, não ausência sem histórico.
- `conflictOfNoteId` (opcional): nota original que deu origem a uma cópia de conflito.
- datas de criação/atualização são metadados, não ordenadores de sincronização.

Restrições candidatas: unicidade de nota por `(vaultId, id)` e unicidade de caminho ativo por política de canonicalização ainda pendente.

## SyncChange

Evento durável do log de um Vault.

- `vaultId`, `cursor` monotônico por Vault.
- `operationId` idempotente.
- `noteId`, `deviceId` de origem.
- tipo: create, update, move/rename, delete.
- versão-base e versão resultante quando aplicável.
- payload suficiente para reproduzir mudança ou recuperar versão preservada.
- data para auditoria/diagnóstico; não define ordenação.

Restrições candidatas: unicidade de `(vaultId, cursor)` e unicidade de chave idempotente definida no escopo de usuário/dispositivo/Vault após decisão.

## ProcessedOperation

Registro do resultado terminal por operação para devolver a mesma resposta em retry. Pode ser combinado com SyncChange se retenção e payload permitirem; separar é preferível se resultados idempotentes precisarem sobreviver mais tempo que eventos detalhados.

Campos conceituais: `operationId`, escopo, fingerprint do payload, tipo/resultado, nota e versão resultante, cursor atribuído, data de conclusão. Reusar o mesmo `operationId` com payload diferente deve ser rejeitado.

## Relações e propriedade de escrita

- User possui Vaults e Devices.
- Vault possui Notes, SyncChanges e ProcessedOperations.
- Device é a origem de operações, mas não é proprietário do estado autoritativo da nota.
- Capacidade Sync é dona das escritas de Note, SyncChange e ProcessedOperation; operações de associação/autorização devem ser fornecidas pela capacidade Identity/Vaults.

## Decisões de schema pendentes

- Conteúdo da versão concorrente: manter payload em SyncChange, tabela de versões ou apenas nas cópias de conflito.
- Persistência/representação de tombstone e política de coleta.
- Escopo da unicidade `operationId` e prazo de retenção.
- Canonicalização de path e comportamento perante renomeação que colide com caminho existente.
- Representação de conflito como resultado e armazenamento de longa duração.
