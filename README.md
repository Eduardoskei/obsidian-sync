# Obsidian Sync

Projeto open source e self-hosted para sincronizar notas Markdown do Obsidian entre dispositivos, com suporte offline e preservação de conflitos.

A primeira fatia do núcleo de sincronização está implementada. Backend e plugin ainda estão em especificação. Consulte [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) para retomar o trabalho em novas sessões.

## Documentação

- [Contexto para novas sessões](PROJECT_CONTEXT.md)
- [Constituição do projeto](.specify/memory/constitution.md)
- [Especificação 001: protocolo de sincronização](specs/001-sync-protocol/spec.md)
- [Plano técnico](specs/001-sync-protocol/plan.md)
- [Modelo de domínio](specs/001-sync-protocol/data-model.md)
- [Pesquisa e decisões em aberto](specs/001-sync-protocol/research.md)
- [Tarefas do núcleo puro](specs/001-sync-protocol/tasks.md)
- [Análise de consistência](specs/001-sync-protocol/analysis.md)

## Processo

Usar GitHub Spec Kit e revisar cada especificação e plano antes da implementação correspondente. A especificação 001 foi aprovada para a fatia `packages/sync-core`; backend e plugin exigem especificações próprias.

## Desenvolvimento local

Validado com Node.js 24.13.0 e pnpm 10.30.3. TypeScript 7.0.2 e Vitest 5.1.0 são instalados localmente pelo workspace.

```sh
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

O pacote `@obsidian-sync/sync-core` exporta `normalizeNotePath` e `applyNoteOperation`. Ele contém regras puras de domínio; persistência de idempotência, criação de cópias no servidor e aplicação a arquivos do Obsidian ainda pertencem a etapas posteriores.
