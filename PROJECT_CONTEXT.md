# Contexto do projeto

## Objetivo

Construir uma solução open source e self-hosted para sincronizar notas Markdown de um Vault do Obsidian entre desktop Linux e Android. O sistema deve funcionar offline, preservar alterações concorrentes e priorizar integridade dos dados.

## Estado atual

- Estado: primeira fatia `packages/sync-core` concluída; próxima etapa é especificar identidade/API.
- O planejamento e a baseline da especificação 001 foram aprovados em 2026-12-11 para o escopo `sync-core`.
- A fatia `sync-core` e suas tarefas estão concluídas: `specs/001-sync-protocol/tasks.md`.
- Workspace pnpm configurado. Node.js 24.13.0, pnpm 10.30.3, TypeScript 7.0.2 e Vitest 5.1.0.
- A raiz Git é esta pasta (`obsidian-sync`), branch `main`, ainda sem commits.
- `.agents/skills/`, incluindo `nestjs-skills`, e `skills-lock.json` já existiam no workspace; preservá-los.

## Restrições e princípios

- Usar Spec-Driven Development; não implementar funcionalidades antes da especificação e do plano serem revisados e aprovados.
- Priorizar consistência, recuperação e prevenção de perda de dados.
- MVP: Markdown, um proprietário por Vault, sem anexos, colaboração em tempo real ou criptografia ponta a ponta.
- Plugin compatível com Desktop e Android; não depender de APIs Node.js/Electron no plugin.
- Backend planejado em Node.js, TypeScript, NestJS, PostgreSQL e Prisma; versões ainda não fixadas.
- Usar monólito modular e evitar camadas, módulos ou dependências sem necessidade concreta.
- Para qualquer funcionalidade NestJS, consultar e aplicar as `nestjs-skills` instaladas no repositório, especialmente as de arquitetura e engenharia profissional, e verificar versões/documentação antes de selecionar APIs.

## Documentos de entrada

- `README.md`: visão geral e mapa da documentação.
- `.specify/memory/constitution.md`: princípios de desenvolvimento.
- `specs/001-sync-protocol/spec.md`: requisitos funcionais e critérios de aceitação do protocolo.
- `specs/001-sync-protocol/plan.md`: plano técnico aprovado e dependências de etapas seguintes.
- `specs/001-sync-protocol/data-model.md`: modelo de domínio inicial.
- `specs/001-sync-protocol/research.md`: análise de decisões críticas e alternativas.
- `specs/001-sync-protocol/tasks.md`: tarefas e status da primeira fatia.
- `specs/001-sync-protocol/analysis.md`: rastreabilidade, checks e limites do que foi implementado.

## Próxima ação

Preparar a próxima especificação para identidade, dispositivos e ciclo de vida de Vaults/API. Não implementar backend NestJS ou plugin com base apenas na especificação de protocolo; obter aprovação da spec e do plano correspondentes. Para qualquer funcionalidade NestJS, consultar `nestjs-skills`.

## Instruções para novas sessões

1. Ler este arquivo e o `README.md`.
2. Consultar a constituição e os documentos da especificação ativa antes de propor alterações.
3. Verificar instruções locais e o estado real do repositório; não presumir que decisões propostas já foram aprovadas.
4. Registrar decisões arquiteturais e alterações relevantes em documentos versionáveis para que sessões futuras não dependam do histórico do chat.
5. Não implementar fora do escopo das tarefas aprovadas; backend NestJS e plugin precisam de especificações próprias aprovadas.
