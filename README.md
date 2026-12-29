# Obsidian Sync

Sincronização própria e offline-first de arquivos do Obsidian para Desktop e
Android. O projeto está sendo desenvolvido por etapas, com foco principal na
integridade dos dados.

## Etapa atual

A etapa 1 define o protocolo de sincronização e implementa o núcleo puro de
decisão de conflitos. A etapa 2 adiciona a API NestJS, o esquema PostgreSQL, o
pareamento de uso único, a revogação de dispositivos, as verificações de saúde
e a descoberta de Vaults. A API também oferece envio idempotente de operações
de arquivos e busca incremental limitada por cursor.

A etapa 3 implementa um plugin do Obsidian que pareia o dispositivo, seleciona um
Vault remoto e sincroniza todos os arquivos regulares do Vault, exceto os que
estão em `.obsidian` e `.trash`. Isso inclui notas Markdown e anexos binários,
como imagens e PDFs. Arquivos binários de até 50 MiB são armazenados no
PostgreSQL e transferidos como bytes.

Renomeações são registradas enquanto o plugin está carregado. Quando não é
possível identificar uma renomeação com segurança, a sincronização para em vez
de adivinhar. Exclusões remotas vão para a lixeira do dispositivo. Conflitos do
servidor que exigem resolução manual ficam pendentes na outbox. Eles podem ser
resolvidos nas configurações do plugin, mantendo a versão do servidor ou
tentando novamente a alteração local sobre a versão mais recente.

No primeiro sync, se os dois Vaults já tiverem arquivos, o plugin mostra uma
prévia com a quantidade de arquivos e colisões de caminho. **Mesclar Vaults**
importa os dois lados, associa arquivos com o mesmo caminho e conteúdo e
preserva versões diferentes em colisões como cópias de conflito, mantendo o
arquivo remoto no caminho original. **Cancelar** deixa os dois Vaults sem
alterações.

A página pública de instalação pode gerar um código de pareamento de uso único
para um servidor próprio, depois que a conta administrativa estiver configurada.
Após o pareamento, o plugin sincroniza quando o Vault abre e, por padrão, cinco
segundos depois da criação, alteração, renomeação ou exclusão de um arquivo.
Esse comportamento pode ser desativado nas configurações do plugin. O plugin
não consulta o servidor periodicamente: encontra mudanças remotas ao iniciar,
depois que uma mudança local dispara o sync ou quando a pessoa usa **Sincronizar
agora**.

Consulte o [protocolo de sincronização](docs/sync-protocol.md), as [decisões do
MVP](docs/adr/0001-mvp-sync-decisions.md), a [base da API](docs/adr/0002-api-foundation.md),
os [arquivos binários](docs/adr/0003-binary-vault-files.md) e a [mesclagem no
primeiro sync](docs/adr/0004-initial-vault-merge.md). O [registro de validação
manual](docs/validacao-manual.md) resume os fluxos exercitados no Desktop e no
Android e os resultados confirmados.

## Desenvolvimento

Requisitos: Node.js 24 e pnpm 10.

```sh
pnpm install
cp .env.example apps/api/.env
pnpm db:up
pnpm --filter @obsidian-sync/api prisma:deploy
pnpm --filter @obsidian-sync/api owner:init
pnpm --filter @obsidian-sync/api admin:create <username>
pnpm dev:api
```

Antes de iniciar a API, substitua o valor de exemplo de
`DEVICE_TOKEN_RESPONSE_KEY` em `apps/api/.env` por 32 bytes aleatórios
codificados em Base64 URL. Gere o valor com:

```sh
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url') + '\\n')"
```

A chave precisa permanecer igual entre reinicializações e deploys. Ela cifra
respostas de renovação por cinco minutos para permitir repetição idempotente.
Guarde uma cópia segura; sem ela, a API não inicia.

A única conta administrativa é armazenada com uma senha derivada por scrypt. O
CLI pede a senha sem exibi-la no terminal e solicita confirmação; use pelo
menos 12 caracteres. Redefina a senha pelo shell do servidor com
`pnpm --filter @obsidian-sync/api admin:password-reset`; o comando invalida
códigos de pareamento ainda não usados. A página pública de instalação pode usar essas credenciais para
solicitar um código de pareamento de uso único a este servidor. A página envia
as credenciais somente durante essa solicitação e não as salva.

