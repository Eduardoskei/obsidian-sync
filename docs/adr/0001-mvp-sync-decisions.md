# ADR 0001: MVP synchronization decisions

- **Status:** accepted
- **Scope:** personal self-hosted Obsidian Markdown sync, first milestone

## Context

The system must support offline edits on desktop and Android, survive retries
and process restarts, and preserve concurrent content without depending on
device clocks. The server is trusted until a future end-to-end encryption
milestone.

## Decisions

1. Use stable note IDs and optimistic per-note versions.
2. Use per-Vault transactional cursor allocation serialized by a database row
   lock; write the note, change record, and idempotency result atomically.
3. Use REST push/pull with bounded incremental pages.
4. Preserve stale content edits as conflict notes. Keep the canonical server
   note unchanged. Stale rename/delete operations become manual-resolution
   results and do not mutate the canonical note.
5. Represent deletion as a tombstone.
6. Pair devices and issue individually revocable credentials; no general
   multi-user account product is required for the personal MVP.
7. Keep the plugin in the Web-compatible Obsidian runtime for desktop/mobile.

## Consequences

- Writes within one Vault are serialized in the MVP. This favors correctness
  and a small design over concurrent write throughput.
- Client file application and cursor persistence cannot be atomic together;
  remote application must be replay-safe and startup must reconcile files.
- Rename/delete conflict UX needs a later explicit resolution design.
- Server-side conflict-copy creation must be idempotent and transactional.
