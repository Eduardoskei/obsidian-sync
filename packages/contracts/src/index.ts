export type NoteId = string;
export type OperationId = string;
export type DeviceId = string;
export type VaultId = string;
export type NoteVersion = number;
export type Cursor = number;

interface OperationBase {
  opId: OperationId;
  deviceId: DeviceId;
  noteId: NoteId;
}

export interface CreateNoteOperation extends OperationBase {
  kind: "create";
  baseVersion: null;
  path: string;
  content: string;
}

export interface UpdateNoteOperation extends OperationBase {
  kind: "update";
  baseVersion: NoteVersion;
  content: string;
}

export interface RenameNoteOperation extends OperationBase {
  kind: "rename";
  baseVersion: NoteVersion;
  path: string;
}

export interface DeleteNoteOperation extends OperationBase {
  kind: "delete";
  baseVersion: NoteVersion;
}

export type NoteOperation =
  | CreateNoteOperation
  | UpdateNoteOperation
  | RenameNoteOperation
  | DeleteNoteOperation;

/** Binary Vault-file operation. Base64 is used only in the durable local outbox;
 * the API client sends the decoded bytes as application/octet-stream. */
export type BinaryFileOperation =
  | (Omit<CreateNoteOperation, "content"> & { isBinary: true; contentBase64: string })
  | (Omit<UpdateNoteOperation, "content"> & { isBinary: true; contentBase64: string })
  | (Omit<RenameNoteOperation, "path"> & { isBinary: true; path: string })
  | (Omit<DeleteNoteOperation, never> & { isBinary: true });

export type SyncOperation = NoteOperation | BinaryFileOperation;

export interface NoteSnapshot {
  noteId: NoteId;
  path: string;
  content: string | null;
  version: NoteVersion;
  deleted: boolean;
  contentHash: string | null;
  /** True when bytes are retrieved through the binary content endpoint. */
  isBinary: boolean;
  /** Exact byte count for binary files; null for Markdown or tombstones. */
  byteSize: number | null;
}

export type OperationResult =
  | { status: "applied"; note: NoteSnapshot }
  | { status: "conflict-preserved"; note: NoteSnapshot | null; conflictNoteId: NoteId }
  | { status: "manual-resolution"; note: NoteSnapshot | null; attemptedPath?: string }
  | { status: "already-deleted"; note: NoteSnapshot }
  | { status: "rejected"; reason: "note-id-already-exists" };

export interface ChangeRecord {
  cursor: Cursor;
  opId: OperationId;
  noteId: NoteId;
  kind: NoteOperation["kind"] | "conflict-copy";
  note: NoteSnapshot;
}

export interface PullPage {
  /** Highest committed cursor visible when the pull request began. */
  upperBound: Cursor;
  /** Cursor after the final returned record, or upperBound for an empty page. */
  nextCursor: Cursor;
  changes: ChangeRecord[];
  hasMore: boolean;
}
