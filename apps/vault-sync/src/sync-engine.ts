import type { ChangeRecord, NoteSnapshot, SyncOperation } from "@obsidian-sync/contracts";
import { TFile, TFolder, type App } from "obsidian";
import { SyncApiClient } from "./api-client.js";
import type { PluginSettings } from "./settings.js";
import { SyncStateStore } from "./sync-state-store.js";
import { LocalVault, arrayBufferToBase64, isBinaryPath, operationHashValue, toLocalState, validateLocalPath, type LocalNote } from "./local-vault.js";
import { RemoteChangeApplier } from "./remote-change-applier.js";
import type { LocalNoteState, PendingManualResolution } from "./sync-state.js";

interface PulledChanges {
  changes: ChangeRecord[];
  nextCursor: number;
}

export interface InitialMergeSummary {
  localFiles: number;
  remoteFiles: number;
  identicalFiles: number;
  localOnlyFiles: number;
  remoteOnlyFiles: number;
  pathConflicts: number;
}

export class InitialMergeRequiredError extends Error {
  constructor(readonly summary: InitialMergeSummary) {
    super("Este Vault local e o Vault remoto já contêm arquivos. Escolha mesclar os dois ou cancelar.");
    this.name = "InitialMergeRequiredError";
  }
}

export class SyncEngine {
  private running = false;
  private readonly localVault: LocalVault;
  private readonly changeApplier: RemoteChangeApplier;

  constructor(
    private readonly app: App,
    private readonly settings: PluginSettings,
    private readonly stateStore: SyncStateStore,
    private readonly client: SyncApiClient,
    private readonly vaultId: string,
    private readonly onStatus: (message: string) => void,
    private readonly renameRemoteFile: (file: TFile, newPath: string) => Promise<void>,
    private readonly allowInitialMerge = false,
  ) {
    this.localVault = new LocalVault(app, client, settings, vaultId, renameRemoteFile);
    this.changeApplier = new RemoteChangeApplier(stateStore, this.localVault, vaultId);
  }

  async sync(): Promise<void> {
    if (this.running) throw new Error("Já há uma sincronização em andamento.");
    this.running = true;
    try {
      await this.syncOnce();
    } finally {
      this.running = false;
    }
  }

