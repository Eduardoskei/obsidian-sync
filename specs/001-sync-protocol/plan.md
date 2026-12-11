# Plano técnico 001: Protocolo de sincronização

**Estado:** aprovado como baseline do MVP em 2026-12-11.
**Base:** `spec.md`; decisões e limites registrados em `research.md`.

## Decisão arquitetural proposta

Usar um monólito modular NestJS no backend e um plugin Obsidian multiplataforma. Manter `packages/contracts` para schemas/tipos compartilhados e `packages/sync-core` para regras puras do protocolo, sem dependência de NestJS, Prisma ou Obsidian.

### Limites de responsabilidade

- **`apps/api`:** adaptadores REST, autenticação/autorização, orquestração de casos de uso e persistência PostgreSQL.
- **Capacidade Sync no backend:** propriedade de versões, operações, idempotência, conflito, cursor e log; realiza gravações transacionais.
- **Capacidade Identity/Vaults:** propriedade de usuários, dispositivos, vínculo dispositivo-Vault e autorização correspondente.
- **`packages/contracts`:** contratos validados na fronteira HTTP; não importar classes do NestJS nem tipos do Prisma.
- **`packages/sync-core`:** transições e regras determinísticas, testáveis sem infraestrutura; não importar APIs do Obsidian.
- **`apps/plugin`:** adaptador da Obsidian API, armazenamento do plugin, fila, transporte HTTP e UI de estado.

Os nomes finais dos módulos podem mudar quando a especificação de identidade e Vaults for elaborada. Não criar módulos por tabela ou pastas por camada sem necessidade concreta.

## Stack proposta

- Runtime backend: Node.js + TypeScript + NestJS.
- Persistência: PostgreSQL + Prisma.
- Transporte: REST/HTTPS.
- Plugin: TypeScript, Obsidian Plugin API e esbuild.
- Monorepo: pnpm + Turborepo.
- Ferramentas propostas no contexto: Biome, Docker Compose, Vitest e GitHub Actions.
- Gestão de especificações: GitHub Spec Kit.

Versões do NestJS, adapter HTTP e detalhes de compilação ainda não foram fixados; selecionar versões suportadas e compatíveis ao iniciar a especificação/implementação correspondente.

## Perfil de implementação registrado

- Raiz Git confirmada em `obsidian-sync`; branch `main`, ainda sem commits.
- Node.js disponível: `v24.13.0`.
- pnpm disponível: `10.30.3`.
- Biome, NestJS e Prisma ainda não estão instalados/configurados.
- Usar versões compatíveis fixadas no lockfile; não depender de instalação global.
- TypeScript 7.0.2 e Vitest 5.1.0 foram adicionados ao workspace e fixados no `pnpm-lock.yaml`.
- Turborepo foi adiado até haver múltiplos pacotes executáveis; os scripts recursivos do pnpm bastam para a fatia atual.

## Escrita e ordenação no servidor

Cada push deve ser tratado em transação curta que:

1. autentica/autoriza o usuário e o dispositivo para o Vault;
2. procura `operationId` já processado e devolve o resultado gravado se houver;
3. serializa a atribuição de cursor para aquele Vault;
4. compara a versão-base com a versão corrente;
5. aplica a mudança ou registra o resultado de conflito preservando os dados;
6. grava estado da nota/tombstone, versão, evento de log e resultado idempotente atomicamente.

Decisão de baseline: contador transacional no registro do Vault, atualizado dentro da transação que persiste a mudança. O bloqueio da linha do Vault serializa escritores do mesmo Vault e permite que outros Vaults progridam independentemente. Não usar apenas `SERIAL`/sequence como cursor de pull: lacunas são permitidas e a alocação numérica não equivale à ordem de commit. Confirmar detalhes com teste de concorrência real no PostgreSQL antes de liberar essa parte.

Push em lote deve produzir um resultado por operação, mas a unidade de atomicidade proposta é uma operação, não o lote inteiro. A API deve devolver resultados terminais e erros recuperáveis distinguíveis. O formato ainda precisa ser fechado.

## Pull e aplicação local

- Pull usa cursor do servidor e paginação limitada.
- O cursor do cliente avança somente após todas as alterações retornadas terem sido aplicadas e o estado local necessário estar persistido.
- Uma página repetida é esperada após falha; aplicar repetidamente uma mudança não pode gerar loops nem conteúdo diferente.
- Registrar a origem de mudanças aplicadas pelo sync para não convertê-las em novas operações locais. A estratégia concreta deve considerar eventos assíncronos do Vault e reinicialização.
- Iniciar listeners e fazer reconciliação após o Vault estar carregado; a reconciliação cobre mudanças ocorridas com plugin desativado.
- O plugin não promete sincronização enquanto Android/Obsidian estiver suspenso; sincroniza quando retomar execução.

## Contratos a definir em especificações dependentes

Rotas e JSON ficam para especificação de API. O contrato deve cobrir:

- criação/associação de Vault e dispositivo;
- push com `operationId`, `noteId`, tipo, versão-base e dados;
- resposta por operação: aplicada, duplicada, conflito ou erro;
- pull com cursor, limite e próximo cursor;
- payload de conteúdo ou tombstone para replay;
- erros de autorização, validação, cursor inválido e necessidade de ressincronização.

## Etapas dependentes

1. **Concluído:** implementar e verificar o núcleo puro `packages/sync-core`, conforme `tasks.md`.
2. Especificar identidade, dispositivos e ciclo de vida de Vaults.
3. Especificar contratos REST e persistência transacional do backend NestJS/Prisma.
4. Validar atomicidade, idempotência e ordenação com PostgreSQL real; mocks não comprovam semântica transacional.
5. Especificar armazenamento local, eventos e aplicação de pull do plugin.
6. Integrar plugin e API depois da aprovação das especificações correspondentes.

## Riscos e limites

- O contador por Vault serializa alterações do mesmo Vault; é escolha simples para o MVP, com potencial contenção futura. Medir antes de otimizar.
- Prisma pode precisar de SQL específico para bloqueio/atualização condicional; manter esse SQL na infraestrutura e documentar a transação.
- Não há transação atômica entre PostgreSQL e filesystem local do Obsidian. A recuperação depende de cursor posterior à aplicação e replay idempotente.
- O armazenamento JSON do plugin precisa ser validado nas versões alvo e em interrupções reais; falha não pode descartar nem confirmar estado.
- Tombstones e log crescem sem coleta no MVP; medir e especificar compactação com ressincronização antes de adicionar retenção.
