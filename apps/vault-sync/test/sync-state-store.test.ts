import { describe, expect, it, vi } from "vitest";
import type { NoteOperation } from "@obsidian-sync/contracts";
import { createEmptyVaultSyncState } from "../src/sync-state.js";
import { SyncStateStore } from "../src/sync-state-store.js";

const createOperation = (overrides: Partial<NoteOperation> = {}): NoteOperation => ({
  kind: "create",
  opId: "op-1",
  deviceId: "device-1",
  noteId: "note-1",
  baseVersion: null,
  path: "Ideas/Sync.md",
  content: "local content",
  ...overrides,
} as NoteOperation);

describe("SyncStateStore", () => {
  it("persists an operation before exposing it and does not mutate returned snapshots", async () => {
    const persist = vi.fn(async () => undefined);
    const store = new SyncStateStore({}, persist);
    const operation = createOperation();

    const pending = store.enqueue("vault-1", operation);
    expect(store.get("vault-1").outbox).toEqual([]);
    await pending;

    expect(persist).toHaveBeenCalledOnce();
    expect(persist.mock.calls[0]?.[0]["vault-1"]?.outbox).toEqual([operation]);
    const returned = store.get("vault-1");
    returned.outbox[0]!.content = "caller mutation";
    expect(store.get("vault-1").outbox[0]).toEqual(operation);
  });

  it("serializes concurrent writes and queues the same operation only once", async () => {
    const persist = vi.fn(async () => undefined);
    const store = new SyncStateStore({}, persist);
    const operation = createOperation();

    await Promise.all([
      store.enqueue("vault-1", operation),
      store.enqueue("vault-1", operation),
      store.enqueue("vault-2", createOperation({ opId: "op-2", noteId: "note-2" })),
    ]);

    expect(store.get("vault-1").outbox).toEqual([operation]);
    expect(store.get("vault-2").outbox).toHaveLength(1);
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it("rejects reuse of a queued operation ID with different contents", async () => {
    const store = new SyncStateStore({}, async () => undefined);
    await store.enqueue("vault-1", createOperation());

    await expect(store.enqueue("vault-1", createOperation({ content: "different" })))
      .rejects.toThrow("já está na fila com outro conteúdo");
    expect(store.get("vault-1").outbox[0]?.content).toBe("local content");
  });

  it("keeps the prior in-memory state when persistence fails and allows later writes", async () => {
    let fail = true;
    const persist = vi.fn(async () => {
      if (fail) throw new Error("disk unavailable");
    });
    const store = new SyncStateStore({}, persist);

    await expect(store.enqueue("vault-1", createOperation())).rejects.toThrow("disk unavailable");
    expect(store.get("vault-1")).toEqual(createEmptyVaultSyncState());
    fail = false;
    await store.enqueue("vault-1", createOperation());
    expect(store.get("vault-1").outbox).toHaveLength(1);
  });

  it("keeps per-Vault cursors independent and rejects unsafe or backwards checkpoints", async () => {
    const store = new SyncStateStore({}, async () => undefined);
    await store.checkpointPull("vault-1", 12, []);
    await store.checkpointPull("vault-2", 3, []);

    expect(store.get("vault-1").cursor).toBe(12);
    expect(store.get("vault-2").cursor).toBe(3);
    await expect(store.checkpointPull("vault-1", 11, [])).rejects.toThrow("não pode retroceder");
    await expect(store.checkpointPull("vault-1", Number.MAX_SAFE_INTEGER + 1, [])).rejects.toThrow("número inteiro seguro");
    expect(store.get("vault-1").cursor).toBe(12);
  });

  it("coalesces rename paths and clears a rename only after the matching remote path is observed", async () => {
    const store = new SyncStateStore({}, async () => undefined);
    await store.recordRename("vault-1", "note-1", "A.md", "B.md");
    await store.recordRename("vault-1", "note-1", "B.md", "C.md");
    expect(store.get("vault-1").pendingRenames["note-1"]).toEqual({ oldPath: "A.md", newPath: "C.md" });

    await store.observeRemoteNote("vault-1", { noteId: "note-1", path: "B.md", version: 2, contentHash: "hash", deleted: false });
    expect(store.get("vault-1").pendingRenames["note-1"]).toBeDefined();
    await store.observeRemoteNote("vault-1", { noteId: "note-1", path: "C.md", version: 3, contentHash: "hash", deleted: false });
    expect(store.get("vault-1").pendingRenames["note-1"]).toBeUndefined();
  });
});
