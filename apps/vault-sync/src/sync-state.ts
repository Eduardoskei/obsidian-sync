import type { NoteSnapshot, SyncOperation } from "@obsidian-sync/contracts";

export interface PendingManualResolution {
  operation: SyncOperation;
  canonicalNote: NoteSnapshot;
  attemptedPath?: string;
}

/** Last known server state for a note tracked by this device. */
export interface LocalNoteState {
  noteId: string;
  path: string;
  version: number;
  contentHash: string | null;
  deleted: boolean;
  isBinary?: boolean;
}

/** Durable synchronization state for one selected remote Vault. */
export interface VaultSyncState {
  /** Highest server cursor fully applied to the local Vault. */
  cursor: number;
  /** Current known server state, indexed by stable note ID. */
  notes: Record<string, LocalNoteState>;
  /** Operations persisted locally and awaiting a durable server result. */
  outbox: SyncOperation[];
  /** Server snapshots for local operations preserved as conflict copies. */
  pendingConflicts: Record<string, { canonicalNote: NoteSnapshot; conflictNoteId: string }>;
  /** Local operations that the server rejected as stale and need a user choice. */
  manualResolutions: Record<string, PendingManualResolution>;
  /** Local paths moved since the last acknowledged rename operation. */
  pendingRenames: Record<string, { oldPath: string; newPath: string }>;
}

/** State keyed by remote Vault ID so switching Vaults does not mix cursors. */
export type VaultSyncStates = Record<string, VaultSyncState>;

export function createEmptyVaultSyncState(): VaultSyncState {
  return { cursor: 0, notes: {}, outbox: [], pendingConflicts: {}, manualResolutions: {}, pendingRenames: {} };
}
