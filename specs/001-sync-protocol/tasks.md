# Tarefas 001: Núcleo puro do protocolo

**Estado:** autorizado pela aprovação da especificação/plano em 2026-12-11.
**Escopo desta entrega:** preparar workspace mínimo e implementar apenas regras determinísticas em `packages/sync-core`. Não inclui API, banco, autenticação ou plugin.

## Perfil e limites

- Ambiente observado: Node.js 24.13.0 e pnpm 10.30.3.
- TypeScript 7.0.2 e Vitest 5.1.0 estão fixados como dependências locais no manifesto e lockfile.
- Não adicionar NestJS/Prisma neste pacote.
- Não adicionar Turborepo enquanto houver apenas um pacote executável; incluir quando o custo de orquestração justificar.

## Tarefas

- [x] **T001 — Criar workspace pnpm mínimo**
  - Adicionar manifesto raiz, `pnpm-workspace.yaml`, `tsconfig.base.json` e `.gitignore` para o workspace.
  - Registrar versões de ferramentas como dependências locais, sem instalação global.
  - Garantir que `@obsidian-sync/sync-core` seja selecionável por filtro pnpm.

- [x] **T002 — Definir tipos do domínio puro**
  - Criar tipos para Note ativa/tombstone e operações create/update/move/delete.
  - Operações carregam `operationId`, `deviceId`, `noteId`, `baseVersion` e snapshot necessário para reproduzir intenção.
  - Não incluir tipos NestJS, Prisma, Obsidian ou transporte HTTP.

- [x] **T003 — Validar caminhos Markdown**
  - Implementar normalização NFC e separadores `/`.
  - Rejeitar path absoluto, segmentos vazios, `.`/`..`, NUL, segmento `.obsidian` sem distinção de caixa e path não Markdown.
  - Preservar caixa e retornar path canônico para unicidade.

- [x] **T004 — Implementar transições versionadas**
  - Aplicar create apenas quando ID/path não estiverem ocupados.
  - Aplicar update/move/delete somente quando `baseVersion` coincidir com a versão ativa.
  - Em update/move obsoletos, devolver conflito que preserva snapshot submetido e atual sem gerar cópia em filesystem.
  - Em move com base atual mas snapshot diferente do conteúdo corrente, devolver conflito sem sobrescrever conteúdo.
  - Em delete obsoleto, manter estado atual e devolver conflito explícito.
  - Incrementar versão somente em aplicação aceita; tombstone preserva ID/path/versão.
  - Rejeitar reutilização de path ativo (unicidade exata após NFC) sem sobrescrever nota.

- [x] **T005 — Cobrir invariantes com testes unitários**
  - Testar caminhos válidos e inválidos, incluindo Unicode equivalente, traversal e `.obsidian`.
  - Testar create/update/move/delete aceitos, baseVersion obsoleta, colisões de ID/path e tombstone.
  - Testar que conflito não altera a nota corrente nem perde snapshot enviado.

- [x] **T006 — Documentar contrato de uso do pacote**
  - Exportar API pública mínima e atualizar README/contexto com comandos locais e limitações.
  - Executar verificações do pacote e registrar resultados; não declarar verificação que não foi executada.

## Critérios de conclusão

- `sync-core` compila sem depender de runtime Node, NestJS, Prisma ou Obsidian.
- Testes exercitam as transições e caminhos listados em T005.
- Estado de conflito é explícito e a função pura não modifica argumentos de entrada.
- Nenhuma operação com versão-base incorreta apaga ou substitui o estado corrente.
- O pacote não reivindica idempotência persistida, ordenação do PostgreSQL ou aplicação crash-safe; essas garantias pertencem a especificações posteriores.