  private async syncOnce(): Promise<void> {
    const deviceId = this.settings.deviceId;
    const deviceToken = this.settings.deviceToken;
    if (!deviceId || !deviceToken) throw new Error("Pareie este dispositivo antes de sincronizar arquivos.");

    let state = this.stateStore.get(this.vaultId);
    const localNotes = await this.localVault.readLocalNotes();
    const initialPull = await this.pullAll(state.cursor, deviceToken);
    this.assertSupportedChanges(initialPull.changes);

    const firstSync = state.cursor === 0 && Object.keys(state.notes).length === 0 && state.outbox.length === 0;
    if (firstSync) {
      const remoteNotes = latestSnapshots(initialPull.changes).filter((note) => !note.deleted);
      if (localNotes.length > 0 && remoteNotes.length > 0) {
        const summary = summarizeInitialMerge(localNotes, remoteNotes);
        if (!this.allowInitialMerge) throw new InitialMergeRequiredError(summary);
        const remoteByPath = new Map(remoteNotes.map((note) => [note.path, note]));
        for (const local of localNotes) {
          const remote = remoteByPath.get(local.path);
          if (remote && remote.contentHash === local.contentHash && Boolean(remote.isBinary) === local.isBinary) {
            await this.stateStore.observeRemoteNote(this.vaultId, toLocalState(remote));
          }
        }
        state = this.stateStore.get(this.vaultId);
      }
    }

    const initialSnapshots = new Map(latestSnapshots(initialPull.changes).map((note) => [note.noteId, note]));
    for (const [noteId, rename] of Object.entries(state.pendingRenames)) {
      const remote = initialSnapshots.get(noteId);
      if (remote && !remote.deleted && remote.path === rename.newPath) {
        await this.stateStore.observeRemoteNote(this.vaultId, toLocalState(remote));
      }
    }

    for (const operation of state.outbox) {
      await this.sendQueuedOperation(operation, deviceToken);
    }

    state = this.stateStore.get(this.vaultId);
    const localPaths = new Set(localNotes.map((note) => note.path));
    this.assertNoAmbiguousLocalMoves(state, localNotes);
    const pendingConflictNoteIds = new Set(Object.values(state.pendingConflicts).map((conflict) => conflict.canonicalNote.noteId));
    for (const note of Object.values(state.notes)) {
      const rename = state.pendingRenames[note.noteId];
      if (note.deleted || localPaths.has(note.path) || (rename && localPaths.has(rename.newPath)) || pendingConflictNoteIds.has(note.noteId)) continue;
      await this.pushOperation({
        opId: crypto.randomUUID(), deviceId, noteId: note.noteId, kind: "delete", baseVersion: note.version,
        ...(note.isBinary ? { isBinary: true as const } : {}),
      }, deviceToken);
    }

    state = this.stateStore.get(this.vaultId);
    for (const [noteId, rename] of Object.entries(state.pendingRenames)) {
      if (!localPaths.has(rename.newPath)) continue;
      const note = state.notes[noteId];
      if (Object.values(state.pendingConflicts).some((conflict) => conflict.canonicalNote.noteId === noteId)) continue;
      if (!note || note.deleted) throw new Error(`O arquivo renomeado “${rename.newPath}” não está mais disponível no estado de sincronização.`);
      if (Boolean(note.isBinary) !== isBinaryPath(rename.newPath)) {
        await this.pushOperation({
          opId: crypto.randomUUID(), deviceId, noteId, kind: "delete", baseVersion: note.version,
          ...(note.isBinary ? { isBinary: true as const } : {}),
        }, deviceToken);
        continue;
      }
      if (note.path !== rename.newPath) {
        await this.pushOperation({
          opId: crypto.randomUUID(), deviceId, noteId, kind: "rename", baseVersion: note.version, path: rename.newPath,
          ...(note.isBinary ? { isBinary: true as const } : {}),
        }, deviceToken);
      }
    }

    state = this.stateStore.get(this.vaultId);
    const trackedByPath = new Map(Object.values(state.notes).filter((note) => !note.deleted).map((note) => [note.path, note]));
    const renamedIdsByPath = new Map(Object.entries(state.pendingRenames).map(([noteId, rename]) => [rename.newPath, noteId]));
    const pendingNoteIds = new Set(state.outbox.map((operation) => operation.noteId));
    const pendingCreatePaths = new Set(state.outbox.flatMap((operation) => operation.kind === "create" ? [operation.path] : []));
    const operations: SyncOperation[] = [];
    for (const local of localNotes) {
      const renamedNoteId = renamedIdsByPath.get(local.path);
      const tracked = trackedByPath.get(local.path) ?? (renamedNoteId ? state.notes[renamedNoteId] : undefined);
      if (!tracked) {
        if (pendingCreatePaths.has(local.path)) continue;
        operations.push(local.isBinary
          ? { opId: crypto.randomUUID(), deviceId, noteId: crypto.randomUUID(), kind: "create", baseVersion: null, path: local.path, isBinary: true, contentBase64: await this.localVault.readBinaryPayload(local) }
          : { opId: crypto.randomUUID(), deviceId, noteId: crypto.randomUUID(), kind: "create", baseVersion: null, path: local.path, content: local.content ?? "" });
      } else if (tracked.contentHash !== local.contentHash) {
        if (pendingNoteIds.has(tracked.noteId) || pendingConflictNoteIds.has(tracked.noteId)) continue;
        if (renamedNoteId && tracked.path !== local.path) {
          throw new Error(`A renomeação de “${tracked.path}” para “${local.path}” ainda não foi aceita; o arquivo remoto permaneceu inalterado.`);
        }
        operations.push(local.isBinary
          ? { opId: crypto.randomUUID(), deviceId, noteId: tracked.noteId, kind: "update", baseVersion: tracked.version, isBinary: true, contentBase64: await this.localVault.readBinaryPayload(local) }
          : { opId: crypto.randomUUID(), deviceId, noteId: tracked.noteId, kind: "update", baseVersion: tracked.version, content: local.content ?? "" });
      }
    }

    for (const operation of operations) {
      await this.pushOperation(operation, deviceToken);
    }

    this.localVault.assertInventoryUnchanged(localNotes, await this.localVault.readLocalNotes());
    const pulled = await this.pullAll(this.stateStore.get(this.vaultId).cursor, deviceToken);
    this.assertSupportedChanges(pulled.changes);
    const appliedNotes = await this.changeApplier.apply(pulled.changes);
    await this.stateStore.checkpointPull(this.vaultId, pulled.nextCursor, appliedNotes);
    this.onStatus(`${localNotes.length} ${localNotes.length === 1 ? "arquivo local verificado" : "arquivos locais verificados"}. Sincronização concluída.`);
  }

