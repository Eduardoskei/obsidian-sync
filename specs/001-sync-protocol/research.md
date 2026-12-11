# Pesquisa e decisões: protocolo de sincronização

**Estado:** decisões e justificativas da baseline aprovada em 2026-12-11; detalhes de implementação continuam sujeitos à validação indicada.

## 1. Cursor e log ordenado

**Problema:** IDs de sequence podem ter lacunas e são atribuídos antes do commit. Uma transação lenta pode reservar um número menor, enquanto uma posterior confirma e aparece num pull; avançar o cursor nesse intervalo pode ocultar a primeira quando ela finalmente confirmar.

**Alternativas:**

- Sequence global ou `BIGSERIAL`: simples e eficiente, mas não define ordem de commit/visibilidade. Rejeitada como cursor autoritativo.
- Ordenar por timestamp: sujeito a relógios e não resolve commit concorrente.
- Contador transacional por Vault: serializa escritores do mesmo Vault e só fica visível com a transação. Recomendada para MVP.
- Log/stream dedicado: adiciona dependência e operação desnecessárias ao estágio inicial.

**Proposta:** contador por Vault atualizado na mesma transação que nota, log e resultado idempotente. Verificar com concorrência PostgreSQL real; cursor deve ser tratado como opaco pelo cliente. Essa proposta protege mudanças de um Vault e evita contenção global.

## 2. Atomicidade e idempotência

**Proposta:** gravar chave idempotente, mudança de domínio e evento numa mesma transação. Comparar fingerprint quando a chave reaparecer; mesmo ID com conteúdo diferente é erro de protocolo. A resposta original deve ser recuperável após perda de conexão.

**Alternativa rejeitada:** confiar que o cliente não repetirá pedidos; retries e encerramentos tornam essa garantia inviável.

**Questão:** retenção do resultado idempotente deve ser pelo menos igual à janela em que clientes podem reenviar operações. A retenção final deve ser especificada com a política de estado antigo/resync.

## 3. Estado local e crash recovery

**Proposta:** persistir a operação pendente antes do envio; manter no journal até persistir confirmação. Para pull, aplicar mudanças de forma replay-safe e persistir cursor depois dos efeitos locais. Mudanças remotas devem ser marcadas como tais para suprimir feedback de eventos.

**Limite:** filesystem local e armazenamento de dados do plugin não compartilham transação. Evitar prometer atomicidade impossível; projetar protocolo de recuperação e reconciliação.

**Pendente:** testar como a API Obsidian e armazenamento do plugin se comportam nas versões desktop e Android suportadas, incluindo interrupção entre gravações.

## 4. IDs e bootstrap

**Proposta:** UUID de nota independente de path. Primeiro dispositivo cria/importa o estado inicial. Segundo dispositivo faz pull e reconciliação pelo caminho/hash antes de enviar alterações locais.

**Risco:** caminho igual com conteúdo diferente pode representar a mesma nota editada divergentemente ou arquivos distintos deliberadamente iguais. Não deduzir identidade somente por hash ou path sem regra explícita.

**Decisão:** criação/importação e associação a um Vault existente são escolhas explícitas na configuração. Vault vazio associado primeiro faz pull. Vault local não vazio exige confirmação explícita de importação/merge. Bootstrap concorrente do mesmo Vault falha com conflito explícito e reconciliação; não há eleição automática de dispositivo.

## 5. Conflict Copy

**Decisão:** servidor é dono da criação da cópia para que todos os dispositivos observem o mesmo resultado. A cópia recebe novo Note ID, referência `conflictOfNoteId` e nome baseado em IDs curtos de dispositivo/operação; colisões recebem sufixo determinístico. Edição e move obsoletos copiam o snapshot enviado; delete obsoleto preserva a nota atual e retorna conflito explícito.

**Alternativas:**

- Servidor cria uma nova Note com path de conflito: facilita convergência e auditoria, mas acopla regra de nome/path ao backend.
- Cliente cria cópia depois de resposta de conflito: mantém apresentação local, mas resposta precisa conter conteúdo e identidade suficientes; retry/crash durante cópia requer idempotência local.

## 6. Paths e escopo

**Decisão:** NFC, separador `/`, path relativo sem segmentos vazios, `.` ou `..`, NUL, path absoluto ou segmento `.obsidian` (case-insensitive). Preservar caixa e usar unicidade exata após NFC, adequada ao escopo Arch Linux/Android. Path termina em `.md` (comparação sem distinção de caixa); colisões são erros recuperáveis. Reavaliar case-folding se o escopo incluir filesystems case-insensitive.

## 7. Retenção de tombstones

**Decisão:** não coletar tombstones nem eventos do log no MVP. Coleta futura exige snapshot completo/ressincronização para cursores fora da retenção.

**Trade-off:** custo de crescimento de log contra risco de ressurreição de dados. Para início individual/self-hosted, segurança de dados tem prioridade; medir antes de introduzir compactação.

## 8. Compatibilidade Obsidian Mobile

O plugin deve evitar APIs Node.js/Electron e usar superfícies Obsidian compatíveis. Eventos de Vault são úteis, mas startup/reconciliação precisam cobrir período em que o plugin esteve desabilitado e eventos de carregamento inicial. Android suspende aplicativos em background; o MVP não deve depender de processo ativo com o app fechado.

## Referências consultadas

- Documentação Obsidian: [Mobile development](https://docs.obsidian.md/Plugins/Getting%20started/Mobile%20development), [Vault](https://docs.obsidian.md/Plugins/Vault), [Plugin guidelines](https://docs.obsidian.md/oo/plugin).
- PostgreSQL: [Sequence manipulation functions](https://www.postgresql.org/docs/18/functions-sequence.html), [Explicit locking](https://www.postgresql.org/docs/15/explicit-locking.html).
- GitHub Spec Kit: [README e fluxo de SDD](https://github.com/github/spec-kit/blob/main/README.md?plain=1).

## Limites operacionais aprovados

- Conteúdo máximo: 5 MiB UTF-8 por nota.
- Lote máximo: 100 operações por requisição; resultado individual e transação independente por operação.
- Sem quota fixa para fila local MVP; falha de armazenamento bloqueia avanço e nunca autoriza descarte.
- Esses valores são defaults iniciais e podem mudar em especificação posterior com evidência de uso.
