import type {
  NoteOperation,
  NoteSnapshot,
  OperationResult,
} from "@obsidian-sync/contracts";

/**
 * Applies the MVP's optimistic-version conflict policy without side effects.
 * Persistence, conflict-copy naming, hashing, and cursor allocation belong to
 * the API transaction that consumes this decision.
 */
export function decideOperation(
  current: NoteSnapshot | null,
  operation: NoteOperation,
  conflictNoteId: string,
): OperationResult {
  if (operation.kind === "create") {
    if (current !== null) {
      return { status: "rejected", reason: "note-id-already-exists" };
    }

    return {
      status: "applied",
      note: {
        noteId: operation.noteId,
        path: operation.path,
        content: operation.content,
        version: 1,
        deleted: false,
        contentHash: null,
        isBinary: false,
        byteSize: null,
      },
    };
  }

  if (operation.kind === "update") {
    if (
      current === null ||
      current.deleted ||
      current.version !== operation.baseVersion
    ) {
      return {
        status: "conflict-preserved",
        note: current,
        conflictNoteId,
      };
    }

    return {
      status: "applied",
      note: {
        ...current,
        content: operation.content,
        version: current.version + 1,
        contentHash: null,
        isBinary: false,
        byteSize: null,
      },
    };
  }

  if (operation.kind === "delete" && current?.deleted) {
    return { status: "already-deleted", note: current };
  }

  if (current === null || current.deleted) {
    return {
      status: "manual-resolution",
      note: current,
      ...(operation.kind === "rename" ? { attemptedPath: operation.path } : {}),
    };
  }

  if (current.version !== operation.baseVersion) {
    return {
      status: "manual-resolution",
      note: current,
      ...(operation.kind === "rename" ? { attemptedPath: operation.path } : {}),
    };
  }

  if (operation.kind === "rename") {
    return {
      status: "applied",
      note: { ...current, path: operation.path, version: current.version + 1 },
    };
  }

  return {
    status: "applied",
    note: {
      ...current,
      content: null,
      version: current.version + 1,
      deleted: true,
      contentHash: null,
      isBinary: false,
      byteSize: null,
    },
  };
}