Se preferir usar o shell do servidor, crie um código de pareamento temporário:

```sh
pnpm --filter @obsidian-sync/api pairing:create
```

O código pode ser usado uma vez e expira em 10 minutos. O pareamento retorna um
token de acesso válido por 15 minutos e um refresh token válido por 30 dias de
inatividade, com validade absoluta de 180 dias. O plugin renova e rotaciona os
tokens automaticamente. Para revogar um dispositivo pelo shell do servidor:

```sh
pnpm --filter @obsidian-sync/api device:revoke <device-id>
```

O contêiner PostgreSQL local fica disponível em `127.0.0.1:25432`. As rotas da
API são `GET /health/live`, `GET /health/ready`, `POST /v1/devices/pair`,
`POST /v1/devices/refresh`, `POST /v1/devices/upgrade`,
`POST /v1/admin/pairing-codes` (autenticada com HTTP Basic), `GET /v1/vaults`,
`POST /v1/vaults`, `POST /v1/vaults/:vaultId/notes/push`,
`GET /v1/vaults/:vaultId/notes/pull`,
`POST /v1/vaults/:vaultId/notes/files/push` e
`GET /v1/vaults/:vaultId/notes/files/:noteId/content`. O corpo de cada arquivo
binário pode ter até 50 MiB. A interface Swagger está em `/docs` e o JSON
OpenAPI, em `/docs-json`. A API reflete a origem das solicitações para que a
página pública de instalação possa chamá-la por CORS. A criação do código de
pareamento ainda exige o nome de usuário e a senha administrativos. Qualquer
proxy reverso diante da API precisa aceitar corpos de solicitação de pelo menos
50 MiB.

Comandos de validação:

```sh
pnpm test
pnpm test:integration # requer PostgreSQL e migrations aplicadas
pnpm typecheck
pnpm --filter @obsidian-sync/api build
pnpm --filter @obsidian-sync/api openapi:check
pnpm --filter @obsidian-sync/obsidian-plugin typecheck
pnpm build:plugin
```

Para desenvolver o plugin, use um Vault de teste separado no Obsidian. Compile o
plugin e copie `apps/vault-sync/manifest.json` e
`apps/vault-sync/main.js` para `.obsidian/plugins/vault-sync/` nesse Vault.
Ative **Vault Sync** em **Plugins da comunidade**. Faça o pareamento e, nas
configurações do plugin, crie um Vault remoto ou atualize a lista e selecione um
existente. Criar um Vault o adiciona à lista, mas não o seleciona; selecione-o
antes de usar **Sincronizar agora**. Depois que o dispositivo estiver pareado e
associado a um Vault remoto, o plugin também sincroniza ao terminar de abrir o
Vault e após alterações locais quando a sincronização automática está ativada.
O sync só funciona enquanto o Obsidian estiver aberto. Se o sync ao iniciar
falhar, o plugin informa a falha e tenta novamente na próxima abertura do Vault.
Os tokens ficam no `SecretStorage` do Obsidian. O estado de sincronização, que
inclui operações pendentes, é cifrado com AES-GCM antes de ser salvo pelo
plugin. Na primeira abertura após a atualização, dados antigos são migrados
automaticamente.

A página de download Vite pode ser aberta localmente com:

```sh
pnpm dev:download-site
```

O Vercel executa `pnpm package:download-site` para compilar o plugin, criar
`vault-sync.zip` e gerar o site estático em `apps/download-site/dist`. Configure
o repositório Git no Vercel com a raiz do repositório como raiz do projeto; o
arquivo `vercel.json` contém as opções de build e saída. Cada publicação
disponibiliza o ZIP gerado a partir daquela revisão do plugin.

Para testar com uma API de desenvolvimento em um IP privado da rede local,
compile com `pnpm --filter @obsidian-sync/obsidian-plugin build:dev`. Essa
compilação de desenvolvimento permite HTTP somente para IPs privados da LAN. A
compilação normal do plugin continua exigindo HTTPS para servidores fora do
loopback.

Consulte o [fluxo de Git](docs/git-workflow.md). Pull requests devem ter como
destino `development`; o CI valida o workspace, os testes, o esquema Prisma e o
build da API.
