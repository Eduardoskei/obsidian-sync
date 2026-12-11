# Especificação 001: Protocolo de sincronização

**Estado:** aprovada como baseline do MVP em 2026-12-11
**Objetivo:** definir o comportamento que protege notas e operações quando dispositivos sincronizam online, offline ou concorrentemente.

## Escopo

Esta especificação define invariantes de domínio e comportamento observável do protocolo bidirecional para notas Markdown. Ela não fixa ainda rotas HTTP, formato final de payloads, esquema Prisma, biblioteca de autenticação ou detalhes de interface do plugin.

Inclui identidade estável de notas, versões, operações idempotentes, pull incremental por cursor, estado offline, reconciliação, bootstrap e preservação de conflitos. Renomeação e exclusão lógica são cobertas como operações do protocolo, embora sua implementação possa ser planejada em uma especificação posterior.

## Atores

- **Dispositivo:** instalação do plugin associada a um usuário e a um Vault remoto.
- **Servidor:** autoridade sobre versões atuais, ordem do log por Vault, deduplicação de operações e autorização.
- **Plugin:** captura mudanças locais, mantém fila persistente, envia operações e aplica mudanças remotas.

## Requisitos funcionais

### US1 — Sincronizar mudanças locais

1. O plugin MUST registrar uma operação local pendente antes de depender de conectividade para entregá-la.
2. Cada operação MUST possuir identificador único estável durante retries e identificar dispositivo, Vault, nota, tipo e versão-base quando aplicável.
3. O servidor MUST validar autenticação, autorização, formato, limites e associação da nota ao Vault antes de aplicar a operação.
4. O servidor MUST registrar a mudança e atualizar o estado da nota atomicamente.
5. Reenviar uma operação já concluída MUST retornar resultado idempotente sem reaplicar seu efeito.
6. O plugin MUST remover uma operação da fila somente após persistir uma confirmação terminal do servidor.

### US2 — Obter mudanças remotas

1. Cada Vault MUST possuir uma sequência/cursor definida pelo servidor, independente de timestamps dos dispositivos.
2. Pull MUST retornar mudanças posteriores ao cursor solicitado em ordem estável e com mecanismo de continuação quando o resultado exceder o limite do lote.
3. A atribuição de posição no log MUST impedir que uma transação confirmada tardiamente fique atrás de um cursor que outro dispositivo já avançou.
4. Mudanças e avanço do estado autoritativo da nota MUST ser atômicos no servidor.
5. O plugin MUST persistir alterações locais recebidas com segurança antes de persistir o cursor que confirma sua aplicação.
6. Se a aplicação de uma página falhar parcialmente, o plugin MUST conseguir retomá-la sem perder alterações nem corromper notas.

### US3 — Preservar alterações concorrentes

1. Uma operação de conteúdo MUST informar a versão-base que o dispositivo editou.
2. Se a versão-base estiver desatualizada, o servidor MUST identificar conflito e preservar tanto o conteúdo atual quanto o conteúdo enviado.
3. O servidor MUST NOT substituir silenciosamente uma versão por outra em conflito.
4. A resposta MUST permitir ao cliente identificar a operação, o conteúdo/versão conflitante e a versão corrente necessária para continuar.
5. A materialização de uma cópia de conflito no Vault local MUST evitar sobrescrever arquivos existentes.

### US4 — Criar e inicializar um Vault

1. O primeiro dispositivo associado a um Vault MUST estabelecer uma base remota identificável.
2. A reconciliação inicial MUST associar caminhos locais a IDs estáveis sem duplicar notas já existentes no servidor.
3. Se duas inicializações concorrentes apresentarem conteúdo distinto para o mesmo caminho lógico, o sistema MUST preservar ambos os conteúdos ou interromper com conflito explícito.
4. Reiniciar o plugin ou o Obsidian MUST preservar fila, IDs locais e estado necessário para retomar a sincronização.

### US5 — Mover e excluir notas

1. Renomear ou mover uma nota MUST manter seu ID estável e atualizar seu caminho como uma operação versionada.
2. Excluir uma nota MUST criar tombstone remoto associado ao ID e à versão, em vez de simplesmente apagar o histórico necessário à sincronização.
3. Um dispositivo com estado antigo MUST receber a exclusão e não restaurar a nota apenas por ainda possuir uma cópia local.
4. Conflitos entre exclusão, edição e movimento MUST preservar conteúdo e ser reportados como conflitos; não podem resultar em perda silenciosa.

### US6 — Restringir o conteúdo sincronizado

1. O MVP MUST sincronizar arquivos Markdown elegíveis fora da pasta `.obsidian`.
2. O plugin MUST ignorar configurações internas do Obsidian, plugins e arquivos não incluídos no escopo.
3. Toda operação MUST ser limitada ao Vault autorizado e a caminhos relativos válidos.

## Critérios de aceitação

