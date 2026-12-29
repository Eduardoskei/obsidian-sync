# ADR 0004: Guided first-sync merge

- **Status:** accepted
- **Scope:** onboarding when both local and remote Vaults already contain files

## Context

The plugin cannot infer stable IDs for files created before pairing. The old
first-sync guard stopped whenever both sides contained files, requiring users
to empty one side before starting.

## Decisions

1. Before changing either side, show a preview and require the user to choose
   **Merge Vaults** or **Cancel**.
2. Cancel makes no local or remote writes.
3. During merge, files with identical normalized paths, content hashes, and
   binary/text kinds are associated with the existing remote file ID.
4. Local-only files are uploaded and remote-only files are downloaded. When
   both sides have different content at the same path, the remote file keeps
   that path and the local content is preserved as a server-generated conflict
   copy.
5. Equal content at different paths remains as separate files. The merge does
   not infer identity from content alone.

## Consequences

- The user does not need to empty either Vault before initial sync.
- A merge may create conflict copies when files differ at the same path; the
  preview reports how many path collisions were found before the user agrees.
- The merge uses existing idempotent operations and pull checkpoints, so an
  interrupted merge can resume without repeating accepted writes.
