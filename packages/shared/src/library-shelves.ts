import {
  toCategoryId,
  type CategoryId,
  type LibraryFilter,
  type LibraryStatus,
} from './library.js';
import { toProviderId, type ProviderId } from './manga.js';
import { isPlainObject } from './object.js';
import { createAppError, err, ok, type AppError, type AppResult } from './result.js';

/**
 * Versioned smart-shelf predicate grammar (W4.4/B3).
 *
 * A smart shelf is a named, local-only predicate evaluated live against the library.
 * Version 1 was the saved-view filter wrapper `{ version: 1, filter }`; version 2 is the
 * rule grammar below and remains the only version written. Validation canonicalizes every
 * rule and sorts/dedupes them so logically equal predicates serialize identically (the
 * stored JSON, backup round-trips and future sync records all depend on that).
 *
 * Shelves are local-only like categories' sibling saved views (owner decision O8d): they
 * are included in backups and never enter the sync outbox. The grammar still uses only
 * device-independent values (stable category/provider ids, enum statuses, canonical
 * numbers) so a later sync collection can carry it without changing stored predicates.
 */
export const LIBRARY_SHELF_PREDICATE_VERSION = 2 as const;
/** Version tag of the legacy saved-view wrapper `{ version: 1, filter }`. */
export const LIBRARY_VIEW_PREDICATE_VERSION = 1 as const;

export const LIBRARY_SHELF_MATCH_MODES = ['all', 'any'] as const;
export type LibraryShelfMatch = (typeof LIBRARY_SHELF_MATCH_MODES)[number];

export const LIBRARY_SHELF_RULE_FIELDS = [
  'query',
  'category',
  'status',
  'favorite',
  'provider',
  'unreadCount',
  'progress',
] as const;
export type LibraryShelfRuleField = (typeof LIBRARY_SHELF_RULE_FIELDS)[number];

export type LibraryShelfRule =
  | {
      readonly field: 'query';
      readonly op: 'contains';
      readonly value: string;
    }
  | {
      readonly field: 'category';
      readonly op: 'in' | 'not_in';
      readonly values: readonly CategoryId[];
    }
  | {
      readonly field: 'status';
      readonly op: 'in' | 'not_in';
      readonly values: readonly LibraryStatus[];
    }
  | {
      readonly field: 'favorite';
      readonly op: 'is';
      readonly value: boolean;
    }
  | {
      readonly field: 'provider';
      readonly op: 'in' | 'not_in';
      readonly values: readonly ProviderId[];
    }
  | {
      readonly field: 'unreadCount';
      readonly op: 'gte' | 'lte';
      readonly value: number;
    }
  | {
      readonly field: 'progress';
      readonly op: 'gte' | 'lte';
      readonly value: number;
    };

export interface LibraryShelfPredicate {
  readonly version: typeof LIBRARY_SHELF_PREDICATE_VERSION;
  readonly match: LibraryShelfMatch;
  readonly rules: readonly LibraryShelfRule[];
}

/** Alias naming the predicate as a saved view's versioned predicate. */
export type LibraryViewPredicateV2 = LibraryShelfPredicate;

/** Legacy v1 saved-view predicate wrapper, still read from existing rows and backups. */
export interface LibraryViewPredicateV1 {
  readonly version: typeof LIBRARY_VIEW_PREDICATE_VERSION;
  readonly filter: LibraryFilter;
}

export type LibraryViewPredicate = LibraryViewPredicateV1 | LibraryShelfPredicate;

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

export const LIBRARY_SHELF_UNREAD_MAX = 1_000_000;

function invalidFilter(message: string, path?: string): AppError {
  return createAppError({
    code: 'library.view.filter_invalid',
    message,
    ...(path === undefined ? {} : { details: { path } }),
  });
}