- Uma edição enviada duas vezes com o mesmo ID de operação gera um único efeito e um único resultado terminal.
- Com operações concorrentes no mesmo Vault, um pull que avance seu cursor não omite uma transação que venha a ser confirmada depois.
- Se o plugin for encerrado entre aplicar um arquivo remoto e persistir o cursor, a próxima execução converge por replay seguro.
- Uma edição baseada em versão antiga preserva o conteúdo submetido e o conteúdo corrente.
- Um dispositivo offline por período prolongado recebe tombstone e não restaura a nota excluída.
- Uma renomeação mantém a identidade da nota e não cria uma segunda nota por acidente.
- Uma falha/retry durante a inicialização não duplica notas nem perde conteúdo local divergente.
- Arquivos em `.obsidian` e arquivos fora do escopo não são enviados.

## Requisitos de qualidade

- **Consistência:** gravação da nota, incremento de versão, registro de mudança e resultado idempotente pertencem a uma unidade atômica no servidor.
- **Segurança:** autorização é verificada para cada operação; payloads são validados e os limites MVP estão definidos nesta especificação.
- **Recuperação:** estado pendente sobrevive ao encerramento do app; replay não depende de conexão contínua.
- **Portabilidade:** regras do protocolo não dependem de filesystem ou relógio específicos de uma plataforma.
- **Auditabilidade:** mudanças remotas têm origem, operação, versão e cursor rastreáveis sem incluir credenciais em logs.

## Cenários de falha obrigatórios

- Resposta de push perdida depois do commit do servidor.
- Reenvio concorrente da mesma operação.
- Queda do servidor antes ou durante a transação.
- Aplicação local interrompida no meio de uma página de pull.
- Reinício do plugin com fila persistida e cursor parcialmente atualizado.
- Duas escritas concorrentes para a mesma nota ou caminho.
- Dispositivo revogado com operações ainda pendentes.
- Dispositivo desconectado por tempo suficiente para acumular exclusões e renomeações.

## Fora de escopo

Anexos, sincronização de configurações, edição colaborativa em tempo real, CRDTs, OT, WebSockets, compartilhamento entre usuários, object storage e criptografia ponta a ponta.

## Decisões de baseline do MVP

1. **Path:** usar `/`, normalizar segmentos Unicode para NFC, preservar maiúsculas/minúsculas e rejeitar caminhos absolutos, segmentos vazios, `.`/`..`, NUL e qualquer segmento `.obsidian` (comparação sem distinção de caixa). Unicidade considera o path NFC exato entre notas ativas. Colisão gera erro/conflito explícito, nunca sobrescrita.
2. **Bootstrap:** a configuração exige escolha explícita entre criar um Vault remoto a partir deste dispositivo ou associar-se a um Vault existente. Um Vault local vazio associado a um remoto faz pull inicial. Um Vault local não vazio exige confirmação explícita de importação/merge; path e conteúdo iguais podem ser associados, divergências são preservadas como conflito.
3. **Conflict Copy:** o servidor cria nova nota com ID próprio e nome determinístico no mesmo diretório: `<nome> (conflito <device-id-curto>-<operation-id-curto>).md`, adicionando sufixo numérico em colisão. Edição/move obsoletos preservam snapshot submetido como cópia; delete obsoleto mantém a nota atual e retorna conflito sem criar tombstone.
4. **Tombstones:** não coletar tombstones nem eventos do log no MVP. Dispositivos revogados não podem enviar operações; o cliente preserva sua fila local e informa o usuário para exportação ou nova associação explícita.
5. **Persistência do plugin:** usar o armazenamento JSON da API do plugin Obsidian para metadados e fila MVP. Persistir a fila antes do envio e o cursor após aplicação local. Replay e reconciliação cobrem interrupções; falha de persistência bloqueia avanço e não descarta operações.
6. **Limites:** máximo de 5 MiB UTF-8 por nota e 100 operações por requisição de push/pull. Exceder o limite gera erro recuperável e preserva a operação local. Não há quota fixa para a fila local; indisponibilidade de armazenamento bloqueia sincronização sem descarte.
7. **Push em lote:** cada operação tem transação e resultado individual; processar em ordem de entrada e devolver aplicada, duplicada, conflito ou erro. Um erro não reverte operações anteriores do lote. O cliente remove somente operações com resultado terminal confirmado.

## Critérios adicionais decorrentes das decisões

- O mesmo `operationId` com payload diferente MUST ser rejeitado.
- Paths equivalentes após NFC MUST ser tratados como o mesmo caminho; diferenças apenas de caixa continuam distintas no escopo Arch Linux/Android.
- O servidor MUST gerar IDs e paths de cópias de conflito de forma determinística perante retry.
- Exceder o limite de nota ou lote MUST deixar a operação recuperável no dispositivo, com motivo visível.
- O primeiro dispositivo MUST confirmar criação/importação do Vault; o segundo dispositivo não inicia upload automático de Vault local não vazio.

## Glossário

- **Operação:** intenção identificada de criar, alterar, mover ou excluir uma nota.
- **Versão-base:** versão remota conhecida quando a edição local começou.
- **Cursor:** posição opaca/monotônica no log de mudanças de um Vault.
- **Tombstone:** registro de exclusão que continua visível a dispositivos atrasados.
- **Conflict Copy:** cópia preservada de conteúdo que não pôde substituir a versão corrente.