  private async sendQueuedOperation(operation: SyncOperation, deviceToken: string): Promise<void> {
    const result = "isBinary" in operation
      ? await this.client.pushBinary(this.vaultId, deviceToken, operation)
      : await this.client.pushNote(this.vaultId, deviceToken, operation);
    if (result.status === "applied" || result.status === "already-deleted") {
      await this.stateStore.acknowledge(this.vaultId, operation.opId, [toLocalState(result.note)]);
      return;
    }
    if (result.status === "conflict-preserved") {
      if (!result.note || !result.conflictNoteId) throw new Error("O servidor retornou um resultado incompleto para o conflito preservado.");
      await this.stateStore.recordConflict(this.vaultId, operation.opId, result.note, result.conflictNoteId);
      return;
    }
    if (result.status === "manual-resolution") {
      if (!result.note) throw new Error(`O servidor retornou um resultado incompleto para a resolução manual do arquivo ${operation.noteId}.`);
      const conflict: PendingManualResolution = {
        operation,
        canonicalNote: result.note,
        ...(result.attemptedPath ? { attemptedPath: result.attemptedPath } : {}),
      };
      await this.stateStore.recordManualResolution(this.vaultId, operation.opId, conflict);
      throw new Error(`Há uma resolução manual pendente para “${result.note.path}”. Escolha a versão do servidor ou tente novamente a alteração local nas configurações do plugin.`);
    }
    throw new Error(`O servidor rejeitou a operação ${operation.opId}; ela permanece na fila de saída.`);
  }

  private async pullAll(afterCursor: number, deviceToken: string): Promise<PulledChanges> {
    const changes: ChangeRecord[] = [];
    let cursor = afterCursor;
    let hasMore = true;
    while (hasMore) {
      const page = await this.client.pullNotes(this.vaultId, deviceToken, cursor);
      changes.push(...page.changes);
      cursor = page.nextCursor;
      hasMore = page.hasMore;
    }
    return { changes, nextCursor: cursor };
  }

  private assertSupportedChanges(changes: ChangeRecord[]): void {
    for (const change of changes) validateLocalPath(change.note.path, Boolean(change.note.isBinary));
  }

  private assertNoAmbiguousLocalMoves(state: ReturnType<SyncStateStore["get"]>, localNotes: LocalNote[]): void {
    const localPaths = new Set(localNotes.map((note) => note.path));
    const trackedPaths = new Set(Object.values(state.notes).filter((note) => !note.deleted).map((note) => note.path));
    const pendingCreates = new Set(state.outbox.flatMap((operation) => operation.kind === "create" ? [operation.path] : []));
    const renamedDestinations = new Set(Object.values(state.pendingRenames).map((rename) => rename.newPath));
    const missingTracked = Object.values(state.notes).filter((note) =>
      !note.deleted && !localPaths.has(note.path) && !renamedDestinations.has(note.path) && !state.pendingRenames[note.noteId],
    );
    const newLocal = localNotes.filter((note) =>
      !trackedPaths.has(note.path) && !pendingCreates.has(note.path) && !renamedDestinations.has(note.path),
    );
    if (missingTracked.length > 0 && newLocal.length > 0) {
      const missingPaths = missingTracked.map((note) => `“${note.path}”`).join(", ");
      const untrackedPaths = newLocal.map((note) => `“${note.path}”`).join(", ");
      throw new Error(`A sincronização parou porque os arquivos rastreados ${missingPaths} não existem, enquanto os arquivos não rastreados ${untrackedPaths} existem. O plugin não consegue distinguir com segurança uma renomeação de uma exclusão seguida de criação.`);
    }
  }

  private async pushOperation(operation: SyncOperation, deviceToken: string): Promise<void> {
    await this.stateStore.enqueue(this.vaultId, operation);
    await this.sendQueuedOperation(operation, deviceToken);
  }

