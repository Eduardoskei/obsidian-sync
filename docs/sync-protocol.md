# Sync protocol, MVP

## Scope

- One personal owner; multiple revocable devices; one or more private Vaults.
- All regular Vault files except `.obsidian` and `.trash`, including Markdown
  notes and binary attachments. Each file has a stable ID independent of its path.
- REST push/pull; no real-time collaboration or end-to-end encryption.
- The server is authoritative for accepted versions and change ordering.

## Operation envelope

Every operation has a globally unique `opId`, the source `deviceId`, a stable
`noteId`, a kind, and (except create) a `baseVersion`. Create uses version 1 and
`baseVersion: null`. Markdown updates carry the full text. Binary creates and
updates carry raw bytes and are limited to 50 MiB. Rename carries a new relative
path; delete carries no content. Paths are relative to the Vault.
The API must reject absolute paths, traversal segments, and `.obsidian` paths.

## Push semantics

1. Authenticate and authorize the device for the Vault.
2. Look up `(deviceId, opId)`. If found, return the exact stored result.
3. Lock the Vault's transactional cursor row. This serializes changes within a
   Vault and prevents a later cursor from becoming visible before an earlier
   transaction commits.
4. Compare `baseVersion` with the current note version and make the decision in
   `packages/sync-core`.
5. In the same database transaction, persist the note/tombstone, change record,
   cursor update, and idempotency result. A manually resolvable conflict also
   stores its result so a retry cannot repeatedly reopen it.

Accepted mutations increment the note version. No-op or conflict results do not
change the canonical note version. Each emitted change receives the next
per-Vault cursor. Do not use timestamps or an ordinary PostgreSQL sequence as
the pull ordering guarantee.

## Conflict policy

- Update at the current version: replace content and increment version.
- Stale update or update against a tombstone: preserve the submitted content as
  a new note with a new ID and a deterministic conflict path. Keep the current
  note (or tombstone) unchanged. Persist the original operation result and the
  conflict-note change atomically.
- Current delete: set a tombstone and increment version; retain identity/path.
- Stale delete: leave the current note unchanged and return
  `manual-resolution` with the current snapshot.
- Current rename: update path and increment version.
- Stale rename or rename against a tombstone: leave the canonical path
  unchanged and return `manual-resolution` including the attempted path.
- Repeated delete of an existing tombstone can return `already-deleted`.
- Duplicate stable note ID on create is rejected; a path collision is a
  separate conflict case and must preserve content rather than overwrite.

## Pull and cursor guarantee

A pull request supplies `afterCursor` and a bounded page size. At request start,
the server captures the Vault's highest committed cursor as `upperBound`, then
returns ordered changes in `(afterCursor, upperBound]`. The response contains
`upperBound`, `nextCursor`, changes, and `hasMore`. For a non-empty page,
`nextCursor` is the last returned event cursor. An empty page advances to the
captured `upperBound`. New commits after the captured bound are read on a later
pull. Per-Vault serialized writes ensure a visible cursor cannot hide a lower
cursor that commits later.

The client persists the returned cursor only after it has applied every change
through `nextCursor`. Binary change records contain metadata and a content hash;
the client downloads raw bytes before applying the change and checkpointing the
cursor. Applying a remote change must be safe to repeat after a crash. Conflict
copies are ordinary file snapshots with their own stable IDs.

## Local durability and startup

Persist an operation to the local outbox before sending it. Keep it until the
server returns a durable idempotent result. On startup, scan visible files,
reconcile them against local file-ID/path/hash state, then pull from the
persisted cursor. Ignore `.obsidian` and `.trash`. If both sides have untracked
files on the first sync, show a preview and ask the user to merge or cancel.
The merge associates exact path-and-hash matches with remote IDs, uploads
local-only files, downloads remote-only files, and preserves differing content
at a colliding path as a local conflict copy. The remote version remains at the
original path. Cancel performs no writes. The plugin must suppress its own
remote writes from becoming new local operations, while still reconciling after
a crash between file application and cursor persistence.

The Obsidian plugin starts a sync when the Vault opens and, by default, five
seconds after a local file is created, modified, renamed, or deleted.
The setting can be disabled. The plugin does not poll the server periodically;
remote changes are discovered at startup, during a sync triggered by a local
change, or when the user starts a sync manually.

## Defaults selected for the API milestone

- Conflict paths use `name (conflict from <device> <UTC time> <op suffix>).md`;
  the server uses UTC time and adds a numeric suffix if that path already
  exists.
- Normalize paths to Unicode NFC and `/` separators; reject absolute paths,
  backslashes, empty, `.` and `..` segments, and any `.obsidian` segment
  case-insensitively. Path uniqueness is case-sensitive in the MVP.
- Maximum Markdown body size is 2 MiB UTF-8 and binary file size is 50 MiB;
  pull defaults to 100 records and caps a page at 250.
- Pairing codes are random, single-use, and valid for 10 minutes. Device tokens
  are random, stored only as SHA-256 hashes on the server, and do not expire
  automatically; revoke a device and pair it again to rotate its credential.
- An administrative username/password is provisioned once by the server CLI;
  store its password as a scrypt hash. The public installation page sends those
  credentials via HTTP Basic to `POST /v1/admin/pairing-codes` on the selected
  server. The endpoint requires HTTPS remotely, returns the one-time code once,
  and is available to browser origins through CORS. No admin session is stored.
- Device token and local sync state are stored in plugin data without encryption.
