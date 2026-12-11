import { describe, expect, it } from 'vitest';
import { applyNoteOperation } from '../src/index.js';
import type { NoteOperation, NoteState } from '../src/types.js';

const original: NoteState = {
  id: 'note-1',
  path: 'Ideas/first.md',
  content: 'first version',
  version: 1,
  deleted: false,
};

function operation(overrides: Partial<NoteOperation> = {}): NoteOperation {
  return {
    type: 'create',
    operationId: 'op-1',
    deviceId: 'device-1',
    noteId: 'note-2',
    path: 'Ideas/second.md',
    content: 'new note',
    ...overrides,
  } as NoteOperation;
}

describe('applyNoteOperation', () => {
  it('creates at version 1 without mutating the input', () => {
    const input = [original];
    const result = applyNoteOperation(input, operation());

    expect(result.result).toMatchObject({ kind: 'applied', note: { version: 1 } });
    expect(result.notes).toHaveLength(2);
    expect(input).toEqual([original]);
    expect(result.notes[0]).toBe(original);
  });

  it('rejects create when the note ID or active path is already occupied', () => {
    const duplicateId = applyNoteOperation([original], operation({ noteId: original.id }));
    const duplicatePath = applyNoteOperation(
      [original],
      operation({ path: 'Ideas/first.md' }),
    );

    expect(duplicateId.result).toMatchObject({ kind: 'conflict', reason: 'note-exists' });
    expect(duplicatePath.result).toMatchObject({ kind: 'conflict', reason: 'path-taken' });
    expect(duplicateId.notes).toEqual([original]);
  });

  it('treats Unicode-equivalent paths as the same active path', () => {
    const result = applyNoteOperation(
      [original],
      operation({ path: 'Ideas/first.md'.normalize('NFD') }),
    );

    expect(result.result).toMatchObject({ kind: 'conflict', reason: 'path-taken' });
    expect(result.notes).toEqual([original]);
  });

  it('applies an update only against the current base version', () => {
    const update = operation({
      type: 'update',
      noteId: original.id,
      baseVersion: 1,
      content: 'updated',
    });
    const result = applyNoteOperation([original], update);

    expect(result.result).toMatchObject({ kind: 'applied', note: { version: 2, content: 'updated' } });
    expect(result.notes[0]).toEqual({ ...original, content: 'updated', version: 2 });
  });

  it('preserves both current and submitted snapshots on a stale update', () => {
    const current: NoteState = { ...original, content: 'server version', version: 2 };
    const update = operation({
      type: 'update',
      noteId: original.id,
      baseVersion: 1,
      content: 'offline edit',
    });
    const result = applyNoteOperation([current], update);

    expect(result.result).toMatchObject({
      kind: 'conflict',
      reason: 'stale-version',
      current,
      submitted: { content: 'offline edit' },
    });
    expect(result.notes).toEqual([current]);
  });

  it('moves a note while retaining its identity and incrementing its version', () => {
    const move = operation({
      type: 'move',
      noteId: original.id,
      baseVersion: 1,
      path: 'Archive/first.md',
      content: original.content!,
    });
    const result = applyNoteOperation([original], move);

    expect(result.result).toMatchObject({
      kind: 'applied',
      note: { id: original.id, path: 'Archive/first.md', version: 2 },
    });
  });

  it('reports a path collision without moving the current note', () => {
    const target: NoteState = {
      ...original,
      id: 'note-2',
      path: 'Archive/taken.md',
    };
    const move = operation({
      type: 'move',
      noteId: original.id,
      baseVersion: 1,
      path: target.path,
      content: original.content!,
    });
    const result = applyNoteOperation([original, target], move);

    expect(result.result).toMatchObject({ kind: 'conflict', reason: 'path-taken' });
    expect(result.notes).toEqual([original, target]);
  });

  it('preserves a mismatched move snapshot as a conflict instead of overwriting content', () => {
    const move = operation({
      type: 'move',
      noteId: original.id,
      baseVersion: 1,
      path: 'Archive/first.md',
      content: 'different local snapshot',
    });
    const result = applyNoteOperation([original], move);

    expect(result.result).toMatchObject({ kind: 'conflict', reason: 'snapshot-mismatch' });
    expect(result.notes).toEqual([original]);
  });

  it('creates a tombstone on a current delete and retains it in state', () => {
    const deletion = operation({ type: 'delete', noteId: original.id, baseVersion: 1 });
    const result = applyNoteOperation([original], deletion);

    expect(result.result).toMatchObject({
      kind: 'applied',
      note: { id: original.id, path: original.path, version: 2, deleted: true, content: null },
    });
    expect(result.notes[0]?.deleted).toBe(true);
  });

  it('does not apply a stale delete or an operation against a tombstone', () => {
    const current: NoteState = { ...original, content: 'server version', version: 2 };
    const staleDelete = operation({ type: 'delete', noteId: original.id, baseVersion: 1 });
    const tombstone: NoteState = { ...current, content: null, deleted: true };
    const update = operation({
      type: 'update',
      noteId: original.id,
      baseVersion: 1,
      content: 'too late',
    });

    expect(applyNoteOperation([current], staleDelete).result).toMatchObject({
      kind: 'conflict',
      reason: 'stale-version',
    });
    expect(applyNoteOperation([tombstone], update).result).toMatchObject({
      kind: 'conflict',
      reason: 'note-deleted',
    });
  });
});
