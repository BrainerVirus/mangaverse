import type { AppResult } from '@app/shared';
import { err, ok } from '@app/shared';

import { canonicalTextHash } from './canonical.js';
import {
  RECIPE_LIMITS,
  type RecipeChapterFeedReason,
  type RecipeOperationName,
} from './constants.js';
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

/** The installation tuple a continuation token is bound to. */
export interface RecipeContinuationBinding {
  readonly providerId: string;
  readonly recipeDigest: string;
}

const TOKEN_VERSION = 'rc2';
const TOKEN_HASH_LENGTH = 32;

function continuationError(message: string): AppResult<never> {
  return err(
    recipeError(RECIPE_ERROR_CODES.continuationInvalid, message, {
      limit: RECIPE_LIMITS.continuationLength,
    }),
  );
}

async function bindingHash(
  binding: RecipeContinuationBinding,
  operation: RecipeOperationName,
): Promise<string> {
  return canonicalTextHash(
    `recipe-continuation-binding|${binding.providerId}|${binding.recipeDigest}|${operation}`,
    TOKEN_HASH_LENGTH,
  );
}

function stateValue(state: RecipeChapterPageState): string {
  if (state.mode === 'cursor') return `c:${encodeURIComponent(state.cursor)}`;
  return `${state.mode === 'page' ? 'p' : 'o'}:${state.page}`;
}

/**
 * Encodes bounded, bound page state. Returns `undefined` when a token would
 * exceed the RPC continuation bound, so the caller emits a typed incomplete
 * feed with no `next` instead of an RPC-invalid result.
 */
export async function encodeChapterContinuation(
  state: RecipeChapterPageState,
  binding: RecipeContinuationBinding,
  operation: RecipeOperationName,
): Promise<string | undefined> {
  const bindingPart = await bindingHash(binding, operation);
  const body = `${TOKEN_VERSION}:${bindingPart}:${stateValue(state)}`;
  const check = await canonicalTextHash(body, TOKEN_HASH_LENGTH);
  const token = `${body}:${check}`;
  return token.length <= RECIPE_LIMITS.continuationLength ? token : undefined;
}

function paginationMode(
  pagination: RecipePagination | undefined,
): RecipePagination['mode'] | undefined {
  return pagination?.mode;
}

/**
 * Validates an opaque continuation against this operation's pagination, the
 * provider/digest/operation binding and its integrity checksum. Any mismatch,
 * bit flip, truncation or wrong pagination mode fails before a request.
 */
export async function parseChapterContinuation(
  value: unknown,
  operation: RecipeOperationV2,
  binding: RecipeContinuationBinding,
  operationName: RecipeOperationName,
): Promise<AppResult<RecipeChapterPageState | undefined>> {
  if (value === undefined) return ok(undefined);
  if (typeof value !== 'string' || value.length === 0) {
    return continuationError('A chapter continuation must be a non-empty string.');
  }
  if (value.length > RECIPE_LIMITS.continuationLength) {
    return continuationError('A chapter continuation is too long.');
  }
  const parts = value.split(':');
  if (parts.length !== 5) {
    return continuationError('A chapter continuation has the wrong shape.');
  }
  const [version, bound, kind, payload, check] = parts;
  if (version !== TOKEN_VERSION) {
    return continuationError('A chapter continuation has an unknown version.');
  }
  if (
    bound === undefined ||
    payload === undefined ||
    check === undefined ||
    !/^[0-9a-f]{32}$/.test(bound) ||
    !/^[0-9a-f]{32}$/.test(check)
  ) {
    return continuationError('A chapter continuation is malformed.');
  }
  const expectedBinding = await bindingHash(binding, operationName);
  if (bound !== expectedBinding) {
    return continuationError('A chapter continuation belongs to another provider or recipe.');
  }
  const body = `${version}:${bound}:${kind}:${payload}`;
  const expectedCheck = await canonicalTextHash(body, TOKEN_HASH_LENGTH);
  if (check !== expectedCheck) {
    return continuationError('A chapter continuation failed its integrity check.');
  }
  const mode = paginationMode(operation.pagination);
  if (mode !== 'page' && mode !== 'offset' && mode !== 'cursor') {
    return continuationError('This chapter operation has no resumable pagination.');
  }
  if (mode === 'cursor') {
    if (kind !== 'c') return continuationError('A cursor continuation has the wrong shape.');
    const cursor = new URLSearchParams(`c=${payload}`).get('c');
    if (
      cursor === null ||
      cursor.length === 0 ||
      cursor.length > RECIPE_LIMITS.continuationLength
    ) {
      return continuationError('A cursor continuation value is empty or too long.');
    }
    return ok({ mode, cursor });
  }
  if (kind !== (mode === 'page' ? 'p' : 'o')) {
    return continuationError('A page continuation has the wrong shape.');
  }
  if (!/^[1-9][0-9]{0,4}$/.test(payload)) {
    return continuationError('A page continuation is not a page number.');
  }
  const page = Number(payload);
  if (!Number.isSafeInteger(page) || page < 1 || page > RECIPE_LIMITS.page) {
    return continuationError('A page continuation is outside the page bound.');
  }
  return ok({ mode, page });
}
