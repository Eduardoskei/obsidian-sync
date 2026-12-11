# Análise de consistência 001

**Data:** 2026-12-11
**Resultado:** consistente para a fatia `packages/sync-core`; os requisitos de serviço e plugin continuam fora desta entrega.

## Mapeamento entre artefatos

| Requisito / decisão | Plano | Tarefas/código |
|---|---|---|
| Path Markdown relativo, `.obsidian` excluída, NFC | Canonicalização no domínio independente | T003; `normalizeNotePath` |
| Identidade estável e versões explícitas | `NoteState` e operações puras | T002/T004; `types.ts`, `apply-operation.ts` |
| Update, move e delete com versão-base | Regras determinísticas fora do Nest/Prisma | T004; `applyNoteOperation` |
| Alteração concorrente não sobrescreve estado | Resultado de conflito preserva estado atual e operação submetida | T004/T005 |
| Delete preserva tombstone | Estado apagado mantém ID/path e incrementa versão | T004/T005 |
| Operações idempotentes persistidas e log ordenado | Responsabilidade da transação no backend | Especificações futuras de API/persistência; não alegado pelo pacote |
| Cópia de conflito durável e visível em todos os dispositivos | Servidor cria nova nota e evento de log | Especificação futura do backend; o core só retorna conflito explícito |
| Persistência e aplicação crash-safe no plugin | Estado local e reconciliação | Especificação futura do plugin; não alegado pelo pacote |

## Verificações executadas

- `pnpm test`: aprovado, 22 testes.
- `pnpm typecheck`: aprovado, incluindo código e arquivos de teste.
- `pnpm build`: aprovado para `packages/sync-core`.

## Limites conhecidos

- O core assume que seu chamador validou o formato externo e a autorização.
- Limites de tamanho de conteúdo e lote são aplicados na fronteira da API, ainda não criada.
- `operationId` é transportado, mas deduplicação requer persistência transacional no servidor.
- O core devolve dados de conflito; não cria a Conflict Copy nem atualiza arquivos locais.
- Sem banco, API, autenticação ou integração Obsidian nesta fatia.

## Próximas especificações

1. Identidade, dispositivos, autorização e ciclo de vida/bootstrap de Vaults.
2. Contratos REST de push/pull, idempotência persistida, cursores e escrita transacional PostgreSQL.
3. Persistência local, captura/aplicação de eventos e reconciliação do plugin.
