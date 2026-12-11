export { applyNoteOperation } from './apply-operation.js';
export { InvalidNotePathError, normalizeNotePath } from './path.js';
export type {
  ActiveNoteState,
  ApplyOperationOutput,
  ApplyOperationResult,
  ConflictReason,
  CreateNoteOperation,
  DeleteNoteOperation,
  MoveNoteOperation,
  NoteOperation,
  NoteState,
  TombstoneNoteState,
  UpdateNoteOperation,
} from './types.js';
