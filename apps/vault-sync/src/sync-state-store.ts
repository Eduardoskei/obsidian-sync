import type { NoteOperation, NoteSnapshot } from "@obsidian-sync/contracts";
import { createEmptyVaultSyncState, type LocalNoteState, type VaultSyncState, type VaultSyncStates } from "./sync-state.js";

function cloneVaultState(state: VaultSyncState): VaultSyncState {
  return {
    cursor: state.cursor,
    notes: Object.fromEntries(Object.entries(state.notes).map(([noteId, note]) => [noteId, { ...note }])),
    outbox: state.outbox.map((operation) => ({ ...operation })),
    pendingConflicts: Object.fromEntries(Object.entries(state.pendingConflicts ?? {}).map(([opId, conflict]) => [opId, {
      canonicalNote: { ...conflict.canonicalNote },
      conflictNoteId: conflict.conflictNoteId,
    }])),
  };
}

function sameOperation(left: NoteOperation, right: NoteOperation): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Serializes state changes and persists them before exposing them to callers. */
export class SyncStateStore {
  private states: VaultSyncStates;
  private writeTail: Promise<void> = Promise.resolve();

  constructor(
    initialStates: VaultSyncStates,
    private readonly persist: (states: VaultSyncStates) => Promise<void>,
  ) {
    this.states = initialStates;
  }

  get(vaultId: string): VaultSyncState {
    return cloneVaultState(this.states[vaultId] ?? createEmptyVaultSyncState());
  }

  /** Save the operation before the caller attempts to send it to the API. */
  enqueue(vaultId: string, operation: NoteOperation): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const duplicate = current.outbox.find((item) => item.opId === operation.opId);
      if (duplicate) {
        if (!sameOperation(duplicate, operation)) {
          throw new Error(`Operation ID ${operation.opId} is already queued with different content.`);
        }
        return states;
      }
      return {
        ...states,
        [vaultId]: { ...current, outbox: [...current.outbox, { ...operation }] },
      };
    });
  }

  /** Remove an operation only after receiving its durable server result. */
  acknowledge(vaultId: string, opId: string, notes: LocalNoteState[] = []): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const nextNotes = { ...current.notes };
      for (const note of notes) nextNotes[note.noteId] = { ...note };
      return {
        ...states,
        [vaultId]: {
          ...current,
          notes: nextNotes,
          outbox: current.outbox.filter((operation) => operation.opId !== opId),
        },
      };
    });
  }

  recordConflict(vaultId: string, opId: string, canonicalNote: NoteSnapshot, conflictNoteId: string): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      return {
        ...states,
        [vaultId]: {
          ...current,
          pendingConflicts: {
            ...current.pendingConflicts,
            [opId]: { canonicalNote: { ...canonicalNote }, conflictNoteId },
          },
        },
      };
    });
  }

  resolveConflict(vaultId: string, opId: string, notes: LocalNoteState[]): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const nextNotes = { ...current.notes };
      for (const note of notes) nextNotes[note.noteId] = { ...note };
      const pendingConflicts = { ...current.pendingConflicts };
      delete pendingConflicts[opId];
      return {
        ...states,
        [vaultId]: {
          ...current,
          notes: nextNotes,
          outbox: current.outbox.filter((operation) => operation.opId !== opId),
          pendingConflicts,
        },
      };
    });
  }

  /** Call only after applying all changes through cursor to the local Vault. */
  checkpointPull(vaultId: string, cursor: number, notes: LocalNoteState[]): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      if (!Number.isSafeInteger(cursor) || cursor < current.cursor) {
        throw new Error("The pull cursor must be a safe integer and cannot move backwards.");
      }
      const nextNotes = { ...current.notes };
      for (const note of notes) nextNotes[note.noteId] = { ...note };
      return { ...states, [vaultId]: { ...current, cursor, notes: nextNotes } };
    });
  }

  private transact(update: (states: VaultSyncStates) => VaultSyncStates): Promise<void> {
    const operation = this.writeTail.then(async () => {
      const next = update(this.states);
      if (next === this.states) return;
      await this.persist(next);
      this.states = next;
    });
    this.writeTail = operation.catch(() => undefined);
    return operation;
  }
}
