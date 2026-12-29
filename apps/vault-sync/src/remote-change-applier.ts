import type { ChangeRecord, NoteSnapshot } from "@obsidian-sync/contracts";
import type { LocalVault } from "./local-vault.js";
import { operationHashValue, toLocalState } from "./local-vault.js";
import type { SyncStateStore } from "./sync-state-store.js";
import type { LocalNoteState } from "./sync-state.js";

export class RemoteChangeApplier {
  constructor(
    private readonly stateStore: SyncStateStore,
    private readonly localVault: LocalVault,
    private readonly vaultId: string,
  ) {}

  async apply(changes: ChangeRecord[]): Promise<LocalNoteState[]> {
    const latest = new Map<string, NoteSnapshot>();
    for (const change of changes) latest.set(change.note.noteId, change.note);
    const state = this.stateStore.get(this.vaultId);
    const handled = new Set<string>();
    const applied: LocalNoteState[] = [];

    for (const [opId, pending] of Object.entries(state.pendingConflicts)) {
      const conflictEvent = changes.find((change) => change.opId === opId && change.kind === "conflict-copy" && change.note.noteId === pending.conflictNoteId);
      if (!conflictEvent) throw new Error(`O servidor ainda não retornou a cópia preservada do conflito para a operação ${opId}.`);
      const operation = state.outbox.find((item) => item.opId === opId);
      if (!operation || (operation.kind !== "create" && operation.kind !== "update")) {
        throw new Error(`O conflito preservado da operação ${opId} não tem conteúdo local correspondente na fila de saída.`);
      }
      const conflictSnapshot = latest.get(pending.conflictNoteId) ?? conflictEvent.note;
      const canonicalSnapshot = latest.get(pending.canonicalNote.noteId) ?? pending.canonicalNote;
      const operationHash = await operationHashValue(operation);
      const localRename = state.pendingRenames[operation.noteId];
      const preserveAtRenamedPath = Boolean(localRename)
        && canonicalSnapshot.path !== localRename?.newPath
        && await this.localVault.hasFileWithHash(localRename.newPath, operationHash)
        && conflictSnapshot.contentHash === operationHash;
      if (!preserveAtRenamedPath) {
        await this.localVault.writeSnapshot(conflictSnapshot, undefined, state.notes[conflictSnapshot.noteId]);
      }
      await this.localVault.writeSnapshot(
        canonicalSnapshot,
        operationHash,
        state.notes[canonicalSnapshot.noteId],
        Boolean(localRename),
      );
      const conflictState = toLocalState(conflictSnapshot);
      const canonicalState = toLocalState(canonicalSnapshot);
      await this.stateStore.resolveConflict(
        this.vaultId,
        opId,
        [conflictState, canonicalState],
        preserveAtRenamedPath && localRename
          ? { noteId: conflictSnapshot.noteId, oldPath: conflictSnapshot.path, newPath: localRename.newPath }
          : undefined,
      );
      applied.push(conflictState, canonicalState);
      handled.add(conflictSnapshot.noteId);
      handled.add(canonicalSnapshot.noteId);
    }

    for (const snapshot of latest.values()) {
      if (handled.has(snapshot.noteId)) continue;
      const currentRename = this.stateStore.get(this.vaultId).pendingRenames[snapshot.noteId];
      if (currentRename && currentRename.newPath !== snapshot.path) {
        throw new Error(`O arquivo local “${currentRename.newPath}” foi renomeado durante a sincronização e permaneceu inalterado.`);
      }
      const known = state.notes[snapshot.noteId];
      await this.localVault.writeSnapshot(snapshot, undefined, known);
      applied.push(toLocalState(snapshot));
    }
    return applied;
  }
}
