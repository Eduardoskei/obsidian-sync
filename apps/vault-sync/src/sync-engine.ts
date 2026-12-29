import type { ChangeRecord, NoteSnapshot, SyncOperation } from "@obsidian-sync/contracts";
import { TFile, TFolder, type App } from "obsidian";
import { SyncApiClient } from "./api-client.js";
import type { PluginSettings } from "./settings.js";
import { SyncStateStore } from "./sync-state-store.js";
import type { LocalNoteState, PendingManualResolution } from "./sync-state.js";

interface LocalNote {
  path: string;
  content?: string;
  contentBase64?: string;
  contentHash: string;
  isBinary: boolean;
}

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
    super("Both this local Vault and the remote Vault already contain notes. Choose whether to merge them or cancel.");
    this.name = "InitialMergeRequiredError";
  }
}

export class SyncEngine {
  private running = false;

  constructor(
    private readonly app: App,
    private readonly settings: PluginSettings,
    private readonly stateStore: SyncStateStore,
    private readonly client: SyncApiClient,
    private readonly vaultId: string,
    private readonly onStatus: (message: string) => void,
    private readonly renameRemoteFile: (file: TFile, newPath: string) => Promise<void>,
    private readonly allowInitialMerge = false,
  ) {}

  async sync(): Promise<void> {
    if (this.running) throw new Error("A sync is already running.");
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
    if (!deviceId || !deviceToken) throw new Error("Pair this device before syncing notes.");

    let state = this.stateStore.get(this.vaultId);
    const localNotes = await this.readLocalNotes();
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
      if (!note || note.deleted) throw new Error(`The renamed note for “${rename.newPath}” is no longer available in sync state.`);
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
          ? { opId: crypto.randomUUID(), deviceId, noteId: crypto.randomUUID(), kind: "create", baseVersion: null, path: local.path, isBinary: true, contentBase64: await this.readBinaryPayload(local) }
          : { opId: crypto.randomUUID(), deviceId, noteId: crypto.randomUUID(), kind: "create", baseVersion: null, path: local.path, content: local.content ?? "" });
      } else if (tracked.contentHash !== local.contentHash) {
        if (pendingNoteIds.has(tracked.noteId) || pendingConflictNoteIds.has(tracked.noteId)) continue;
        if (renamedNoteId && tracked.path !== local.path) {
          throw new Error(`Rename “${tracked.path}” to “${local.path}” was not accepted yet; the note was left unchanged remotely.`);
        }
        operations.push(local.isBinary
          ? { opId: crypto.randomUUID(), deviceId, noteId: tracked.noteId, kind: "update", baseVersion: tracked.version, isBinary: true, contentBase64: await this.readBinaryPayload(local) }
          : { opId: crypto.randomUUID(), deviceId, noteId: tracked.noteId, kind: "update", baseVersion: tracked.version, content: local.content ?? "" });
      }
    }

    for (const operation of operations) {
      await this.pushOperation(operation, deviceToken);
    }

    this.assertLocalInventoryUnchanged(localNotes, await this.readLocalNotes());
    const pulled = await this.pullAll(this.stateStore.get(this.vaultId).cursor, deviceToken);
    this.assertSupportedChanges(pulled.changes);
    const appliedNotes = await this.applyChanges(pulled.changes);
    await this.stateStore.checkpointPull(this.vaultId, pulled.nextCursor, appliedNotes);
    this.onStatus(`Sync complete. ${localNotes.length} local file${localNotes.length === 1 ? "" : "s"} checked.`);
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
      if (!result.note || !result.conflictNoteId) throw new Error("The server returned an incomplete preserved-conflict result.");
      await this.stateStore.recordConflict(this.vaultId, operation.opId, result.note, result.conflictNoteId);
      return;
    }
    if (result.status === "manual-resolution") {
      if (!result.note) throw new Error(`The server returned an incomplete manual-resolution result for note ${operation.noteId}.`);
      const conflict: PendingManualResolution = {
        operation,
        canonicalNote: result.note,
        ...(result.attemptedPath ? { attemptedPath: result.attemptedPath } : {}),
      };
      await this.stateStore.recordManualResolution(this.vaultId, operation.opId, conflict);
      throw new Error(`Manual resolution is pending for “${result.note.path}”. Choose the server version or retry the local change in plugin settings.`);
    }
    throw new Error(`The server rejected note operation ${operation.opId}; the operation remains in the outbox.`);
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

  private async readLocalNotes(): Promise<LocalNote[]> {
    const files = this.app.vault.getFiles()
      .filter((file) => !isIgnoredPath(file.path))
      .sort((left, right) => left.path.localeCompare(right.path));
    const notes: LocalNote[] = [];
    for (const file of files) {
      validateLocalPath(file.path, file.extension.toLowerCase() !== "md");
      if (file.extension.toLowerCase() === "md") {
        const content = await this.app.vault.cachedRead(file);
        notes.push({ path: file.path, content, contentHash: await hashContent(content), isBinary: false });
        continue;
      }
      const buffer = await this.app.vault.readBinary(file);
      notes.push({ path: file.path, contentHash: await hashBytes(buffer), isBinary: true });
    }
    return notes;
  }

  private async readBinaryPayload(note: LocalNote): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(note.path);
    if (!(file instanceof TFile)) throw new Error(`The local file “${note.path}” disappeared before it could be queued.`);
    const bytes = await this.app.vault.readBinary(file);
    if (await hashBytes(bytes) !== note.contentHash) throw new Error(`The local file “${note.path}” changed while sync was preparing it; run Sync now again.`);
    return arrayBufferToBase64(bytes);
  }

  private assertSupportedChanges(changes: ChangeRecord[]): void {
    for (const change of changes) validateLocalPath(change.note.path, Boolean(change.note.isBinary));
  }

  private assertLocalInventoryUnchanged(before: LocalNote[], after: LocalNote[]): void {
    const signature = (notes: LocalNote[]) => notes.map((note) => `${note.path}\0${note.contentHash}`).join("\n");
    if (signature(before) !== signature(after)) {
      throw new Error("The local Vault changed while sync was running. No remote changes were applied; run Sync now again.");
    }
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
      throw new Error(`Sync stopped because tracked file(s) ${missingPaths} are missing while untracked file(s) ${untrackedPaths} exist. The plugin cannot safely distinguish a rename from a delete plus create.`);
    }
  }

  private async pushOperation(operation: SyncOperation, deviceToken: string): Promise<void> {
    await this.stateStore.enqueue(this.vaultId, operation);
    await this.sendQueuedOperation(operation, deviceToken);
  }

  async keepServerVersion(opId: string): Promise<void> {
    const state = this.stateStore.get(this.vaultId);
    const conflict = state.manualResolutions[opId];
    if (!conflict) throw new Error("The manual conflict is no longer pending.");

    if (conflict.operation.kind === "rename") {
      const attemptedPath = conflict.attemptedPath ?? conflict.operation.path;
      if (attemptedPath !== conflict.canonicalNote.path) {
        const otherNote = Object.values(state.notes).find((note) =>
          !note.deleted && note.noteId !== conflict.canonicalNote.noteId && note.path === attemptedPath,
        );
        if (otherNote) throw new Error(`Another tracked note already uses “${attemptedPath}”; it was left untouched.`);
        const attemptedFile = this.app.vault.getAbstractFileByPath(attemptedPath);
        if (attemptedFile instanceof TFolder) throw new Error(`A folder exists at “${attemptedPath}”; it was left untouched.`);
        if (attemptedFile instanceof TFile) await this.app.vault.trash(attemptedFile, true);
      }
    }

    await this.writeSnapshot(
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
    if (!conflict) throw new Error("The manual conflict is no longer pending.");
    const operation = conflict.operation;
    if (operation.kind === "rename" && conflict.canonicalNote.deleted) {
      const path = conflict.attemptedPath ?? operation.path;
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw new Error(`The renamed local note “${path}” is missing; it cannot be retried as a new note.`);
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
      throw new Error(`This ${operation.kind} conflict cannot be retried from the manual-resolution panel.`);
    }
    await this.stateStore.retryManualResolution(this.vaultId, opId, replacement);
  }

  private async applyChanges(changes: ChangeRecord[]): Promise<LocalNoteState[]> {
    const latest = new Map<string, NoteSnapshot>();
    for (const change of changes) latest.set(change.note.noteId, change.note);
    const state = this.stateStore.get(this.vaultId);
    const handled = new Set<string>();
    const applied: LocalNoteState[] = [];

    for (const [opId, pending] of Object.entries(state.pendingConflicts)) {
      const conflictEvent = changes.find((change) => change.opId === opId && change.kind === "conflict-copy" && change.note.noteId === pending.conflictNoteId);
      if (!conflictEvent) throw new Error(`The server has not returned the preserved conflict copy for operation ${opId} yet.`);
      const operation = state.outbox.find((item) => item.opId === opId);
      if (!operation || (operation.kind !== "create" && operation.kind !== "update")) {
        throw new Error(`The preserved conflict for operation ${opId} has no matching local content in the outbox.`);
      }
      const conflictSnapshot = latest.get(pending.conflictNoteId) ?? conflictEvent.note;
      const canonicalSnapshot = latest.get(pending.canonicalNote.noteId) ?? pending.canonicalNote;
      const operationHash = await operationHashValue(operation);
      const localRename = state.pendingRenames[operation.noteId];
      const renamedFile = localRename ? this.app.vault.getAbstractFileByPath(localRename.newPath) : null;
      const preserveAtRenamedPath = renamedFile instanceof TFile
        && canonicalSnapshot.path !== localRename?.newPath
        && await hashFile(this.app, renamedFile) === operationHash
        && conflictSnapshot.contentHash === operationHash;
      if (!preserveAtRenamedPath) {
        await this.writeSnapshot(conflictSnapshot, undefined, state.notes[conflictSnapshot.noteId]);
      }
      await this.writeSnapshot(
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
        throw new Error(`The local note “${currentRename.newPath}” was renamed while sync was running; it was left untouched.`);
      }
      const known = state.notes[snapshot.noteId];
      await this.writeSnapshot(snapshot, undefined, known);
      applied.push(toLocalState(snapshot));
    }
    return applied;
  }

  private async writeSnapshot(
    snapshot: NoteSnapshot,
    expectedCurrentHash?: string,
    known?: LocalNoteState,
    allowMissingKnown = false,
    forceOverwrite = false,
  ): Promise<void> {
    if (snapshot.isBinary) {
      await this.writeBinarySnapshot(snapshot, expectedCurrentHash, known, allowMissingKnown, forceOverwrite);
      return;
    }
    if (isIgnoredPath(snapshot.path)) throw new Error(`The server returned an ignored Vault path: ${snapshot.path}.`);

    if (snapshot.deleted || snapshot.content === null) {
      const deletePath = known?.path ?? snapshot.path;
      const existing = this.app.vault.getAbstractFileByPath(deletePath);
      if (!existing) return;
      if (!(existing instanceof TFile)) throw new Error(`A folder exists at deleted note path “${deletePath}”.`);
      const currentHash = await hashContent(await this.app.vault.cachedRead(existing));
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) {
        throw new Error(`The local note “${deletePath}” changed while syncing; it was left untouched.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) {
        throw new Error(`The local note “${deletePath}” has unpushed edits; it was left untouched.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && !known) {
        throw new Error(`An untracked local note exists at deleted path “${deletePath}”; it was left untouched.`);
      }
      await this.app.vault.trash(existing, true);
      return;
    }

    const targetHash = snapshot.contentHash ?? await hashContent(snapshot.content);
    if (known && known.path !== snapshot.path) {
      const oldFile = this.app.vault.getAbstractFileByPath(known.path);
      const destination = this.app.vault.getAbstractFileByPath(snapshot.path);
      if (destination instanceof TFolder) throw new Error(`A folder already exists at note path “${snapshot.path}”.`);
      if (destination instanceof TFile) {
        const destinationHash = await hashContent(await this.app.vault.cachedRead(destination));
        if (!oldFile && destinationHash === targetHash) return;
        if (forceOverwrite) {
          await this.app.vault.modify(destination, snapshot.content);
          return;
        }
        if (expectedCurrentHash && destinationHash === expectedCurrentHash) {
          await this.app.vault.modify(destination, snapshot.content);
          return;
        }
        throw new Error(`A local file already exists at renamed note path “${snapshot.path}”; it was left untouched.`);
      }
      if (oldFile instanceof TFile) {
        const oldHash = await hashContent(await this.app.vault.cachedRead(oldFile));
        if (!forceOverwrite && expectedCurrentHash && oldHash !== expectedCurrentHash) {
          throw new Error(`The local note “${known.path}” changed while syncing; it was left untouched.`);
        }
        if (!forceOverwrite && !expectedCurrentHash && oldHash !== known.contentHash) {
          throw new Error(`The local note “${known.path}” has unpushed edits; it was left untouched.`);
        }
        await this.ensureParentFolder(snapshot.path);
        await this.renameRemoteFile(oldFile, snapshot.path);
      } else if (!oldFile && !forceOverwrite) {
        throw new Error(`The local note “${known.path}” disappeared while its remote path changed; it was left untouched.`);
      }
    }

    const existing = this.app.vault.getAbstractFileByPath(snapshot.path);
    if (existing instanceof TFolder) throw new Error(`A folder already exists at note path “${snapshot.path}”.`);
    if (existing instanceof TFile) {
      const currentContent = await this.app.vault.cachedRead(existing);
      const currentHash = await hashContent(currentContent);
      if (currentHash === targetHash) return;
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) {
        throw new Error(`The local note “${snapshot.path}” changed while syncing; it was left untouched.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) {
        throw new Error(`The local note “${snapshot.path}” has unpushed edits; it was left untouched.`);
      }
      if (!forceOverwrite && !expectedCurrentHash && !known) {
        throw new Error(`An untracked local note already exists at “${snapshot.path}”; it was left untouched.`);
      }
      await this.app.vault.modify(existing, snapshot.content);
      return;
    }
    if (known && !allowMissingKnown) throw new Error(`The tracked local note “${known.path}” is missing; it was not recreated automatically.`);
    await this.ensureParentFolder(snapshot.path);
    await this.app.vault.create(snapshot.path, snapshot.content);
  }

  private async writeBinarySnapshot(
    snapshot: NoteSnapshot,
    expectedCurrentHash?: string,
    known?: LocalNoteState,
    allowMissingKnown = false,
    forceOverwrite = false,
  ): Promise<void> {
    validateLocalPath(snapshot.path, true);
    if (snapshot.deleted) {
      const deletePath = known?.path ?? snapshot.path;
      const existing = this.app.vault.getAbstractFileByPath(deletePath);
      if (!existing) return;
      if (!(existing instanceof TFile)) throw new Error(`A folder exists at deleted file path “${deletePath}”.`);
      const currentHash = await hashFile(this.app, existing);
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) throw new Error(`The local file “${deletePath}” changed while syncing; it was left untouched.`);
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) throw new Error(`The local file “${deletePath}” has unpushed edits; it was left untouched.`);
      if (!forceOverwrite && !expectedCurrentHash && !known) throw new Error(`An untracked local file exists at deleted path “${deletePath}”; it was left untouched.`);
      await this.app.vault.trash(existing, true);
      return;
    }

    const bytes = await this.client.downloadBinary(this.vaultId, snapshot.noteId, snapshot.version, this.settings.deviceToken);
    const targetHash = snapshot.contentHash ?? await hashBytes(bytes);
    if (await hashBytes(bytes) !== targetHash) throw new Error(`The downloaded file “${snapshot.path}” did not match its server hash; the cursor was not advanced.`);
    if (known && known.path !== snapshot.path) {
      const oldFile = this.app.vault.getAbstractFileByPath(known.path);
      const destination = this.app.vault.getAbstractFileByPath(snapshot.path);
      if (destination instanceof TFolder) throw new Error(`A folder already exists at file path “${snapshot.path}”.`);
      if (destination instanceof TFile) {
        if (await hashFile(this.app, destination) === targetHash) {
          if (oldFile instanceof TFile && oldFile.path !== destination.path) await this.app.vault.trash(oldFile, true);
          return;
        }
        if (!forceOverwrite) throw new Error(`A local file already exists at renamed file path “${snapshot.path}”; it was left untouched.`);
        await this.app.vault.modifyBinary(destination, bytes);
        if (oldFile instanceof TFile && oldFile.path !== destination.path) await this.app.vault.trash(oldFile, true);
        return;
      }
      if (oldFile instanceof TFile) {
        const oldHash = await hashFile(this.app, oldFile);
        if (!forceOverwrite && expectedCurrentHash && oldHash !== expectedCurrentHash) throw new Error(`The local file “${known.path}” changed while syncing; it was left untouched.`);
        if (!forceOverwrite && !expectedCurrentHash && oldHash !== known.contentHash) throw new Error(`The local file “${known.path}” has unpushed edits; it was left untouched.`);
        await this.ensureParentFolder(snapshot.path);
        await this.renameRemoteFile(oldFile, snapshot.path);
      } else if (!forceOverwrite && !allowMissingKnown) {
        throw new Error(`The tracked local file “${known.path}” is missing; it was left untouched.`);
      }
    }

    const existing = this.app.vault.getAbstractFileByPath(snapshot.path);
    if (existing instanceof TFolder) throw new Error(`A folder already exists at file path “${snapshot.path}”.`);
    if (existing instanceof TFile) {
      const currentHash = await hashFile(this.app, existing);
      if (currentHash === targetHash) return;
      if (!forceOverwrite && expectedCurrentHash && currentHash !== expectedCurrentHash) throw new Error(`The local file “${snapshot.path}” changed while syncing; it was left untouched.`);
      if (!forceOverwrite && !expectedCurrentHash && known && currentHash !== known.contentHash) throw new Error(`The local file “${snapshot.path}” has unpushed edits; it was left untouched.`);
      if (!forceOverwrite && !expectedCurrentHash && !known) throw new Error(`An untracked local file already exists at “${snapshot.path}”; it was left untouched.`);
      await this.app.vault.modifyBinary(existing, bytes);
      return;
    }
    if (known && !allowMissingKnown) throw new Error(`The tracked local file “${known.path}” is missing; it was not recreated automatically.`);
    await this.ensureParentFolder(snapshot.path);
    await this.app.vault.createBinary(snapshot.path, bytes);
  }

  private async ensureParentFolder(path: string): Promise<void> {
    const segments = path.split("/");
    segments.pop();
    let parent = "";
    for (const segment of segments) {
      parent = parent ? `${parent}/${segment}` : segment;
      const existing = this.app.vault.getAbstractFileByPath(parent);
      if (existing instanceof TFolder) continue;
      if (existing) throw new Error(`A file already exists where folder “${parent}” is required.`);
      await this.app.vault.createFolder(parent);
    }
  }
}

function isIgnoredPath(path: string): boolean {
  return path.split("/").some((segment) => [".obsidian", ".trash"].includes(segment.toLowerCase()));
}

function isBinaryPath(path: string): boolean {
  return !path.toLowerCase().endsWith(".md");
}

function validateLocalPath(path: string, isBinary = false): void {
  const segments = path.split("/");
  if (
    path !== path.normalize("NFC")
    || !path
    || path.startsWith("/")
    || path.includes("\\")
    || (!isBinary && !path.toLowerCase().endsWith(".md"))
    || new TextEncoder().encode(path).length > 1024
    || segments.some((segment) => !segment || segment === "." || segment === ".." || [".obsidian", ".trash"].includes(segment.toLowerCase()))
  ) {
    throw new Error(`The local note path “${path}” is not supported by the sync API.`);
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

function toLocalState(note: NoteSnapshot): LocalNoteState {
  return {
    noteId: note.noteId,
    path: note.path,
    version: note.version,
    contentHash: note.contentHash,
    deleted: note.deleted,
    isBinary: note.isBinary,
  };
}

async function hashContent(content: string): Promise<string> {
  return hashBytes(new TextEncoder().encode(content).buffer);
}

async function hashBytes(content: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", content);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashFile(app: App, file: TFile): Promise<string> {
  return file.extension.toLowerCase() === "md"
    ? hashContent(await app.vault.cachedRead(file))
    : hashBytes(await app.vault.readBinary(file));
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let start = 0; start < bytes.length; start += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(start, start + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

async function operationHashValue(operation: SyncOperation): Promise<string> {
  if ("isBinary" in operation) {
    return operation.kind === "create" || operation.kind === "update"
      ? hashBytes(base64ToArrayBuffer(operation.contentBase64))
      : "";
  }
  return operation.kind === "create" || operation.kind === "update" ? hashContent(operation.content) : "";
}
