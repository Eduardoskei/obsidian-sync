# ADR 0003: Binary Vault files

- **Status:** accepted
- **Scope:** extending the personal MVP to sync non-Markdown files

## Context

Obsidian Vaults commonly include images, PDFs, and other files referenced by
Markdown notes. The original sync implementation stores Markdown text and does
not transfer those attachments.

## Decisions

1. Sync every regular Vault file except paths under `.obsidian` and `.trash`.
   Markdown stays on the text operation API; other file types use binary
   operations.
2. Store binary bytes in PostgreSQL `BYTEA` so note metadata, bytes, cursor
   changes, and idempotency receipts can commit in one transaction.
3. Limit each binary file to 50 MiB. Uploads use `application/octet-stream`;
   pull change records carry metadata and clients download the exact requested
   file version separately.
4. Store binary SHA-256, byte size, stable file ID, path, version, and tombstone
   metadata with the existing file record. Preserve stale binary edits as
   conflict copies using the same server-generated path policy as Markdown.
5. Persist binary operation bytes in the plugin outbox as Base64 so retries can
   replay the exact operation after a network failure or process restart.

## Consequences

- Database storage and backups grow with binary Vault contents. Server deploys
  must support request bodies up to 50 MiB, plus HTTP and database overhead.
- Binary data is not diffed, compressed, or end-to-end encrypted by this
  milestone. Every accepted update stores the full file.
- The local plugin data file can grow while large binary operations are pending
  in the outbox.
- Changing a file between `.md` and a non-Markdown extension is represented as
  deleting the old file identity and creating a new one.
