import { normalizeNotePath } from './path.js';
import type {
  ApplyOperationOutput,
  ConflictReason,
  NoteOperation,
  NoteState,
} from './types.js';

function conflict(
  notes: readonly NoteState[],
  operation: NoteOperation,
  reason: ConflictReason,
  current: NoteState | null,
): ApplyOperationOutput {
  return {
    notes,
    result: { kind: 'conflict', reason, current, submitted: operation },
  };
}

function findById(notes: readonly NoteState[], id: string): NoteState | undefined {
  return notes.find((note) => note.id === id);
}

function pathTaken(notes: readonly NoteState[], path: string, exceptId?: string): boolean {
  return notes.some(
    (note) => !note.deleted && note.id !== exceptId && normalizeNotePath(note.path) === path,
  );
}

function validatedVersion(version: number): boolean {
  return Number.isSafeInteger(version) && version > 0;
}

function incrementVersion(version: number): number {
  if (!validatedVersion(version)) {
    throw new TypeError('Current note version must be a positive safe integer.');
  }
  if (version === Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Note version space is exhausted.');
  }
  return version + 1;
}

function validateOperation(operation: NoteOperation): void {
  if (!operation.operationId || !operation.deviceId || !operation.noteId) {
    throw new TypeError('Operation, device, and note IDs must be non-empty.');
  }

  if (operation.type !== 'create' && !validatedVersion(operation.baseVersion)) {
    throw new TypeError('baseVersion must be a positive safe integer.');
  }
}

/** Applies one versioned operation without mutating the input collection or notes. */
export function applyNoteOperation(
  notes: readonly NoteState[],
  operation: NoteOperation,
): ApplyOperationOutput {
  validateOperation(operation);
  const current = findById(notes, operation.noteId);

  if (operation.type === 'create') {
    const path = normalizeNotePath(operation.path);
    if (current) return conflict(notes, operation, 'note-exists', current);
    if (pathTaken(notes, path)) {
      return conflict(notes, operation, 'path-taken', null);
    }

    const note: NoteState = {
      id: operation.noteId,
      path,
      content: operation.content,
      version: 1,
      deleted: false,
    };
    return { notes: [...notes, note], result: { kind: 'applied', note } };
  }

  if (!current) return conflict(notes, operation, 'note-missing', null);
  if (current.deleted) return conflict(notes, operation, 'note-deleted', current);

  if (current.version !== operation.baseVersion) {
    return conflict(notes, operation, 'stale-version', current);
  }

  if (operation.type === 'update') {
    const note: NoteState = {
      ...current,
      content: operation.content,
      version: incrementVersion(current.version),
    };
    return {
      notes: notes.map((item) => (item.id === note.id ? note : item)),
      result: { kind: 'applied', note },
    };
  }

  if (operation.type === 'move') {
    if (operation.content !== current.content) {
      return conflict(notes, operation, 'snapshot-mismatch', current);
    }
    const path = normalizeNotePath(operation.path);
    if (pathTaken(notes, path, current.id)) {
      return conflict(notes, operation, 'path-taken', current);
    }
    const note: NoteState = {
      ...current,
      path,
      version: incrementVersion(current.version),
    };
    return {
      notes: notes.map((item) => (item.id === note.id ? note : item)),
      result: { kind: 'applied', note },
    };
  }

  const note: NoteState = {
    ...current,
    content: null,
    version: incrementVersion(current.version),
    deleted: true,
  };
  return {
    notes: notes.map((item) => (item.id === note.id ? note : item)),
    result: { kind: 'applied', note },
  };
}