function invalidPredicate(message: string, path?: string): AppError {
  return createAppError({
    code: 'library.shelf.predicate_invalid',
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
 * Validates and canonicalizes the legacy library filter shape. Only the supported fields
 * are accepted: empty lists, a blank query and `false` favorites are dropped so equal
 * views compare equal.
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

function sortedUnique<T extends string>(values: readonly T[]): readonly T[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function ruleKey(rule: LibraryShelfRule): string {
  return JSON.stringify(rule);
}

/**
 * Canonical top-level predicate: rules are rebuilt in fixed property order, deduped and
 * sorted by their serialized key; an empty rule list always uses `all` (every title).
 */
export function canonicalizeLibraryShelfRules(
  match: LibraryShelfMatch,
  rules: readonly LibraryShelfRule[],
): LibraryShelfPredicate {
  const byKey = new Map<string, LibraryShelfRule>();
  for (const rule of rules) byKey.set(ruleKey(rule), rule);
  const sorted = [...byKey.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, rule]) => rule);
  return {
    version: LIBRARY_SHELF_PREDICATE_VERSION,
    match: sorted.length === 0 ? 'all' : match,
    rules: sorted,
  };
}

/** Builds the canonical smart-shelf equivalent of a validated legacy library filter. */
export function libraryFilterToShelfPredicate(filter: LibraryFilter): LibraryShelfPredicate {
  const rules: LibraryShelfRule[] = [];
  const query = filter.query?.trim() ?? '';
  if (query.length > 0) rules.push({ field: 'query', op: 'contains', value: query });
  if (filter.categoryIds !== undefined && filter.categoryIds.length > 0) {
    rules.push({
      field: 'category',
      op: 'in',
      values: sortedUnique(filter.categoryIds),
    });
  }
  if (filter.statuses !== undefined && filter.statuses.length > 0) {
    rules.push({
      field: 'status',
      op: 'in',
      values: sortedUnique(filter.statuses),
    });
  }
  if (filter.favoritesOnly === true) {
    rules.push({ field: 'favorite', op: 'is', value: true });
  }
  if (filter.providerIds !== undefined && filter.providerIds.length > 0) {
    rules.push({
      field: 'provider',
      op: 'in',
      values: sortedUnique(filter.providerIds),
    });
  }
  return canonicalizeLibraryShelfRules('all', rules);
}

function hasOnlyKeys(
  input: Record<string, unknown>,
  allowed: readonly string[],
): string | undefined {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) return key;
  }
  return undefined;
}

