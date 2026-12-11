export interface ActiveNoteState {
  readonly id: string;
  readonly path: string;
  readonly content: string;
  readonly version: number;
  readonly deleted: false;
}

export interface TombstoneNoteState {
  readonly id: string;
  readonly path: string;
  readonly content: null;
  readonly version: number;
  readonly deleted: true;
}

export type NoteState = ActiveNoteState | TombstoneNoteState;

interface OperationBase {
  readonly operationId: string;
  readonly deviceId: string;
  readonly noteId: string;
}

export interface CreateNoteOperation extends OperationBase {
  readonly type: 'create';
  readonly path: string;
  readonly content: string;
}

export interface UpdateNoteOperation extends OperationBase {
  readonly type: 'update';
  readonly baseVersion: number;
  readonly content: string;
}

export interface MoveNoteOperation extends OperationBase {
  readonly type: 'move';
  readonly baseVersion: number;
  readonly path: string;
  /** Content snapshot at the base version, used to preserve a stale move. */
  readonly content: string;
}

export interface DeleteNoteOperation extends OperationBase {
  readonly type: 'delete';
  readonly baseVersion: number;
}

export type NoteOperation =
  | CreateNoteOperation
  | UpdateNoteOperation
  | MoveNoteOperation
  | DeleteNoteOperation;

export type ConflictReason =
  | 'note-exists'
  | 'path-taken'
  | 'note-missing'
  | 'note-deleted'
  | 'snapshot-mismatch'
  | 'stale-version';

export type ApplyOperationResult =
  | { readonly kind: 'applied'; readonly note: NoteState }
  | {
      readonly kind: 'conflict';
      readonly reason: ConflictReason;
      readonly current: NoteState | null;
      readonly submitted: NoteOperation;
    };

export interface ApplyOperationOutput {
  readonly notes: readonly NoteState[];
  readonly result: ApplyOperationResult;
}
