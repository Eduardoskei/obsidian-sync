import { describe, expect, it } from 'vitest';
import { InvalidNotePathError, normalizeNotePath } from '../src/index.js';

describe('normalizeNotePath', () => {
  it('normalizes Unicode to NFC and preserves path casing', () => {
    expect(normalizeNotePath('Ideas/Cafe\u0301.MD')).toBe('Ideas/Café.MD');
    expect(normalizeNotePath('Ideas/Note.md')).toBe('Ideas/Note.md');
  });

  it.each([
    '',
    '/absolute.md',
    'C:/absolute.md',
    'folder\\note.md',
    'folder//note.md',
    './note.md',
    'folder/../note.md',
    'folder/.obsidian/note.md',
    'folder/.OBSIDIAN/note.md',
    'note.txt',
    'note.md\0hidden',
  ])('rejects unsafe or unsupported path %j', (path) => {
    expect(() => normalizeNotePath(path)).toThrow(InvalidNotePathError);
  });
});