function validateRule(input: unknown, index: number): AppResult<LibraryShelfRule> {
  const path = `predicate.rules.${index}`;
  if (!isPlainObject(input)) {
    return err(invalidPredicate('Smart shelf rule must be an object.', path));
  }
  const field = input['field'];
  if (
    typeof field !== 'string' ||
    !(LIBRARY_SHELF_RULE_FIELDS as readonly string[]).includes(field)
  ) {
    return err(
      invalidPredicate(`Unknown smart shelf rule field "${String(field)}".`, `${path}.field`),
    );
  }

  switch (field) {
    case 'query': {
      const extra = hasOnlyKeys(input, ['field', 'op', 'value']);
      if (extra !== undefined) {
        return err(
          invalidPredicate(`Unknown smart shelf rule field "${extra}".`, `${path}.${extra}`),
        );
      }
      if (input['op'] !== 'contains') {
        return err(
          invalidPredicate(
            `Unknown smart shelf operator "${String(input['op'])}" for query.`,
            `${path}.op`,
          ),
        );
      }
      if (typeof input['value'] !== 'string') {
        return err(invalidPredicate('Smart shelf query value must be text.', `${path}.value`));
      }
      const value = input['value'].trim();
      if (value.length === 0) {
        return err(invalidPredicate('Smart shelf query value cannot be empty.', `${path}.value`));
      }
      return ok({ field: 'query', op: 'contains', value });
    }
    case 'category': {
      const extra = hasOnlyKeys(input, ['field', 'op', 'values']);
      if (extra !== undefined) {
        return err(
          invalidPredicate(`Unknown smart shelf rule field "${extra}".`, `${path}.${extra}`),
        );
      }
      if (input['op'] !== 'in' && input['op'] !== 'not_in') {
        return err(
          invalidPredicate(
            `Unknown smart shelf operator "${String(input['op'])}" for category.`,
            `${path}.op`,
          ),
        );
      }
      const list = validateRuleStringValues(input['values'], `${path}.values`);
      if (!list.ok) return list;
      return ok({ field: 'category', op: input['op'], values: list.value.map(toCategoryId) });
    }
    case 'status': {
      const extra = hasOnlyKeys(input, ['field', 'op', 'values']);
      if (extra !== undefined) {
        return err(
          invalidPredicate(`Unknown smart shelf rule field "${extra}".`, `${path}.${extra}`),
        );
      }
      if (input['op'] !== 'in' && input['op'] !== 'not_in') {
        return err(
          invalidPredicate(
            `Unknown smart shelf operator "${String(input['op'])}" for status.`,
            `${path}.op`,
          ),
        );
      }
      const raw = input['values'];
      if (
        !Array.isArray(raw) ||
        raw.length === 0 ||
        !raw.every(
          (value): value is LibraryStatus =>
            typeof value === 'string' && LIBRARY_STATUSES.has(value),
        )
      ) {
        return err(
          invalidPredicate(
            'Smart shelf status rule needs at least one known status.',
            `${path}.values`,
          ),
        );
      }
      return ok({ field: 'status', op: input['op'], values: sortedUnique(raw) });
    }
    case 'favorite': {
      const extra = hasOnlyKeys(input, ['field', 'op', 'value']);
      if (extra !== undefined) {
        return err(
          invalidPredicate(`Unknown smart shelf rule field "${extra}".`, `${path}.${extra}`),
        );
      }
      if (input['op'] !== 'is') {
        return err(
          invalidPredicate(
            `Unknown smart shelf operator "${String(input['op'])}" for favorite.`,
            `${path}.op`,
          ),
        );
      }
      if (typeof input['value'] !== 'boolean') {
        return err(
          invalidPredicate('Smart shelf favorite value must be true or false.', `${path}.value`),
        );
      }
      return ok({ field: 'favorite', op: 'is', value: input['value'] });
    }
    case 'provider': {
      const extra = hasOnlyKeys(input, ['field', 'op', 'values']);
      if (extra !== undefined) {
        return err(
          invalidPredicate(`Unknown smart shelf rule field "${extra}".`, `${path}.${extra}`),
        );
      }
      if (input['op'] !== 'in' && input['op'] !== 'not_in') {
        return err(
          invalidPredicate(
            `Unknown smart shelf operator "${String(input['op'])}" for provider.`,
            `${path}.op`,
          ),
        );
      }
      const list = validateRuleStringValues(input['values'], `${path}.values`);
      if (!list.ok) return list;
      return ok({ field: 'provider', op: input['op'], values: list.value.map(toProviderId) });
    }
    case 'unreadCount': {
      const extra = hasOnlyKeys(input, ['field', 'op', 'value']);
      if (extra !== undefined) {
        return err(
          invalidPredicate(`Unknown smart shelf rule field "${extra}".`, `${path}.${extra}`),
        );
      }
      if (input['op'] !== 'gte' && input['op'] !== 'lte') {
        return err(
          invalidPredicate(
            `Unknown smart shelf operator "${String(input['op'])}" for unreadCount.`,
            `${path}.op`,
          ),
        );
      }
      const value = input['value'];
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > LIBRARY_SHELF_UNREAD_MAX
      ) {
        return err(
          invalidPredicate(
            `Smart shelf unreadCount value must be a whole number from 0 to ${LIBRARY_SHELF_UNREAD_MAX}.`,
            `${path}.value`,
          ),
        );
      }
      return ok({ field: 'unreadCount', op: input['op'], value });
    }
    case 'progress': {
      const extra = hasOnlyKeys(input, ['field', 'op', 'value']);
      if (extra !== undefined) {
        return err(
          invalidPredicate(`Unknown smart shelf rule field "${extra}".`, `${path}.${extra}`),
        );
      }
      if (input['op'] !== 'gte' && input['op'] !== 'lte') {
        return err(
          invalidPredicate(
            `Unknown smart shelf operator "${String(input['op'])}" for progress.`,
            `${path}.op`,
          ),
        );
      }
      const value = input['value'];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
        return err(
          invalidPredicate(
            'Smart shelf progress value must be a whole number from 0 to 100.',
            `${path}.value`,
          ),
        );
      }
      return ok({ field: 'progress', op: input['op'], value });
    }
  }
  return err(invalidPredicate(`Unknown smart shelf rule field "${field}".`, `${path}.field`));
}

