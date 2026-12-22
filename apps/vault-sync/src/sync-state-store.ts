import type { NoteOperation, NoteSnapshot } from "@obsidian-sync/contracts";
import { createEmptyVaultSyncState, type LocalNoteState, type PendingManualResolution, type VaultSyncState, type VaultSyncStates } from "./sync-state.js";

function cloneVaultState(state: VaultSyncState): VaultSyncState {
  return {
    cursor: state.cursor,
    notes: Object.fromEntries(Object.entries(state.notes).map(([noteId, note]) => [noteId, { ...note }])),
    outbox: state.outbox.map((operation) => ({ ...operation })),
    pendingConflicts: Object.fromEntries(Object.entries(state.pendingConflicts ?? {}).map(([opId, conflict]) => [opId, {
      canonicalNote: { ...conflict.canonicalNote },
      conflictNoteId: conflict.conflictNoteId,
    }])),
    manualResolutions: Object.fromEntries(Object.entries(state.manualResolutions ?? {}).map(([opId, conflict]) => [opId, {
      operation: { ...conflict.operation },
      canonicalNote: { ...conflict.canonicalNote },
      ...(conflict.attemptedPath ? { attemptedPath: conflict.attemptedPath } : {}),
    }])),
    pendingRenames: Object.fromEntries(Object.entries(state.pendingRenames ?? {}).map(([noteId, rename]) => [noteId, { ...rename }])),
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
      const acknowledged = current.outbox.find((operation) => operation.opId === opId);
      const nextNotes = { ...current.notes };
      for (const note of notes) nextNotes[note.noteId] = { ...note };
      const pendingRenames = { ...(current.pendingRenames ?? {}) };
      if (acknowledged?.kind === "delete") delete pendingRenames[acknowledged.noteId];
      if (acknowledged?.kind === "rename") {
        const rename = pendingRenames[acknowledged.noteId];
        if (rename?.newPath === acknowledged.path) delete pendingRenames[acknowledged.noteId];
        else if (rename) pendingRenames[acknowledged.noteId] = { oldPath: acknowledged.path, newPath: rename.newPath };
      }
      return {
        ...states,
        [vaultId]: {
          ...current,
          notes: nextNotes,
          outbox: current.outbox.filter((operation) => operation.opId !== opId),
          pendingRenames,
        },
      };
    });
  }

  recordRename(vaultId: string, noteId: string, oldPath: string, newPath: string): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const prior = current.pendingRenames?.[noteId];
      const originalPath = prior?.oldPath ?? oldPath;
      const pendingRenames = { ...(current.pendingRenames ?? {}) };
      if (originalPath === newPath) delete pendingRenames[noteId];
      else pendingRenames[noteId] = { oldPath: originalPath, newPath };
      return { ...states, [vaultId]: { ...current, pendingRenames } };
    });
  }

  observeRemoteNote(vaultId: string, note: LocalNoteState): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const pendingRenames = { ...(current.pendingRenames ?? {}) };
      if (pendingRenames[note.noteId]?.newPath === note.path) delete pendingRenames[note.noteId];
      return {
        ...states,
        [vaultId]: {
          ...current,
          notes: { ...current.notes, [note.noteId]: { ...note } },
          pendingRenames,
        },
      };
    });
  }

  recordManualResolution(vaultId: string, opId: string, conflict: PendingManualResolution): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      return {
        ...states,
        [vaultId]: {
          ...current,
          manualResolutions: {
            ...(current.manualResolutions ?? {}),
            [opId]: {
              operation: { ...conflict.operation },
              canonicalNote: { ...conflict.canonicalNote },
              ...(conflict.attemptedPath ? { attemptedPath: conflict.attemptedPath } : {}),
            },
          },
        },
      };
    });
  }

  keepServerVersion(vaultId: string, opId: string, note: LocalNoteState): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const conflict = current.manualResolutions?.[opId];
      if (!conflict) throw new Error("The manual conflict is no longer pending.");
      const manualResolutions = { ...(current.manualResolutions ?? {}) };
      delete manualResolutions[opId];
      const pendingRenames = { ...(current.pendingRenames ?? {}) };
      delete pendingRenames[conflict.operation.noteId];
      return {
        ...states,
        [vaultId]: {
          ...current,
          notes: { ...current.notes, [note.noteId]: { ...note } },
          outbox: current.outbox.filter((operation) => operation.opId !== opId),
          manualResolutions,
          pendingRenames,
        },
      };
    });
  }

  retryManualResolution(vaultId: string, opId: string, replacement: NoteOperation): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const conflict = current.manualResolutions?.[opId];
      if (!conflict) throw new Error("The manual conflict is no longer pending.");
      const manualResolutions = { ...(current.manualResolutions ?? {}) };
      delete manualResolutions[opId];
      const outbox = current.outbox.filter((operation) => operation.opId !== opId);
      const duplicate = outbox.find((operation) => operation.opId === replacement.opId);
      if (duplicate && !sameOperation(duplicate, replacement)) throw new Error("The replacement operation ID is already used.");
      const pendingRenames = { ...(current.pendingRenames ?? {}) };
      if (replacement.kind === "create" || replacement.noteId !== conflict.operation.noteId) {
        delete pendingRenames[conflict.operation.noteId];
      }
      return {
        ...states,
        [vaultId]: {
          ...current,
          outbox: duplicate ? outbox : [...outbox, { ...replacement }],
          manualResolutions,
          pendingRenames,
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

  resolveConflict(
    vaultId: string,
    opId: string,
    notes: LocalNoteState[],
    pendingRename?: { noteId: string; oldPath: string; newPath: string },
  ): Promise<void> {
    return this.transact((states) => {
      const current = states[vaultId] ?? createEmptyVaultSyncState();
      const nextNotes = { ...current.notes };
      for (const note of notes) nextNotes[note.noteId] = { ...note };
      const pendingConflicts = { ...current.pendingConflicts };
      delete pendingConflicts[opId];
      const pendingRenames = { ...(current.pendingRenames ?? {}) };
      const operation = current.outbox.find((item) => item.opId === opId);
      if (operation) delete pendingRenames[operation.noteId];
      if (pendingRename && pendingRename.oldPath !== pendingRename.newPath) {
        pendingRenames[pendingRename.noteId] = { oldPath: pendingRename.oldPath, newPath: pendingRename.newPath };
      }
      return {
        ...states,
        [vaultId]: {
          ...current,
          notes: nextNotes,
          outbox: current.outbox.filter((operation) => operation.opId !== opId),
          pendingConflicts,
          pendingRenames,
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
      const pendingRenames = { ...(current.pendingRenames ?? {}) };
      for (const note of notes) nextNotes[note.noteId] = { ...note };
      for (const note of notes) {
        if (pendingRenames[note.noteId]?.newPath === note.path) delete pendingRenames[note.noteId];
      }
      return { ...states, [vaultId]: { ...current, cursor, notes: nextNotes, pendingRenames } };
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
