import { createAppError, err, ok, type AppResult } from './result.js';
import type { LibraryShelfPredicate } from './library-shelves.js';

declare const libraryViewIdBrand: unique symbol;
export type LibraryViewId = string & {
  readonly [libraryViewIdBrand]: typeof libraryViewIdBrand;
};

export function toLibraryViewId(id: string): LibraryViewId {
  return id as LibraryViewId;
}

/** Name bounds for a saved library view (trimmed before storing). */
export const LIBRARY_VIEW_NAME_MAX_LENGTH = 64;

/**
 * A saved library shelf: a named local-only predicate (version 2 smart-shelf grammar;
 * legacy v1 filters normalize into it on read). Included in backups, never synced.
 */
export interface LibrarySavedView {
  readonly id: LibraryViewId;
  readonly name: string;
  readonly predicate: LibraryShelfPredicate;
  /** Position in the chip row; lower comes first. */
  readonly position: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/** Validates a saved view name: trimmed, non-empty and within the length cap. */
export function validateLibraryViewName(input: unknown): AppResult<string> {
  if (typeof input !== 'string') {
    return err(
      createAppError({ code: 'db.library.view_name_invalid', message: 'View name must be text.' }),
    );
  }
  const name = input.trim();
  if (name.length === 0) {
    return err(
      createAppError({
        code: 'db.library.view_name_empty',
        message: 'View name cannot be empty.',
      }),
    );
  }
  if (name.length > LIBRARY_VIEW_NAME_MAX_LENGTH) {
    return err(
      createAppError({
        code: 'db.library.view_name_too_long',
        message: `View name must be at most ${LIBRARY_VIEW_NAME_MAX_LENGTH} characters.`,
      }),
    );
  }
  return ok(name);
}