function validateRuleStringValues(raw: unknown, path: string): AppResult<readonly string[]> {
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    !raw.every((value): value is string => typeof value === 'string' && value.length > 0)
  ) {
    return err(
      invalidPredicate('Smart shelf rule values must be a non-empty array of strings.', path),
    );
  }
  return ok(sortedUnique(raw));
}

/**
 * Validates a stored smart-shelf predicate. Version 1 legacy wrappers validate through the
 * legacy filter grammar and normalize to the canonical version 2 predicate; version 2
 * inputs are canonicalized. Any other version, unknown wrapper field, unknown rule field
 * or unknown operator is refused.
 */
export function validateLibraryShelfPredicate(input: unknown): AppResult<LibraryShelfPredicate> {
  if (!isPlainObject(input)) {
    return err(invalidPredicate('Smart shelf predicate must be an object.'));
  }

  if (input['version'] === 1) {
    for (const key of Object.keys(input)) {
      if (key !== 'version' && key !== 'filter') {
        return err(
          invalidPredicate(`Unknown saved view predicate field "${key}".`, `predicate.${key}`),
        );
      }
    }
    if (input['filter'] === undefined) {
      return err(invalidPredicate('Saved view predicate filter is required.', 'predicate.filter'));
    }
    const filter = validateLibraryFilter(input['filter']);
    if (!filter.ok) {
      const detailPath = filter.error.details?.['path'];
      return err(
        invalidPredicate(
          filter.error.message,
          typeof detailPath === 'string' ? detailPath : 'predicate.filter',
        ),
      );
    }
    return ok(libraryFilterToShelfPredicate(filter.value));
  }

  if (input['version'] !== LIBRARY_SHELF_PREDICATE_VERSION) {
    return err(
      invalidPredicate(
        `Unsupported smart shelf predicate version. Expected ${LIBRARY_SHELF_PREDICATE_VERSION}.`,
        'predicate.version',
      ),
    );
  }

  for (const key of Object.keys(input)) {
    if (key !== 'version' && key !== 'match' && key !== 'rules') {
      return err(
        invalidPredicate(`Unknown smart shelf predicate field "${key}".`, `predicate.${key}`),
      );
    }
  }

  const rawMatch = input['match'];
  if (rawMatch !== undefined && rawMatch !== 'all' && rawMatch !== 'any') {
    return err(invalidPredicate('Smart shelf match must be "all" or "any".', 'predicate.match'));
  }
  const rawRules = input['rules'];
  if (rawRules !== undefined && !Array.isArray(rawRules)) {
    return err(invalidPredicate('Smart shelf rules must be an array.', 'predicate.rules'));
  }
  const rules: LibraryShelfRule[] = [];
  for (const [index, rawRule] of (rawRules ?? []).entries()) {
    const rule = validateRule(rawRule, index);
    if (!rule.ok) return rule;
    rules.push(rule.value);
  }
  return ok(canonicalizeLibraryShelfRules(rawMatch ?? 'all', rules));
}

/**
 * Canonical storage/backup serialization: fixed property order, sorted/deduped rules and
 * values, so logically equal predicates produce byte-identical JSON.
 */
export function serializeLibraryShelfPredicate(predicate: LibraryShelfPredicate): string {
  return JSON.stringify(canonicalizeLibraryShelfRules(predicate.match, predicate.rules));
}

/** Order-insensitive predicate equality through canonical serialization. */
export function libraryShelfPredicatesEqual(
  left: LibraryShelfPredicate,
  right: LibraryShelfPredicate,
): boolean {
  return serializeLibraryShelfPredicate(left) === serializeLibraryShelfPredicate(right);
}

