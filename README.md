# Obsidian Sync

Self-hosted, offline-first Markdown synchronization for Obsidian Desktop and
Android. The project is being developed incrementally with data integrity as
the primary constraint.

## Current milestone

Stage 1 defines the sync protocol and implements the pure conflict decision
core. Stage 2 adds the NestJS API, PostgreSQL schema, single-use device
pairing, revocation, health checks, and Vault discovery. The API milestone now
also includes idempotent note push and bounded cursor-based pull. Stage 3 has
started with an Obsidian plugin that pairs a device, selects a remote Vault,
and syncs all regular Vault files except `.obsidian` and `.trash`, including
Markdown notes and binary attachments such as images and PDFs. Binary files up
to 50 MiB are stored in PostgreSQL and transferred as raw bytes.
Renames are recorded while the plugin is loaded; when a rename cannot be
identified safely, sync stops instead of guessing. Remote deletions go to the
device's trash. Server conflicts that require manual resolution remain pending
in the outbox and can be resolved from plugin settings by keeping the server
version or retrying the local change against the latest server version. On
first sync, if both Vaults already contain files, the plugin shows a merge
preview with file counts and path collisions. **Merge Vaults** imports both
sides, links files that have the same path and content, and preserves differing
path collisions as conflict copies while keeping the remote file at its path.
**Cancel** leaves both Vaults unchanged.
The public installation page can generate a one-time pairing code for a
self-hosted server after the administrative account is configured.
After pairing, the plugin syncs when the Vault opens and, by default, five
seconds after a local file is created, modified, renamed, or deleted.
This automatic behavior can be disabled in plugin settings. The plugin does
not poll for remote changes; it discovers them on startup, after a local change
triggers a sync, or when **Sync now** is used.

See [`docs/sync-protocol.md`](docs/sync-protocol.md),
[`docs/adr/0001-mvp-sync-decisions.md`](docs/adr/0001-mvp-sync-decisions.md),
[`docs/adr/0002-api-foundation.md`](docs/adr/0002-api-foundation.md),
[`docs/adr/0003-binary-vault-files.md`](docs/adr/0003-binary-vault-files.md), and
[`docs/adr/0004-initial-vault-merge.md`](docs/adr/0004-initial-vault-merge.md).

## Development

Requirements: Node.js 24 and pnpm 10.

```sh
pnpm install
cp .env.example apps/api/.env
pnpm db:up
pnpm --filter @obsidian-sync/api prisma:deploy
pnpm --filter @obsidian-sync/api owner:init
pnpm --filter @obsidian-sync/api admin:create <username>
pnpm dev:api
```

The one administrative account is stored with a scrypt password hash. The CLI
prompts for the password without echo and asks for confirmation; choose at
least 12 characters. This version has no administrative password recovery.
The public installation page can use these credentials to request a one-time
pairing code from this server. The page sends the credentials for that request
only; it does not save them.

If you prefer the server shell, create a temporary pairing code directly:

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
`POST /v1/admin/pairing-codes` with HTTP Basic, `GET/POST /v1/vaults`,
`POST /v1/vaults/:vaultId/notes/push`, and
`GET /v1/vaults/:vaultId/notes/pull`, `POST /v1/vaults/:vaultId/notes/files/push`,
and `GET /v1/vaults/:vaultId/notes/files/:noteId/content`. Binary file bodies
are limited to 50 MiB. Swagger UI is at `/docs`; the OpenAPI
JSON is at `/docs-json`. The API reflects request origins for CORS so the
public installation page can call the self-hosted server. Pairing-code
generation still requires the administrative username and password. Any reverse
proxy in front of the API must allow request bodies of at least 50 MiB.

Validation commands:

```sh
pnpm test
pnpm test:integration # requires PostgreSQL and applied Prisma migrations
pnpm typecheck
pnpm --filter @obsidian-sync/api build
pnpm --filter @obsidian-sync/api openapi:check
pnpm --filter @obsidian-sync/obsidian-plugin typecheck
pnpm build:plugin
```

For plugin development, use a separate Obsidian test Vault. Build the plugin,
then copy `apps/vault-sync/manifest.json` and `apps/vault-sync/main.js` into
`.obsidian/plugins/vault-sync/` in that test Vault. Enable **Vault Sync** under
Community plugins. Pair the device, then create a remote Vault from plugin
settings or refresh and select an existing one. Creating a Vault adds it to the
list without selecting it; select it before using **Sync now**. Once paired
and associated with a remote Vault, the plugin also syncs automatically when
the Vault finishes opening and after local
file changes when automatic sync is enabled. Sync only runs while Obsidian
is open; if startup sync fails, it reports the failure and tries again the next
time the Vault opens. The plugin stores its device token and pending note
operations with its local plugin data without encryption.

The Vite download page can be previewed locally with:

```sh
pnpm dev:download-site
```

Vercel runs `pnpm package:download-site` to compile the plugin, create
`vault-sync.zip`, and build the static site into `apps/download-site/dist`.
Connect the Git repository to Vercel with the repository root as the project
root; `vercel.json` contains the build and output settings. Each deployment
publishes the ZIP generated from that revision of the plugin.

For testing against a development API over a private LAN IP, build with
`pnpm --filter @obsidian-sync/obsidian-plugin build:dev`. This development
build permits HTTP only for private IP addresses. The regular plugin build
continues to require HTTPS for non-loopback servers.

See [the Git workflow](docs/git-workflow.md). All pull requests target
`development`; CI validates the workspace, tests, Prisma schema, and API build.
