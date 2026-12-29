# Obsidian Sync

## Sobre

Plugin e API auto-hospedada para sincronizar Vaults do Obsidian entre Desktop e
Android.

## Funcionalidades

- Sincroniza notas Markdown e anexos de até 50 MiB; ignora `.obsidian` e `.trash`.
- Mantém operações locais pendentes quando o dispositivo está offline.
- Preserva edições concorrentes e permite resolver conflitos de renomeação e exclusão.
- Pareia dispositivos com credenciais revogáveis e cifra o estado local do plugin.

## Requisitos

- Node.js 24
- pnpm 10
- Docker, para o PostgreSQL local

## Iniciar o servidor local

```sh
pnpm install
cp .env.example apps/api/.env
pnpm db:up
pnpm --filter @obsidian-sync/api prisma:deploy
pnpm --filter @obsidian-sync/api owner:init
pnpm --filter @obsidian-sync/api admin:create <username>
pnpm dev:api
```

Antes de iniciar, configure `DEVICE_TOKEN_RESPONSE_KEY` em `apps/api/.env` com
32 bytes aleatórios codificados em Base64 URL. Gere o valor com:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Mantenha essa chave igual entre reinicializações e deploys. O CLI de criação da
conta administrativa solicita a senha no terminal.

## Instalar e usar o plugin

Compile e copie os arquivos para um Vault de teste:

```sh
pnpm build:plugin
VAULT_PATH="/caminho/do/vault-de-teste"
mkdir -p "$VAULT_PATH/.obsidian/plugins/vault-sync"
cp apps/vault-sync/manifest.json apps/vault-sync/main.js "$VAULT_PATH/.obsidian/plugins/vault-sync/"
```

Ative **Vault Sync** no Obsidian, informe o endereço do servidor e pareie o
dispositivo. Gere um código de pareamento pelo terminal do servidor:

```sh
pnpm --filter @obsidian-sync/api pairing:create
```

Depois, selecione um Vault remoto nas configurações e sincronize. O plugin
sincroniza ao abrir o Vault e, se ativada, após alterações locais; também há a
ação **Sincronizar agora**. Use HTTPS para servidores fora do próprio
dispositivo.

## Desenvolvimento e verificações

```sh
pnpm test
pnpm test:integration # requer PostgreSQL e migrations aplicadas
pnpm typecheck
pnpm --filter @obsidian-sync/api openapi:check
pnpm --filter @obsidian-sync/api build
pnpm build:plugin
```
