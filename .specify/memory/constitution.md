# Constituição do projeto Obsidian Sync

## Propósito

Desenvolver um sistema self-hosted de sincronização de notas do Obsidian cuja prioridade é preservar os dados do usuário em cenários offline, concorrentes e de falha.

## Princípios

1. **Integridade antes de velocidade.** Nenhuma alteração concorrente pode ser descartada silenciosamente. Escritas relacionadas a estado e log devem obedecer à mesma fronteira transacional.
2. **Offline-first.** O plugin mantém mudanças locais pendentes de forma persistente e pode reaplicá-las com segurança após reinício ou reconexão.
3. **Idempotência explícita.** Operações repetidas por retries não devem duplicar efeitos.
4. **Ordenação definida pelo servidor.** Cursores não dependem de relógios dos dispositivos; a ordem precisa ser segura perante transações concorrentes e paginação.
5. **Segurança por padrão.** Validar dados recebidos, isolar usuários/Vaults, proteger credenciais e evitar exposição de conteúdo em logs.
6. **Compatibilidade multiplataforma.** O plugin usa APIs suportadas no Obsidian Desktop e Mobile e não depende de Node.js/Electron.
7. **Especificação antes da implementação.** Cada funcionalidade precisa de requisitos e critérios verificáveis, plano técnico e revisão/aprovação antes de código.
8. **Simplicidade deliberada.** Preferir monólito modular, poucas dependências e abstrações justificadas por requisitos concretos.
9. **Contexto durável.** Registrar decisões, estado do trabalho, dependências e instruções de retomada em documentação versionável.
10. **Evolução incremental.** Manter fora do MVP recursos sem necessidade presente, incluindo CRDTs, colaboração em tempo real, object storage, microserviços e criptografia ponta a ponta.

## Práticas de engenharia

- Separar contratos de transporte das regras de domínio quando houver diferença real de responsabilidade.
- Manter o domínio e o motor de sincronização independentes de NestJS, Prisma e da API do Obsidian.
- Organizar o backend como monólito modular por capacidade; cada capacidade é dona das próprias invariantes e escritas.
- Não introduzir CQRS, filas, caches, abstrações de repositório ou novos serviços sem justificar o problema que resolvem.
- Toda decisão que afete consistência, segurança, compatibilidade ou migração deve registrar contexto, alternativas, consequências e validação esperada.
- Funcionalidades NestJS devem seguir as `nestjs-skills` disponíveis no repositório; confirmar as versões instaladas e a documentação compatível na etapa de implementação.

## Escopo inicial

O MVP sincroniza arquivos Markdown entre dispositivos vinculados ao mesmo proprietário e Vault. Anexos, compartilhamento de Vaults, sincronização da pasta `.obsidian`, colaboração em tempo real e criptografia ponta a ponta não fazem parte do escopo inicial.

## Regra de aprovação

Uma especificação e seu plano devem estar revisados e aprovados antes de tarefas de implementação serem executadas. Alterações de código fora desse processo exigem autorização explícita do usuário.