/**
 * Projects a shelf predicate back to the legacy filter shape when every rule is exactly
 * representable there (one query, one any-of category/status/provider rule and favorites).
 * Returns undefined for smart rules (unread/progress/exclusions/any-of rules). Used only to
 * keep hand-built legacy filter equality for simple saved views; smart shelves match by id.
 */
export function libraryShelfPredicateToLegacyFilter(
  predicate: LibraryShelfPredicate,
): LibraryFilter | undefined {
  if (predicate.match !== 'all' && predicate.rules.length > 0) return undefined;
  const out: {
    query?: string;
    categoryIds?: readonly CategoryId[];
    statuses?: readonly LibraryStatus[];
    favoritesOnly?: true;
    providerIds?: readonly ProviderId[];
  } = {};
  const seen = new Set<LibraryShelfRuleField>();
  for (const rule of predicate.rules) {
    if (seen.has(rule.field)) return undefined;
    seen.add(rule.field);
    switch (rule.field) {
      case 'query':
        out.query = rule.value;
        break;
      case 'category':
        if (rule.op !== 'in') return undefined;
        out.categoryIds = rule.values;
        break;
      case 'status':
        if (rule.op !== 'in') return undefined;
        out.statuses = rule.values;
        break;
      case 'favorite':
        if (rule.value !== true) return undefined;
        out.favoritesOnly = true;
        break;
      case 'provider':
        if (rule.op !== 'in') return undefined;
        out.providerIds = rule.values;
        break;
      case 'unreadCount':
      case 'progress':
        return undefined;
    }
  }
  return out;
}

/** The fields a pure evaluator (and DB compiler) reads for one library title. */
export interface LibraryShelfSubject {
  readonly title: string;
  readonly alternativeTitles?: readonly string[];
  readonly categoryIds: readonly string[];
  readonly status: LibraryStatus;
  readonly favorite: boolean;
  readonly providerIds: readonly string[];
  readonly unreadCount: number;
  readonly progressPercent?: number;
}

function matchesRule(rule: LibraryShelfRule, subject: LibraryShelfSubject): boolean {
  switch (rule.field) {
    case 'query': {
      const needle = rule.value.toLowerCase();
      return (
        subject.title.toLowerCase().includes(needle) ||
        (subject.alternativeTitles ?? []).some((title) => title.toLowerCase().includes(needle))
      );
    }
    case 'category': {
      const member = subject.categoryIds.some((id) =>
        (rule.values as readonly string[]).includes(id),
      );
      return rule.op === 'in' ? member : !member;
    }
    case 'status': {
      const member = rule.values.includes(subject.status);
      return rule.op === 'in' ? member : !member;
    }
    case 'favorite':
      return subject.favorite === rule.value;
    case 'provider': {
      const member = subject.providerIds.some((id) =>
        (rule.values as readonly string[]).includes(id),
      );
      return rule.op === 'in' ? member : !member;
    }
    case 'unreadCount':
      return rule.op === 'gte'
        ? subject.unreadCount >= rule.value
        : subject.unreadCount <= rule.value;
    case 'progress': {
      const progress = Math.max(0, subject.progressPercent ?? 0);
      return rule.op === 'gte' ? progress >= rule.value : progress <= rule.value;
    }
  }
}

/** Pure evaluation of the grammar, kept in step with the SQLite compiler by tests. */
export function matchesLibraryShelfPredicate(
  predicate: LibraryShelfPredicate,
  subject: LibraryShelfSubject,
): boolean {
  if (predicate.rules.length === 0) return true;
  return predicate.match === 'all'
    ? predicate.rules.every((rule) => matchesRule(rule, subject))
    : predicate.rules.some((rule) => matchesRule(rule, subject));
}

/** Legacy v1 validator moved here so the grammar owns all predicate versions. */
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
  if (input['version'] !== 1) {
    return err(
      createAppError({
        code: 'library.view.predicate_invalid',
        message: 'Unsupported saved view predicate version. Expected 1.',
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
  return ok({ version: 1, filter: filter.value });
}
