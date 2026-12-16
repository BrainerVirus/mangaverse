import {
  toCategoryId,
  type CategoryId,
  type LibraryFilter,
  type LibraryStatus,
} from './library.js';
import { toProviderId, type ProviderId } from './manga.js';
import { isPlainObject } from './object.js';
import { createAppError, err, ok, type AppError, type AppResult } from './result.js';

declare const libraryViewIdBrand: unique symbol;
export type LibraryViewId = string & {
  readonly [libraryViewIdBrand]: typeof libraryViewIdBrand;
};

export function toLibraryViewId(id: string): LibraryViewId {
  return id as LibraryViewId;
}

/** Name bounds for a saved library view (trimmed before storing). */
export const LIBRARY_VIEW_NAME_MAX_LENGTH = 64;

/** Version tag carried inside the stored predicate JSON. */
export const LIBRARY_VIEW_PREDICATE_VERSION = 1 as const;

/**
 * The persisted predicate: a versioned wrapper around the exact supported
 * `LibraryViewState['filter']` shape. Unknown fields are refused on write and
 * on backup import; a stored row whose JSON fails validation is skipped on read.
 */
export interface LibraryViewPredicateV1 {
  readonly version: typeof LIBRARY_VIEW_PREDICATE_VERSION;
  readonly filter: LibraryFilter;
}

export type LibraryViewPredicate = LibraryViewPredicateV1;

/** A saved library view: a named local-only filter predicate, in chip order. */
export interface LibrarySavedView {
  readonly id: LibraryViewId;
  readonly name: string;
  readonly filter: LibraryFilter;
  /** Position in the chip row; lower comes first. */
  readonly position: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

const LIBRARY_FILTER_KEYS = new Set([
  'query',
  'categoryIds',
  'statuses',
  'favoritesOnly',
  'providerIds',
]);

const LIBRARY_STATUSES: ReadonlySet<string> = new Set([
  'reading',
  'completed',
  'on_hold',
  'dropped',
  'planned',
] satisfies LibraryStatus[]);

function invalidFilter(message: string, path?: string): AppError {
  return createAppError({
    code: 'library.view.filter_invalid',
    message,
    ...(path === undefined ? {} : { details: { path } }),
  });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validateStringList(value: unknown, path: string): AppResult<readonly string[]> {
  if (!Array.isArray(value) || !value.every(isNonEmptyString)) {
    return err(invalidFilter(`${path} must be an array of non-empty strings.`, path));
  }
  return ok([...new Set(value)]);
}

/**
 * Validates and canonicalizes a library filter predicate. Only the existing
 * supported fields are accepted: empty lists, a blank query and `false`
 * favorites are dropped so equal views compare equal.
 */
export function validateLibraryFilter(input: unknown): AppResult<LibraryFilter> {
  if (!isPlainObject(input)) {
    return err(invalidFilter('Library filter must be an object.'));
  }
  for (const key of Object.keys(input)) {
    if (!LIBRARY_FILTER_KEYS.has(key)) {
      return err(invalidFilter(`Unknown library filter field "${key}".`, `filter.${key}`));
    }
  }

  const result: {
    query?: string;
    categoryIds?: readonly CategoryId[];
    statuses?: readonly LibraryStatus[];
    favoritesOnly?: true;
    providerIds?: readonly ProviderId[];
  } = {};

  if (input['query'] !== undefined) {
    if (typeof input['query'] !== 'string') {
      return err(invalidFilter('Library query must be a string.', 'filter.query'));
    }
    const query = input['query'].trim();
    if (query.length > 0) result.query = query;
  }

  if (input['categoryIds'] !== undefined) {
    const list = validateStringList(input['categoryIds'], 'filter.categoryIds');
    if (!list.ok) return list;
    if (list.value.length > 0) result.categoryIds = list.value.map((id) => toCategoryId(id));
  }

  if (input['statuses'] !== undefined) {
    const raw = input['statuses'];
    if (
      !Array.isArray(raw) ||
      !raw.every(
        (value): value is LibraryStatus => typeof value === 'string' && LIBRARY_STATUSES.has(value),
      )
    ) {
      return err(
        invalidFilter(
          'Library statuses must be an array of known library statuses.',
          'filter.statuses',
        ),
      );
    }
    const unique = [...new Set(raw)];
    if (unique.length > 0) result.statuses = unique;
  }

  if (input['favoritesOnly'] !== undefined) {
    if (typeof input['favoritesOnly'] !== 'boolean') {
      return err(invalidFilter('Library favoritesOnly must be a boolean.', 'filter.favoritesOnly'));
    }
    if (input['favoritesOnly']) result.favoritesOnly = true;
  }

  if (input['providerIds'] !== undefined) {
    const list = validateStringList(input['providerIds'], 'filter.providerIds');
    if (!list.ok) return list;
    if (list.value.length > 0) result.providerIds = list.value.map((id) => toProviderId(id));
  }

  return ok(result);
}

/** Validates the stored versioned predicate wrapper. */
export function validateLibraryViewPredicate(input: unknown): AppResult<LibraryViewPredicateV1> {
  if (!isPlainObject(input)) {
    return err(
      createAppError({
        code: 'library.view.predicate_invalid',
        message: 'Saved view predicate must be an object.',
      }),
    );
  }
  for (const key of Object.keys(input)) {
    if (key !== 'version' && key !== 'filter') {
      return err(
        createAppError({
          code: 'library.view.predicate_invalid',
          message: `Unknown saved view predicate field "${key}".`,
          details: { path: `predicate.${key}` },
        }),
      );
    }
  }
  if (input['version'] !== LIBRARY_VIEW_PREDICATE_VERSION) {
    return err(
      createAppError({
        code: 'library.view.predicate_invalid',
        message: `Unsupported saved view predicate version. Expected ${LIBRARY_VIEW_PREDICATE_VERSION}.`,
        details: { path: 'predicate.version' },
      }),
    );
  }
  if (input['filter'] === undefined) {
    return err(
      createAppError({
        code: 'library.view.predicate_invalid',
        message: 'Saved view predicate filter is required.',
        details: { path: 'predicate.filter' },
      }),
    );
  }
  const filter = validateLibraryFilter(input['filter']);
  if (!filter.ok) {
    return err(
      createAppError({
        code: 'library.view.predicate_invalid',
        message: filter.error.message,
        ...(filter.error.details === undefined ? {} : { details: filter.error.details }),
      }),
    );
  }
  return ok({ version: LIBRARY_VIEW_PREDICATE_VERSION, filter: filter.value });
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
