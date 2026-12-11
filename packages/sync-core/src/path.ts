export class InvalidNotePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidNotePathError';
  }
}

/** Returns the canonical relative path used for note identity and uniqueness. */
export function normalizeNotePath(input: string): string {
  if (input.length === 0 || input.includes('\0')) {
    throw new InvalidNotePathError('Path must be non-empty and cannot contain NUL.');
  }

  if (
    input.startsWith('/') ||
    input.startsWith('\\') ||
    input.includes('\\') ||
    /^[A-Za-z]:\//.test(input)
  ) {
    throw new InvalidNotePathError('Path must be relative and use forward slashes.');
  }

  const path = input.normalize('NFC');
  const segments = path.split('/');

  if (
    segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === '.' ||
        segment === '..' ||
        /[\u0000-\u001f\u007f]/.test(segment),
    )
  ) {
    throw new InvalidNotePathError('Path cannot contain empty, dot, or parent segments.');
  }

  if (segments.some((segment) => segment.toLowerCase() === '.obsidian')) {
    throw new InvalidNotePathError('The .obsidian directory is excluded from synchronization.');
  }

  if (!path.toLowerCase().endsWith('.md')) {
    throw new InvalidNotePathError('Only Markdown files can be synchronized.');
  }

  return path;
}
