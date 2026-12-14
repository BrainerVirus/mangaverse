import type { AppResult } from '@app/shared';
import { err, ok } from '@app/shared';

import { RECIPE_LIMITS, type RecipeChapterFeedReason } from './constants.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import type { RecipeOperationV2, RecipePagination } from './schema.js';
import type { ProviderChapter } from '../contract-types.js';

/**
 * A v2 chapter feed result (proposal §5 "V2 interpreter specifics"). A v1
 * recipe still returns its array; a v2 feed always reports whether the result is
 * complete and, when not, an opaque continuation for the next bounded pass.
 */
export interface RecipeChapterFeed {
  readonly items: readonly ProviderChapter[];
  readonly complete: boolean;
  readonly next?: string;
  readonly reason?: RecipeChapterFeedReason;
}

/** The next page this feed should request. It never carries source text as identity. */
export type RecipeChapterPageState =
  | { readonly mode: 'page' | 'offset'; readonly page: number }
  | { readonly mode: 'cursor'; readonly cursor: string };

function continuationError(message: string): AppResult<never> {
  return err(
    recipeError(RECIPE_ERROR_CODES.continuationInvalid, message, {
      limit: RECIPE_LIMITS.continuationLength,
    }),
  );
}

/** Encodes bounded page state. The caller treats the result as opaque. */
export function encodeChapterContinuation(state: RecipeChapterPageState): string {
  if (state.mode === 'cursor') {
    return `rv1:c:${encodeURIComponent(state.cursor)}`;
  }
  return `rv1:${state.mode === 'page' ? 'p' : 'o'}:${state.page}`;
}

function paginationMode(
  pagination: RecipePagination | undefined,
): RecipePagination['mode'] | undefined {
  return pagination?.mode;
}

/**
 * Validates an opaque continuation against this operation's pagination. A page,
 * offset, cursor, limit or version that does not fit is a typed failure before
 * any request; a token for another operation never runs.
 */
export function parseChapterContinuation(
  value: unknown,
  operation: RecipeOperationV2,
): AppResult<RecipeChapterPageState | undefined> {
  if (value === undefined) return ok(undefined);
  if (typeof value !== 'string' || value.length === 0) {
    return continuationError('A chapter continuation must be a non-empty string.');
  }
  if (value.length > RECIPE_LIMITS.continuationLength) {
    return continuationError('A chapter continuation is too long.');
  }
  const mode = paginationMode(operation.pagination);
  if (mode !== 'page' && mode !== 'offset' && mode !== 'cursor') {
    return continuationError('This chapter operation has no resumable pagination.');
  }
  if (mode === 'cursor') {
    if (!value.startsWith('rv1:c:')) {
      return continuationError('A cursor continuation has the wrong shape.');
    }
    const decoded = new URLSearchParams(`c=${value.slice('rv1:c:'.length)}`).get('c');
    if (decoded === null) {
      return continuationError('A cursor continuation is malformed.');
    }
    const cursor = decoded;
    if (cursor.length === 0 || cursor.length > RECIPE_LIMITS.continuationLength) {
      return continuationError('A cursor continuation value is empty or too long.');
    }
    return ok({ mode, cursor });
  }
  const prefix = mode === 'page' ? 'rv1:p:' : 'rv1:o:';
  if (!value.startsWith(prefix)) {
    return continuationError('A page continuation has the wrong shape.');
  }
  const raw = value.slice(prefix.length);
  if (!/^[1-9][0-9]{0,4}$/.test(raw)) {
    return continuationError('A page continuation is not a page number.');
  }
  const page = Number(raw);
  if (!Number.isSafeInteger(page) || page < 1 || page > RECIPE_LIMITS.page) {
    return continuationError('A page continuation is outside the page bound.');
  }
  return ok({ mode, page });
}
