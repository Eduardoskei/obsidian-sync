import type { ChangeRecord, NoteOperation, NoteSnapshot } from "@obsidian-sync/contracts";
import { TFile, TFolder, type App } from "obsidian";
import { SyncApiClient } from "./api-client.js";
import type { PluginSettings } from "./settings.js";
import { SyncStateStore } from "./sync-state-store.js";
import type { LocalNoteState, VaultSyncState } from "./sync-state.js";

interface LocalNote {
  path: string;
  content: string;
  contentHash: string;
}

interface PulledChanges {
  changes: ChangeRecord[];
  nextCursor: number;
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
        throw new Error("Both this local Vault and the remote Vault already contain notes. No files were changed; choose which side to use before syncing.");
      }
    }

    this.assertNoLocalRemovals(state, localNotes);

    for (const operation of state.outbox) {
      await this.sendQueuedOperation(operation, deviceToken);
    }

    state = this.stateStore.get(this.vaultId);
    const trackedByPath = new Map(Object.values(state.notes).filter((note) => !note.deleted).map((note) => [note.path, note]));
    const pendingNoteIds = new Set(state.outbox.map((operation) => operation.noteId));
    const pendingCreatePaths = new Set(state.outbox.flatMap((operation) => operation.kind === "create" ? [operation.path] : []));
    const operations: NoteOperation[] = [];
    for (const local of localNotes) {
      const tracked = trackedByPath.get(local.path);
      if (!tracked) {
        if (pendingCreatePaths.has(local.path)) continue;
        operations.push({
          opId: crypto.randomUUID(), deviceId, noteId: crypto.randomUUID(), kind: "create", baseVersion: null,
          path: local.path, content: local.content,
        });
      } else if (tracked.contentHash !== local.contentHash) {
        if (pendingNoteIds.has(tracked.noteId)) continue;
        operations.push({
          opId: crypto.randomUUID(), deviceId, noteId: tracked.noteId, kind: "update", baseVersion: tracked.version,
          content: local.content,
        });
      }
    }

    for (const operation of operations) {
      await this.stateStore.enqueue(this.vaultId, operation);
      await this.sendQueuedOperation(operation, deviceToken);
    }

    const pulled = await this.pullAll(this.stateStore.get(this.vaultId).cursor, deviceToken);
    this.assertSupportedChanges(pulled.changes);
    const appliedNotes = await this.applyChanges(pulled.changes);
    await this.stateStore.checkpointPull(this.vaultId, pulled.nextCursor, appliedNotes);
    this.onStatus(`Sync complete. ${localNotes.length} local Markdown note${localNotes.length === 1 ? "" : "s"} checked.`);
  }

  private async sendQueuedOperation(operation: NoteOperation, deviceToken: string): Promise<void> {
    const result = await this.client.pushNote(this.vaultId, deviceToken, operation);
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
      throw new Error(`The server requires manual resolution for note ${operation.noteId}. The operation remains in the outbox.`);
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
    const files = this.app.vault.getMarkdownFiles()
      .filter((file) => !isIgnoredPath(file.path))
      .sort((left, right) => left.path.localeCompare(right.path));
    return Promise.all(files.map(async (file) => {
      validateLocalPath(file.path);
      const content = await this.app.vault.cachedRead(file);
      return { path: file.path, content, contentHash: await hashContent(content) };
    }));
  }

  private assertNoLocalRemovals(state: VaultSyncState, localNotes: LocalNote[]): void {
    const localPaths = new Set(localNotes.map((note) => note.path));
    const missing = Object.values(state.notes).find((note) => !note.deleted && !localPaths.has(note.path));
    if (missing) {
      throw new Error(`The tracked note “${missing.path}” is missing locally. Local deletions and renames are not synchronized in this step; no remote changes were applied.`);
    }
  }

  private assertSupportedChanges(changes: ChangeRecord[]): void {
    const unsupported = changes.find((change) => change.kind === "rename" || change.kind === "delete" || change.note.deleted);
    if (unsupported) {
      throw new Error(`Remote ${unsupported.kind} for “${unsupported.note.path}” is not handled in this step. No pull cursor was advanced and local files were left unchanged.`);
    }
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
      await this.writeSnapshot(conflictSnapshot, undefined, state.notes[conflictSnapshot.noteId]);
      await this.writeSnapshot(canonicalSnapshot, await hashContent(operation.content), state.notes[canonicalSnapshot.noteId]);
      const conflictState = toLocalState(conflictSnapshot);
      const canonicalState = toLocalState(canonicalSnapshot);
      await this.stateStore.resolveConflict(this.vaultId, opId, [conflictState, canonicalState]);
      applied.push(conflictState, canonicalState);
      handled.add(conflictSnapshot.noteId);
      handled.add(canonicalSnapshot.noteId);
    }

    for (const snapshot of latest.values()) {
      if (handled.has(snapshot.noteId)) continue;
      const known = state.notes[snapshot.noteId];
      await this.writeSnapshot(snapshot, undefined, known);
      applied.push(toLocalState(snapshot));
    }
    return applied;
  }

  private async writeSnapshot(snapshot: NoteSnapshot, expectedCurrentHash?: string, known?: LocalNoteState): Promise<void> {
    if (snapshot.deleted || snapshot.content === null) throw new Error(`Cannot apply a deleted note snapshot for “${snapshot.path}” in this sync step.`);
    if (isIgnoredPath(snapshot.path)) throw new Error(`The server returned an ignored Vault path: ${snapshot.path}.`);

    const existing = this.app.vault.getAbstractFileByPath(snapshot.path);
    if (existing instanceof TFolder) throw new Error(`A folder already exists at note path “${snapshot.path}”.`);
    const targetHash = snapshot.contentHash ?? await hashContent(snapshot.content);
    if (existing instanceof TFile) {
      const currentContent = await this.app.vault.cachedRead(existing);
      const currentHash = await hashContent(currentContent);
      if (currentHash === targetHash) return;
      if (expectedCurrentHash && currentHash !== expectedCurrentHash) {
        throw new Error(`The local note “${snapshot.path}” changed while syncing; it was left untouched.`);
      }
      if (!expectedCurrentHash && known && currentHash !== known.contentHash) {
        throw new Error(`The local note “${snapshot.path}” has unpushed edits; it was left untouched.`);
      }
      if (!expectedCurrentHash && !known) {
        throw new Error(`An untracked local note already exists at “${snapshot.path}”; it was left untouched.`);
      }
      await this.app.vault.modify(existing, snapshot.content);
      return;
    }
    await this.ensureParentFolder(snapshot.path);
    await this.app.vault.create(snapshot.path, snapshot.content);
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
  return path.split("/").some((segment) => segment.toLowerCase() === ".obsidian");
}

function validateLocalPath(path: string): void {
  const segments = path.split("/");
  if (
    path !== path.normalize("NFC")
    || !path
    || path.startsWith("/")
    || path.includes("\\")
    || new TextEncoder().encode(path).length > 1024
    || segments.some((segment) => !segment || segment === "." || segment === ".." || segment.toLowerCase() === ".obsidian")
  ) {
    throw new Error(`The local note path “${path}” is not supported by the sync API.`);
  }
}

function latestSnapshots(changes: ChangeRecord[]): NoteSnapshot[] {
  const latest = new Map<string, NoteSnapshot>();
  for (const change of changes) latest.set(change.note.noteId, change.note);
  return [...latest.values()];
}

function toLocalState(note: NoteSnapshot): LocalNoteState {
  return {
    noteId: note.noteId,
    path: note.path,
    version: note.version,
    contentHash: note.contentHash,
    deleted: note.deleted,
  };
}

async function hashContent(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
