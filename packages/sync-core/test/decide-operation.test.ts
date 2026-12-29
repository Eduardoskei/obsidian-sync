import { describe, expect, it } from "vitest";
import type { NoteOperation, NoteSnapshot } from "@obsidian-sync/contracts";
import { decideOperation } from "../src/decide-operation.js";

const currentNote: NoteSnapshot = {
  noteId: "note-1",
  path: "Ideas/Sync.md",
  content: "server content",
  version: 4,
  deleted: false,
  contentHash: "hash-4",
  isBinary: false,
  byteSize: null,
};

const update = (baseVersion: number, content = "device content"): NoteOperation => ({
  kind: "update",
  opId: "op-1",
  deviceId: "device-1",
  noteId: "note-1",
  baseVersion,
  content,
});

describe("decideOperation", () => {
  it("applies an update based on the current version and increments the version", () => {
    expect(decideOperation(currentNote, update(4), "conflict-1")).toEqual({
      status: "applied",
      note: {
        ...currentNote,
        content: "device content",
        version: 5,
        contentHash: null,
      },
    });
  });

  it("preserves stale concurrent content as a new conflict note", () => {
    expect(decideOperation(currentNote, update(3), "conflict-1")).toEqual({
      status: "conflict-preserved",
      note: currentNote,
      conflictNoteId: "conflict-1",
    });
  });

  it("preserves an edit when the original note was deleted", () => {
    expect(decideOperation({ ...currentNote, deleted: true, content: null }, update(4), "conflict-1")).toEqual({
      status: "conflict-preserved",
      note: { ...currentNote, deleted: true, content: null },
      conflictNoteId: "conflict-1",
    });
  });

  it("does not apply a stale delete over a newer edit", () => {
    expect(
      decideOperation(
        currentNote,
        { kind: "delete", opId: "op-2", deviceId: "device-2", noteId: "note-1", baseVersion: 3 },
        "conflict-1",
      ),
    ).toEqual({ status: "manual-resolution", note: currentNote });
  });

  it("reports a stale rename without changing the canonical path", () => {
    expect(
      decideOperation(
        currentNote,
        { kind: "rename", opId: "op-3", deviceId: "device-2", noteId: "note-1", baseVersion: 3, path: "Archive/Sync.md" },
        "conflict-1",
      ),
    ).toEqual({ status: "manual-resolution", note: currentNote, attemptedPath: "Archive/Sync.md" });
  });

  it("applies a current delete as a tombstone", () => {
    const result = decideOperation(
      currentNote,
      { kind: "delete", opId: "op-4", deviceId: "device-2", noteId: "note-1", baseVersion: 4 },
      "conflict-1",
    );

    expect(result.status).toBe("applied");
    if (result.status === "applied") {
      expect(result.note).toMatchObject({ deleted: true, content: null, version: 5 });
    }
  });
});
