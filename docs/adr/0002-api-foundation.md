# ADR 0002: API foundation and bootstrap defaults

- **Status:** accepted for the personal MVP
- **Scope:** API, initial persistence model, pairing, and Vault discovery

## Decisions

1. Model one personal owner with multiple devices and Vaults. The database
   retains an owner relation so Vault and device authorization stays explicit.
2. A server-shell command initializes the owner and creates the single
   administrative username/password. The password is stored as a scrypt hash;
   the CLI collects it without terminal echo and requires 12 characters. The
   public installation page uses HTTP Basic authentication to request random,
   one-time pairing codes, which expire after 10 minutes and are stored hashed.
   The server-shell `pairing:create` command remains available as a fallback.
3. Successful pairing issues one random device bearer token. Store only its
   SHA-256 hash; revoke devices from the server shell. Tokens do not expire
   automatically in the personal MVP.
4. Store Markdown as PostgreSQL text, with a 2 MiB UTF-8 limit at the API edge.
5. Normalize relative paths to Unicode NFC and `/`; reject absolute paths,
   backslashes, traversal/empty segments, and `.obsidian` segments. Treat path
   case as significant. Keep tombstones and permit path reuse after deletion.
6. Conflict copies use server UTC time, a sanitized device label, and an
   operation ID suffix. Add a counter if the generated path collides.
7. Pull pages default to 100 changes and cap at 250.
8. Use NestJS 11 and the stable Prisma ORM 7 line; do not adopt the Prisma 8
   release candidate.

## Consequences

- There is no self-service user registration or account recovery flow.
- There is one administrative account per personal owner. Its credentials are
  entered on each pairing-code request; there is no browser session or
  password recovery command in this milestone.
- Administrative password attempts are not rate limited in this milestone.
- A stolen device token remains valid until explicitly revoked.
- This milestone exposes liveness/readiness, pairing, Vault create/list, and
  idempotent note push plus bounded cursor-based pull. User-facing manual
  conflict resolution remains later work.
- Credentials must travel over HTTPS outside loopback. TLS termination is an
  installation concern for the self-hosted deployment milestone.
