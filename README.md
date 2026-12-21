# Obsidian Sync

Self-hosted, offline-first Markdown synchronization for Obsidian Desktop and
Android. The project is being developed incrementally with data integrity as
the primary constraint.

## Current milestone

Stage 1 defines the sync protocol and implements the pure conflict decision
core. Stage 2 adds the NestJS API, PostgreSQL schema, single-use device
pairing, revocation, health checks, and Vault discovery. The API milestone now
also includes idempotent note push and bounded cursor-based pull. The Obsidian
plugin and user-facing manual conflict resolution remain later milestones.

See [`docs/sync-protocol.md`](docs/sync-protocol.md) and
[`docs/adr/0001-mvp-sync-decisions.md`](docs/adr/0001-mvp-sync-decisions.md).

## Development

Requirements: Node.js 24 and pnpm 10.

```sh
pnpm install
cp .env.example apps/api/.env
pnpm db:up
pnpm --filter @obsidian-sync/api prisma:deploy
pnpm --filter @obsidian-sync/api owner:init
pnpm dev:api
```

In a second terminal, create a temporary pairing code:

```sh
pnpm --filter @obsidian-sync/api pairing:create
```

The code is single-use and expires after 10 minutes. Pairing returns a device
token once. Revoke a device from the server shell with:

```sh
pnpm --filter @obsidian-sync/api device:revoke <device-id>
```

The local PostgreSQL container binds to `127.0.0.1:25432`; API routes are
`GET /health/live`, `GET /health/ready`, `POST /v1/devices/pair`, authenticated
`GET/POST /v1/vaults`, `POST /v1/vaults/:vaultId/notes/push`, and
`GET /v1/vaults/:vaultId/notes/pull`. Swagger UI is at `/docs`; the OpenAPI
JSON is at `/docs-json`.

Validation commands:

```sh
pnpm test
pnpm test:integration # requires PostgreSQL and applied Prisma migrations
pnpm typecheck
pnpm --filter @obsidian-sync/api build
pnpm --filter @obsidian-sync/api openapi:check
```

See [the Git workflow](docs/git-workflow.md). All pull requests target
`development`; CI validates the workspace, tests, Prisma schema, and API build.
