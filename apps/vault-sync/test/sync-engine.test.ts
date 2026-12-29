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

function makeHarness(initialFiles: Record<string, string> = {}) {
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
  const client = { pullNotes: vi.fn(), pushNote: vi.fn() };
  const store = new SyncStateStore({}, async () => undefined);
  const engine = new SyncEngine(app, settings, store, client as never, vaultId, vi.fn(), renameRemoteFile as never);

  return { app, files, contents, client, store, engine, renameRemoteFile };
}

describe("SyncEngine", () => {
  it("refuses first sync when both sides contain notes and leaves local files untouched", async () => {
    const remote = change(noteSnapshot());
    const harness = makeHarness({ "Local.md": "local content" });
    harness.client.pullNotes.mockResolvedValueOnce({ upperBound: 1, nextCursor: 1, changes: [remote], hasMore: false });

    await expect(harness.engine.sync()).rejects.toThrow("Both this local Vault and the remote Vault already contain notes");
    expect([...harness.contents.entries()]).toEqual([["Local.md", "local content"]]);
    expect(harness.client.pushNote).not.toHaveBeenCalled();
    expect(harness.store.get(vaultId).cursor).toBe(0);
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

  it("rejects a second concurrent sync call", async () => {
    const harness = makeHarness();
    let release!: () => void;
    harness.client.pullNotes.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ upperBound: 0, nextCursor: 0, changes: [], hasMore: false });
    })).mockResolvedValue({ upperBound: 0, nextCursor: 0, changes: [], hasMore: false });

    const first = harness.engine.sync();
    await Promise.resolve();
    await expect(harness.engine.sync()).rejects.toThrow("A sync is already running");
    release();
    await first;
  });
});
