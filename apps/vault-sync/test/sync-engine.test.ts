import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ChangeRecord, NoteOperation, NoteSnapshot } from "@obsidian-sync/contracts";
import { TFile, TFolder } from "obsidian";
import type { App } from "obsidian";
import type { PluginSettings } from "../src/settings.js";
import { SyncEngine } from "../src/sync-engine.js";
import { SyncStateStore } from "../src/sync-state-store.js";

const vaultId = "vault-1";
const settings: PluginSettings = {
  serverUrl: "https://sync.example.com",
  deviceName: "Test device",
  deviceId: "device-1",
  deviceToken: "token-1",
  vaultId,
  syncStates: {},
};

function noteSnapshot(overrides: Partial<NoteSnapshot> = {}): NoteSnapshot {
  return {
    noteId: "note-1",
    path: "Ideas/Sync.md",
    content: "remote content",
    version: 1,
    deleted: false,
    contentHash: null,
    isBinary: false,
    byteSize: null,
    ...overrides,
  };
}

function change(note: NoteSnapshot): ChangeRecord {
  return { cursor: 1, opId: "op-remote", noteId: note.noteId, kind: "create", note };
}

function makeHarness(initialFiles: Record<string, string> = {}, allowInitialMerge = false) {
  const files = new Map<string, TFile>();
  const folders = new Map<string, TFolder>();
  const contents = new Map(Object.entries(initialFiles));
  for (const path of contents.keys()) files.set(path, new TFile(path));

  const app = {
    vault: {
      getMarkdownFiles: () => [...files.values()].filter((file) => file.extension.toLowerCase() === "md"),
      getFiles: () => [...files.values()],
      cachedRead: async (file: TFile) => contents.get(file.path) ?? "",
      readBinary: async (file: TFile) => new TextEncoder().encode(contents.get(file.path) ?? "").buffer,
      getAbstractFileByPath: (path: string) => files.get(path) ?? folders.get(path) ?? null,
      create: async (path: string, content: string) => {
        const file = new TFile(path);
        files.set(path, file);
        contents.set(path, content);
        return file;
      },
      createBinary: async (path: string, data: ArrayBuffer) => {
        const file = new TFile(path);
        files.set(path, file);
        contents.set(path, new TextDecoder().decode(data));
        return file;
      },
      modify: async (file: TFile, content: string) => { contents.set(file.path, content); },
      modifyBinary: async (file: TFile, data: ArrayBuffer) => { contents.set(file.path, new TextDecoder().decode(data)); },
      createFolder: async (path: string) => { folders.set(path, new TFolder(path)); },
      trash: async (file: TFile) => { files.delete(file.path); contents.delete(file.path); },
    },
  } as unknown as App;
  const renameRemoteFile = vi.fn(async (file: TFile, newPath: string) => {
    files.delete(file.path);
    const content = contents.get(file.path) ?? "";
    contents.delete(file.path);
    file.path = newPath;
    files.set(newPath, file);
    contents.set(newPath, content);
  });
  const client = { pullNotes: vi.fn(), pushNote: vi.fn(), pushBinary: vi.fn(), downloadBinary: vi.fn() };
  const store = new SyncStateStore({}, async () => undefined);
  const engine = new SyncEngine(app, settings, store, client as never, vaultId, vi.fn(), renameRemoteFile as never, allowInitialMerge);

  return { app, files, contents, client, store, engine, renameRemoteFile };
}