  async keepServerVersion(opId: string): Promise<void> {
    const state = this.stateStore.get(this.vaultId);
    const conflict = state.manualResolutions[opId];
    if (!conflict) throw new Error("Este conflito não está mais pendente.");

    if (conflict.operation.kind === "rename") {
      const attemptedPath = conflict.attemptedPath ?? conflict.operation.path;
      if (attemptedPath !== conflict.canonicalNote.path) {
        const otherNote = Object.values(state.notes).find((note) =>
          !note.deleted && note.noteId !== conflict.canonicalNote.noteId && note.path === attemptedPath,
        );
        if (otherNote) throw new Error(`Outro arquivo rastreado já usa “${attemptedPath}”; ele permaneceu inalterado.`);
        const attemptedFile = this.app.vault.getAbstractFileByPath(attemptedPath);
        if (attemptedFile instanceof TFolder) throw new Error(`Já existe uma pasta em “${attemptedPath}”; ela permaneceu inalterada.`);
        if (attemptedFile instanceof TFile) await this.app.vault.trash(attemptedFile, true);
      }
    }

    await this.localVault.writeSnapshot(
      conflict.canonicalNote,
      undefined,
      state.notes[conflict.canonicalNote.noteId],
      true,
      true,
    );
    await this.stateStore.keepServerVersion(this.vaultId, opId, toLocalState(conflict.canonicalNote));
  }

  async retryLocalVersion(opId: string): Promise<void> {
    const conflict = this.stateStore.get(this.vaultId).manualResolutions[opId];
    if (!conflict) throw new Error("Este conflito não está mais pendente.");
    const operation = conflict.operation;
    if (operation.kind === "rename" && conflict.canonicalNote.deleted) {
      const path = conflict.attemptedPath ?? operation.path;
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw new Error(`O arquivo local renomeado “${path}” não existe; não é possível tentar criá-lo novamente.`);
      const replacement: SyncOperation = "isBinary" in operation
        ? { opId: crypto.randomUUID(), deviceId: operation.deviceId, noteId: crypto.randomUUID(), kind: "create", baseVersion: null, path, isBinary: true, contentBase64: arrayBufferToBase64(await this.app.vault.readBinary(file)) }
        : { opId: crypto.randomUUID(), deviceId: operation.deviceId, noteId: crypto.randomUUID(), kind: "create", baseVersion: null, path, content: await this.app.vault.cachedRead(file) };
      await this.stateStore.retryManualResolution(this.vaultId, opId, replacement);
      return;
    }
    const base = {
      ...operation,
      opId: crypto.randomUUID(),
      baseVersion: conflict.canonicalNote.version,
    };
    let replacement: SyncOperation;
    if (operation.kind === "rename") {
      replacement = { ...base, kind: "rename", baseVersion: conflict.canonicalNote.version, path: conflict.attemptedPath ?? operation.path } as SyncOperation;
    } else if (operation.kind === "delete") {
      replacement = { ...base, kind: "delete", baseVersion: conflict.canonicalNote.version } as SyncOperation;
    } else {
      throw new Error(`Não é possível tentar novamente este conflito de ${operation.kind} no painel de resolução manual.`);
    }
    await this.stateStore.retryManualResolution(this.vaultId, opId, replacement);
  }


}

function latestSnapshots(changes: ChangeRecord[]): NoteSnapshot[] {
  const latest = new Map<string, NoteSnapshot>();
  for (const change of changes) latest.set(change.note.noteId, change.note);
  return [...latest.values()];
}

function summarizeInitialMerge(localNotes: LocalNote[], remoteNotes: NoteSnapshot[]): InitialMergeSummary {
  const remoteByPath = new Map(remoteNotes.map((note) => [note.path, note]));
  let identicalFiles = 0;
  let pathConflicts = 0;
  for (const local of localNotes) {
    const remote = remoteByPath.get(local.path);
    if (!remote) continue;
    if (remote.contentHash === local.contentHash && Boolean(remote.isBinary) === local.isBinary) identicalFiles++;
    else pathConflicts++;
  }
  return {
    localFiles: localNotes.length,
    remoteFiles: remoteNotes.length,
    identicalFiles,
    localOnlyFiles: localNotes.length - identicalFiles - pathConflicts,
    remoteOnlyFiles: remoteNotes.length - identicalFiles - pathConflicts,
    pathConflicts,
  };
}