describe("SyncEngine", () => {
  it("refuses first sync when both sides contain notes and leaves local files untouched", async () => {
    const remote = change(noteSnapshot());
    const harness = makeHarness({ "Local.md": "local content" });
    harness.client.pullNotes.mockResolvedValueOnce({ upperBound: 1, nextCursor: 1, changes: [remote], hasMore: false });

    await expect(harness.engine.sync()).rejects.toThrow("Este Vault local e o Vault remoto já contêm arquivos");
    expect([...harness.contents.entries()]).toEqual([["Local.md", "local content"]]);
    expect(harness.client.pushNote).not.toHaveBeenCalled();
    expect(harness.store.get(vaultId).cursor).toBe(0);
  });

  it("links matching path-and-hash files during an explicitly accepted initial merge", async () => {
    const content = "same content on both sides";
    const remote = change(noteSnapshot({
      path: "Ideas/Sync.md",
      content,
      contentHash: createHash("sha256").update(content, "utf8").digest("hex"),
    }));
    const harness = makeHarness({ "Ideas/Sync.md": content }, true);
    harness.client.pullNotes.mockResolvedValue({ upperBound: 1, nextCursor: 1, changes: [remote], hasMore: false });

    await harness.engine.sync();

    expect(harness.client.pushNote).not.toHaveBeenCalled();
    expect(harness.store.get(vaultId).notes[remote.noteId]).toMatchObject({
      noteId: remote.noteId,
      path: remote.note.path,
      contentHash: remote.note.contentHash,
      isBinary: false,
    });
    expect(harness.contents.get(remote.note.path)).toBe(content);
    expect(harness.store.get(vaultId).cursor).toBe(1);
  });

  it("preserves local content as a conflict copy when merged paths differ in content", async () => {
    const localContent = "local version";
    const remoteContent = "remote version";
    const remote = noteSnapshot({
      path: "Ideas/Sync.md",
      content: remoteContent,
      contentHash: createHash("sha256").update(remoteContent, "utf8").digest("hex"),
    });
    const remoteChange = change(remote);
    const conflictNote = noteSnapshot({
      noteId: "conflict-note",
      path: "Ideas/Sync (conflict copy).md",
      content: localContent,
      contentHash: createHash("sha256").update(localContent, "utf8").digest("hex"),
    });
    const harness = makeHarness({ [remote.path]: localContent }, true);
    let localOperationId = "";
    harness.client.pullNotes
      .mockResolvedValueOnce({ upperBound: 1, nextCursor: 1, changes: [remoteChange], hasMore: false })
      .mockImplementationOnce(async () => ({
        upperBound: 2,
        nextCursor: 2,
        changes: [remoteChange, { cursor: 2, opId: localOperationId, noteId: conflictNote.noteId, kind: "conflict-copy", note: conflictNote }],
        hasMore: false,
      }));
    harness.client.pushNote.mockImplementation(async (_targetVault, _token, operation) => {
      localOperationId = operation.opId;
      return { status: "conflict-preserved", note: remote, conflictNoteId: conflictNote.noteId };
    });

    await harness.engine.sync();

    expect(harness.client.pushNote).toHaveBeenCalledOnce();
    expect(harness.contents.get(remote.path)).toBe(remoteContent);
    expect(harness.contents.get(conflictNote.path)).toBe(localContent);
    expect(harness.store.get(vaultId).outbox).toHaveLength(0);
    expect(harness.store.get(vaultId).cursor).toBe(2);
  });

  it("applies remote changes before checkpointing their cursor", async () => {
    const remoteNote = noteSnapshot();
    const remoteChange = change(remoteNote);
    const harness = makeHarness();
    harness.client.pullNotes.mockResolvedValue({ upperBound: 1, nextCursor: 1, changes: [remoteChange], hasMore: false });

    await harness.engine.sync();

    expect(harness.contents.get(remoteNote.path)).toBe(remoteNote.content);
    expect(harness.store.get(vaultId).cursor).toBe(1);
    expect(harness.store.get(vaultId).notes[remoteNote.noteId]).toMatchObject({ path: remoteNote.path, version: 1 });
    expect(harness.client.pushNote).not.toHaveBeenCalled();
  });

  it("downloads binary snapshots whose content field is null without deleting them", async () => {
    const bytes = new TextEncoder().encode("binary attachment bytes").buffer as ArrayBuffer;
    const binary = noteSnapshot({
      path: "Anexos/exemplo.pdf",
      content: null,
      contentHash: createHash("sha256").update(new Uint8Array(bytes)).digest("hex"),
      isBinary: true,
      byteSize: bytes.byteLength,
    });
    const binaryChange = change(binary);
    const harness = makeHarness();
    harness.client.pullNotes.mockResolvedValue({ upperBound: 1, nextCursor: 1, changes: [binaryChange], hasMore: false });
    harness.client.downloadBinary.mockResolvedValue(bytes);

    await harness.engine.sync();

    expect(harness.client.downloadBinary).toHaveBeenCalledWith(vaultId, binary.noteId, binary.version, settings.deviceToken);
    expect(harness.files.has(binary.path)).toBe(true);
    expect(harness.contents.get(binary.path)).toBe("binary attachment bytes");
    expect(harness.store.get(vaultId).notes[binary.noteId]).toMatchObject({ path: binary.path, isBinary: true });
  });

  it("persists a newly discovered local operation before sending and keeps it queued on network failure", async () => {
    const harness = makeHarness({ "Local.md": "local content" });
    harness.client.pullNotes.mockResolvedValue({ upperBound: 0, nextCursor: 0, changes: [], hasMore: false });
    harness.client.pushNote.mockImplementation(async () => {
      expect(harness.store.get(vaultId).outbox).toHaveLength(1);
      throw new Error("network unavailable");
    });

    await expect(harness.engine.sync()).rejects.toThrow("network unavailable");

    const pending = harness.store.get(vaultId).outbox;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ kind: "create", path: "Local.md", content: "local content", deviceId: settings.deviceId });
    expect(harness.client.pushNote).toHaveBeenCalledOnce();
  });

  it("identifies the tracked and untracked paths when a rename was not captured", async () => {
    const harness = makeHarness({ "Validação/desktop.md": "local content" });
    await harness.store.observeRemoteNote(vaultId, {
      noteId: "tracked-desktop",
      path: "desktop.md",
      version: 1,
      contentHash: "remote-hash",
      deleted: false,
    });
    harness.client.pullNotes.mockResolvedValue({ upperBound: 1, nextCursor: 1, changes: [], hasMore: false });

    await expect(harness.engine.sync()).rejects.toThrow(
      "arquivos rastreados “desktop.md” não existem, enquanto os arquivos não rastreados “Validação/desktop.md” existem",
    );
    expect(harness.client.pushNote).not.toHaveBeenCalled();
  });

  it("rejects a second concurrent sync call", async () => {
    const harness = makeHarness();
    let release!: () => void;
    harness.client.pullNotes.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ upperBound: 0, nextCursor: 0, changes: [], hasMore: false });
    })).mockResolvedValue({ upperBound: 0, nextCursor: 0, changes: [], hasMore: false });

    const first = harness.engine.sync();
    await Promise.resolve();
    await expect(harness.engine.sync()).rejects.toThrow("Já há uma sincronização em andamento");
    release();
    await first;
  });
});
