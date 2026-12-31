import type { AppError, AppResult, ContentRating, ContentSelection } from '@app/shared';
import {
  chapterLanguageAllowed,
  createAppError,
  err,
  normalizeLanguageTag,
  ok,
  parseMangaDemographic,
  parseMangaStatus,
  parseReleaseYear,
  singleDeclaredLanguage,
  toProviderMangaId,
  UNKNOWN_LANGUAGE_TAG,
} from '@app/shared';
import { type HTMLElement } from 'node-html-parser';

import type {
  ProviderChapter,
  ProviderDetails,
  ProviderPage,
  ProviderRequest,
  ProviderSearchResult,
  ProviderSearchResultItem,
  ProviderSeriesFacts,
} from '../contract-types.js';
import { parseHtml } from '../parse-html.js';
import type { ProviderRequestClient } from '../request-client.js';
import {
  isRecipeSearchShapedOperation,
  RECIPE_CLIENT_FILTER_DEFAULT_CACHE_TTL_MS,
  RECIPE_CLIENT_FILTER_DEFAULT_LIMIT,
  RECIPE_DEFAULT_TIMEOUT_MS,
  RECIPE_LIMITS,
  type RecipeChapterFeedReason,
  type RecipeOperationName,
} from './constants.js';
import {
  buildCatalogCacheKey,
  defaultRecipeCatalogCache,
  filterAndPaginateCatalog,
  indexCatalogEntry,
  type IndexedCatalogEntry,
  type RecipeCatalogCache,
} from './client-filter.js';
import { isDeclaredRecipeHost } from './domain.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import { parseBoundedJson, utf8ByteLength } from './json.js';
import {
  resolveRecipeLanguagePlan,
  resolveRecipeLanguagePlanFor,
  type ResolvedRecipeLanguagePlan,
} from './language-plan.js';
import {
  encodeChapterContinuation,
  parseChapterContinuation,
  type RecipeChapterFeed,
  type RecipeChapterPageState,
  type RecipeContinuationBinding,
} from './paging.js';
import { evaluateJsonPath, parseJsonPath } from './path.js';
import { canonicalDocumentText, canonicalTextHash } from './canonical.js';
import {
  isSafeRecipeGenreValue,
  type Recipe,
  type RecipeHtmlMapEntry,
  type RecipeHtmlMapEntryV2,
  type RecipeMapEntry,
  type RecipeMapEntryV2,
  type RecipeOperation,
  type RecipeOperationV2,
  type RecipeOperationStepPlan,
  type RecipeParamSpec,
  type RecipeRequest,
  type RecipeRequestV2,
  type RecipeTransformV2,
  type RecipeV1,
  type RecipeV2,
  recipeOperationSteps,
  validateRecipeDocument,
} from './schema.js';
import { parseRecipeStepRef } from './step-ref.js';
import { parseSelector, selectElements } from './selectors.js';
import { parseTemplate, substituteTemplate, substituteTemplateRaw } from './template.js';
import { applyRecipeTransform } from './transforms.js';

/** The injected transport plus an optional clock for the cooperative budget. */
export interface RecipeEngineDeps {
  readonly request: ProviderRequestClient['request'];
  readonly now?: () => number;
  /** The resolved atomic content choice for a v2 operation (S8 stage 2). */
  readonly contentSelection?: ContentSelection | undefined;
  /** The installation tuple a v2 continuation token is bound to. */
  readonly continuationBinding?: RecipeContinuationBinding;
  /** Optional isolated in-memory catalog cache for v2 `clientFilter` search operations. */
  readonly catalogCache?: RecipeCatalogCache;
}

export interface RecipeSearchParams extends Readonly<Record<string, unknown>> {
  readonly query?: string;
  readonly page?: number;
  readonly limit?: number;
  readonly offset?: number;
}

export interface RecipeDetailParams extends Readonly<Record<string, unknown>> {
  readonly mangaId: string;
}

export interface RecipeChaptersParams extends Readonly<Record<string, unknown>> {
  readonly mangaId: string;
  readonly page?: number;
  readonly limit?: number;
  /** Opaque v2 continuation from an earlier incomplete feed pass. */
  readonly continuation?: string;
}

export interface RecipePagesParams extends Readonly<Record<string, unknown>> {
  readonly mangaId: string;
  readonly chapterId: string;
}

export interface RecipeBrowseParams extends Readonly<Record<string, unknown>> {
  readonly page?: number;
  readonly limit?: number;
  readonly offset?: number;
}

export interface RecipeBrowseGenreParams extends RecipeBrowseParams {
  readonly genre: string;
}

export interface RecipeOperationResultMap {
  readonly search: ProviderSearchResult;
  readonly detail: ProviderDetails;
  /**
   * A v1 document and `runRecipeOperation` keep the array shape (S8). A v2
   * worker uses `runRecipeOperationPage` and the runtime result map below.
   */
  readonly chapters: readonly ProviderChapter[];
  readonly pages: readonly ProviderPage[];
  readonly browseLatest: ProviderSearchResult;
  readonly browsePopular: ProviderSearchResult;
  readonly browseTrending: ProviderSearchResult;
  readonly browseRecent: ProviderSearchResult;
  readonly browseTopRated: ProviderSearchResult;
  readonly browseFinished: ProviderSearchResult;
  readonly browseGenre: ProviderSearchResult;
}

/** Results a worker can send: v2 chapters may be a complete-or-resumable feed. */
export interface RecipeRuntimeResultMap {
  readonly search: ProviderSearchResult;
  readonly detail: ProviderDetails;
  readonly chapters: readonly ProviderChapter[] | RecipeChapterFeed;
  readonly pages: readonly ProviderPage[];
  readonly browseLatest: ProviderSearchResult;
  readonly browsePopular: ProviderSearchResult;
  readonly browseTrending: ProviderSearchResult;
  readonly browseRecent: ProviderSearchResult;
  readonly browseTopRated: ProviderSearchResult;
  readonly browseFinished: ProviderSearchResult;
  readonly browseGenre: ProviderSearchResult;
}

type RecipeOperationResult = RecipeOperationResultMap[RecipeOperationName];

interface JsonMapperContext {
  readonly domains: readonly string[];
  readonly baseUrl: string;
  readonly contextValues: Readonly<Record<string, unknown>>;
}

type JsonOperation = Extract<RecipeOperation, { response: 'json' }>;
type HtmlOperation = Extract<RecipeOperation, { response: 'html' }>;
type JsonOperationV2 =
  | Extract<RecipeOperationV2, { response: 'json' }>
  | (Omit<Extract<RecipeOperationV2, { response: 'html' }>, 'jsonScript' | 'items' | 'map'> & {
      jsonScript: string;
      items: string | string[];
      map: Record<string, RecipeMapEntryV2>;
    });
type HtmlOperationV2 = Omit<
  Extract<RecipeOperationV2, { response: 'html' }>,
  'jsonScript' | 'items' | 'map'
> & {
  jsonScript?: undefined;
  items: string;
  map: Record<string, RecipeHtmlMapEntryV2>;
};

function isJsonMappedOperation(op: RecipeOperation | RecipeOperationV2): boolean {
  return op.response === 'json' || ('jsonScript' in op && op.jsonScript !== undefined);
}

interface ItemMapper {
  readonly scalar: (field: string) => AppResult<unknown>;
  readonly values: (field: string) => AppResult<readonly unknown[]>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

function readFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function templateText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/** Text fields accept primitives and locale maps (`en`, then the first string). */
function asText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (!isRecord(value)) return undefined;
  const english = value['en'];
  if (typeof english === 'string' && english.length > 0) return english;
  for (const candidate of Object.values(value)) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  return readFiniteNumber(value);
}

function applyEntryTransform(
  transform: RecipeTransformV2 | undefined,
  value: unknown,
  baseUrl: string,
): AppResult<unknown> {
  if (transform === undefined || value === undefined) return ok(value);
  return applyRecipeTransform(transform, value, { baseUrl });
}

function applyEntryTransformToValues(
  transform: RecipeTransformV2 | undefined,
  values: readonly unknown[],
  baseUrl: string,
): AppResult<readonly unknown[]> {
  if (transform === undefined) return ok(values);
  const transformed: unknown[] = [];
  for (const value of values) {
    const applied = applyEntryTransform(transform, value, baseUrl);
    if (!applied.ok) return applied;
    transformed.push(applied.value);
  }
  return ok(transformed);
}

type SortKey =
  | { readonly kind: 'missing' }
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean };

type SortableKey = Exclude<SortKey, { readonly kind: 'missing' }>;

interface SelectionComparisonBudget {
  count: number;
}

function sortKeyOf(value: unknown): SortKey {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { kind: 'number', value };
  }
  if (typeof value === 'string') return { kind: 'string', value };
  if (typeof value === 'boolean') return { kind: 'boolean', value };
  return { kind: 'missing' };
}

function sortRank(key: SortableKey): number {
  if (key.kind === 'number') return 0;
  if (key.kind === 'string') return 1;
  return 2;
}

function compareSortKeys(left: SortKey, right: SortKey, order: 'asc' | 'desc'): number {
  if (left.kind === 'missing' && right.kind === 'missing') return 0;
  if (left.kind === 'missing') return 1;
  if (right.kind === 'missing') return -1;
  const leftKey = left as SortableKey;
  const rightKey = right as SortableKey;
  let comparison: number;
  const leftRank = sortRank(leftKey);
  const rightRank = sortRank(rightKey);
  if (leftRank !== rightRank) {
    comparison = leftRank - rightRank;
  } else if (leftKey.kind === 'number' && rightKey.kind === 'number') {
    comparison = leftKey.value < rightKey.value ? -1 : leftKey.value > rightKey.value ? 1 : 0;
  } else if (leftKey.kind === 'string' && rightKey.kind === 'string') {
    comparison = leftKey.value < rightKey.value ? -1 : leftKey.value > rightKey.value ? 1 : 0;
  } else if (leftKey.kind === 'boolean' && rightKey.kind === 'boolean') {
    comparison = leftKey.value === rightKey.value ? 0 : leftKey.value ? 1 : -1;
  } else {
    comparison = 0;
  }
  return order === 'desc' ? -comparison : comparison;
}

function spendSelectionComparison(budget: SelectionComparisonBudget): boolean {
  budget.count += 1;
  return budget.count <= RECIPE_LIMITS.selectionComparisons;
}

function selectionComparisonsExceeded(): AppResult<never> {
  return err(
    recipeError(
      RECIPE_ERROR_CODES.itemLimit,
      `Selection exceeded ${RECIPE_LIMITS.selectionComparisons} comparisons.`,
      { limit: RECIPE_LIMITS.selectionComparisons },
    ),
  );
}

function selectionList(values: readonly unknown[]): AppResult<readonly unknown[]> {
  const list =
    values.length === 1 && Array.isArray(values[0]) ? (values[0] as readonly unknown[]) : values;
  if (list.length > RECIPE_LIMITS.selectionList) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Selection list exceeds ${RECIPE_LIMITS.selectionList} entries.`,
        { limit: RECIPE_LIMITS.selectionList, count: list.length },
      ),
    );
  }
  return ok(list);
}

function evaluateSelectionField(
  element: unknown,
  expression: string,
): AppResult<readonly unknown[]> {
  const parsed = parseJsonPath(expression, false);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Selection path "${expression}" is invalid.`, {
        path: expression,
      }),
    );
  }
  const evaluation = evaluateJsonPath(element, parsed.steps, RECIPE_LIMITS.selectionList);
  if (evaluation.overflow) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Selection path "${expression}" selected more than ${RECIPE_LIMITS.selectionList} values.`,
        { path: expression, limit: RECIPE_LIMITS.selectionList },
      ),
    );
  }
  return ok(evaluation.values);
}

function sortSelectionList(
  list: readonly unknown[],
  sortBy: string,
  order: 'asc' | 'desc',
  budget: SelectionComparisonBudget,
): AppResult<readonly unknown[]> {
  const parsed = parseJsonPath(sortBy, false);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Sort path "${sortBy}" is invalid.`, {
        path: sortBy,
      }),
    );
  }
  const keyed: Array<{ readonly key: SortKey; readonly value: unknown }> = [];
  for (const item of list) {
    const evaluation = evaluateJsonPath(item, parsed.steps, RECIPE_LIMITS.selectionList);
    if (evaluation.overflow) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.itemLimit,
          `Sort path "${sortBy}" selected more than ${RECIPE_LIMITS.selectionList} values.`,
          { path: sortBy, limit: RECIPE_LIMITS.selectionList },
        ),
      );
    }
    const key: SortKey =
      evaluation.values.length === 1 ? sortKeyOf(evaluation.values[0]) : { kind: 'missing' };
    keyed.push({ key, value: item });
  }
  if (keyed.length <= 1) return ok(keyed.map((entry) => entry.value));
  let source = keyed;
  let target: Array<{ readonly key: SortKey; readonly value: unknown }> = new Array(keyed.length);
  for (let width = 1; width < keyed.length; width *= 2) {
    for (let left = 0; left < keyed.length; left += 2 * width) {
      const mid = Math.min(left + width, keyed.length);
      const end = Math.min(left + 2 * width, keyed.length);
      let i = left;
      let j = mid;
      let k = left;
      while (i < mid && j < end) {
        if (!spendSelectionComparison(budget)) return selectionComparisonsExceeded();
        const leftEntry = source[i]!;
        const rightEntry = source[j]!;
        if (compareSortKeys(leftEntry.key, rightEntry.key, order) <= 0) {
          target[k] = leftEntry;
          i += 1;
        } else {
          target[k] = rightEntry;
          j += 1;
        }
        k += 1;
      }
      while (i < mid) {
        target[k] = source[i]!;
        i += 1;
        k += 1;
      }
      while (j < end) {
        target[k] = source[j]!;
        j += 1;
        k += 1;
      }
    }
    const swap = source;
    source = target;
    target = swap;
  }
  return ok(source.map((entry) => entry.value));
}

type JsonPathSelectionV2 = Extract<RecipeMapEntryV2, { readonly path: string }>;

function resolveV2PathSelection(
  entry: JsonPathSelectionV2,
  values: readonly unknown[],
  context: JsonMapperContext,
): AppResult<readonly unknown[]> {
  const budget: SelectionComparisonBudget = { count: 0 };
  const initialList = selectionList(values);
  if (!initialList.ok) return initialList;
  let listValues: readonly unknown[] = initialList.value;
  if (entry.sortBy !== undefined) {
    const sorted = sortSelectionList(listValues, entry.sortBy, entry.order ?? 'asc', budget);
    if (!sorted.ok) return sorted;
    listValues = sorted.value;
  }
  let selectedValues: readonly unknown[] = listValues;
  if (entry.firstWhere !== undefined) {
    const predicate = entry.firstWhere;
    const matched: Array<unknown> = [];
    for (const element of listValues) {
      if (!spendSelectionComparison(budget)) return selectionComparisonsExceeded();
      const fieldValues = evaluateSelectionField(element, predicate.field);
      if (!fieldValues.ok) return fieldValues;
      if (fieldValues.value.length === 1 && fieldValues.value[0] === predicate.equals) {
        matched.push(element);
        break;
      }
    }
    if (matched.length === 0) {
      selectedValues = [];
    } else if (predicate.select !== undefined) {
      const selected = evaluateSelectionField(matched[0], predicate.select);
      if (!selected.ok) return selected;
      selectedValues = selected.value;
    } else {
      selectedValues = matched;
    }
  } else if (entry.sortBy !== undefined && entry.select !== undefined) {
    const collected: unknown[] = [];
    for (const element of listValues) {
      const valuesForElement = evaluateSelectionField(element, entry.select);
      if (!valuesForElement.ok) return valuesForElement;
      for (const value of valuesForElement.value) {
        collected.push(value);
        if (collected.length > RECIPE_LIMITS.selectionList) {
          return err(
            recipeError(
              RECIPE_ERROR_CODES.itemLimit,
              `Selection list exceeds ${RECIPE_LIMITS.selectionList} entries.`,
              { limit: RECIPE_LIMITS.selectionList, count: collected.length },
            ),
          );
        }
      }
    }
    selectedValues = collected;
  }
  return applyEntryTransformToValues(entry.transform, selectedValues, context.baseUrl);
}

function evaluateItemPath(
  item: unknown,
  expression: string,
  cap: number,
): AppResult<readonly unknown[]> {
  const parsed = parseJsonPath(expression, false);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Map path "${expression}" is invalid.`, {
        path: expression,
      }),
    );
  }
  const evaluation = evaluateJsonPath(item, parsed.steps, cap);
  if (evaluation.overflow) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Map path "${expression}" selected more than ${cap} values.`,
        { path: expression, limit: cap },
      ),
    );
  }
  return ok(evaluation.values);
}

function resolveJsonEntry(
  entry: RecipeMapEntry | RecipeMapEntryV2,
  item: unknown,
  context: JsonMapperContext,
): AppResult<readonly unknown[]> {
  if (typeof entry === 'string') {
    return evaluateItemPath(item, entry, RECIPE_LIMITS.items * 4);
  }
  if ('path' in entry) {
    const values = evaluateItemPath(item, entry.path, RECIPE_LIMITS.items * 4);
    if (!values.ok) return values;
    if ('sortBy' in entry || 'firstWhere' in entry || 'select' in entry || 'order' in entry) {
      return resolveV2PathSelection(entry as JsonPathSelectionV2, values.value, context);
    }
    return applyEntryTransformToValues(entry.transform, values.value, context.baseUrl);
  }
  const parsed = parseTemplate(entry.template);
  if (!parsed.ok) {
    return err(recipeError(RECIPE_ERROR_CODES.invalid, 'Map template is invalid.'));
  }
  const values: Record<string, string> = {};
  const itemValues = 'values' in entry ? entry.values : undefined;
  for (const name of parsed.names) {
    let source: unknown;
    if (itemValues !== undefined && Object.prototype.hasOwnProperty.call(itemValues, name)) {
      const expr = itemValues[name];
      if (expr === undefined) return ok([]);
      const evaluated = evaluateItemPath(item, expr, 4);
      if (!evaluated.ok) return evaluated;
      source = evaluated.value[0];
    } else {
      source = name === 'item' ? item : context.contextValues[name];
    }
    const text = templateText(source);
    if (text === undefined) return ok([]);
    values[name] = text;
  }
  const substituted = substituteTemplateRaw(entry.template, values);
  if (!substituted.ok) return ok([]);
  const value = applyEntryTransform(entry.transform, substituted.value, context.baseUrl);
  if (!value.ok) return value;
  return ok(value.value === undefined ? [] : [value.value]);
}

function resolveHtmlEntry(
  entry: RecipeHtmlMapEntry | RecipeHtmlMapEntryV2,
  element: HTMLElement,
  baseUrl: string,
  extended: boolean,
): AppResult<readonly unknown[]> {
  let target = element;
  if (entry.selector !== undefined) {
    const parsed = parseSelector(entry.selector, { extended });
    if (!parsed.ok) {
      return err(
        recipeError(RECIPE_ERROR_CODES.invalid, `Map selector is invalid: ${parsed.reason}`, {
          selector: entry.selector,
        }),
      );
    }
    const selected = selectElements(element, parsed.groups, true, 1, { extended });
    if (extended && selected.budgetExceeded) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.selectorLimit,
          `Selector walk exceeded ${RECIPE_LIMITS.selectorNodes} elements.`,
          { limit: RECIPE_LIMITS.selectorNodes },
        ),
      );
    }
    const first = selected.elements[0];
    if (first === undefined) return ok([]);
    target = first;
  }
  const transformName =
    typeof entry.transform === 'string' ? entry.transform : entry.transform?.name;
  const raw =
    entry.attr !== undefined
      ? target.getAttribute(entry.attr)
      : transformName === 'strip-html'
        ? target.innerHTML
        : target.text;
  if (raw === undefined) return ok([]);
  const value = applyEntryTransform(entry.transform, raw, baseUrl);
  if (!value.ok) return value;
  return ok(value.value === undefined ? [] : [value.value]);
}

function createJsonMapper(
  op: JsonOperation | JsonOperationV2,
  item: unknown,
  context: JsonMapperContext,
): ItemMapper {
  const values = (field: string): AppResult<readonly unknown[]> => {
    const entry = op.map[field];
    if (entry === undefined) return ok([]);
    return resolveJsonEntry(entry, item, context);
  };
  return {
    values,
    scalar: (field) => {
      const resolved = values(field);
      if (!resolved.ok) return resolved;
      if (resolved.value.length > 1) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.parseAmbiguous,
            `Map field "${field}" selected ${resolved.value.length} values (expected one).`,
            { field, count: resolved.value.length },
          ),
        );
      }
      return ok(resolved.value[0]);
    },
  };
}

function createHtmlMapper(
  op: HtmlOperation | HtmlOperationV2,
  element: HTMLElement,
  baseUrl: string,
  extended: boolean,
): ItemMapper {
  const values = (field: string): AppResult<readonly unknown[]> => {
    const entry = op.map[field];
    if (entry === undefined) return ok([]);
    return resolveHtmlEntry(entry, element, baseUrl, extended);
  };
  return {
    values,
    scalar: (field) => {
      const resolved = values(field);
      if (!resolved.ok) return resolved;
      if (resolved.value.length > 1) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.parseAmbiguous,
            `Map field "${field}" selected ${resolved.value.length} values (expected one).`,
            { field, count: resolved.value.length },
          ),
        );
      }
      return ok(resolved.value[0]);
    },
  };
}

function requiredText(mapper: ItemMapper, field: string, itemIndex: number): AppResult<string> {
  const value = mapper.scalar(field);
  if (!value.ok) return value;
  const text = asText(value.value);
  if (text === undefined) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.parseMissing,
        `Map field "${field}" is missing for item ${itemIndex}.`,
        { field, item: itemIndex },
      ),
    );
  }
  if (text.length > RECIPE_LIMITS.stringLength) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.stringLimit,
        `Map field "${field}" exceeds ${RECIPE_LIMITS.stringLength} characters.`,
        { field, size: text.length },
      ),
    );
  }
  return ok(text);
}

function optionalText(
  mapper: ItemMapper,
  field: string,
  itemIndex: number,
): AppResult<string | undefined> {
  const value = mapper.scalar(field);
  if (!value.ok) return value;
  const text = asText(value.value);
  if (text === undefined) return ok(undefined);
  if (text.length > RECIPE_LIMITS.stringLength) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.stringLimit,
        `Map field "${field}" exceeds ${RECIPE_LIMITS.stringLength} characters.`,
        { field, size: text.length, item: itemIndex },
      ),
    );
  }
  return ok(text);
}

function checkUrl(text: string, field: string, domains: readonly string[]): AppResult<string> {
  if (!URL.canParse(text)) {
    return err(
      recipeError(RECIPE_ERROR_CODES.parseInvalid, `Map field "${field}" is not a valid URL.`, {
        field,
      }),
    );
  }
  const url = new URL(text);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return err(
      recipeError(RECIPE_ERROR_CODES.parseInvalid, `Map field "${field}" must be http(s).`, {
        field,
      }),
    );
  }
  if (url.username !== '' || url.password !== '' || url.port !== '') {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.parseInvalid,
        `Map field "${field}" must not carry credentials or a port.`,
        { field },
      ),
    );
  }
  if (!isDeclaredRecipeHost(domains, url.hostname)) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.domainUndeclared,
        `Map field "${field}" points at undeclared host "${url.hostname}".`,
        { field, host: url.hostname },
      ),
    );
  }
  return ok(url.toString());
}

function requiredUrl(
  mapper: ItemMapper,
  field: string,
  itemIndex: number,
  domains: readonly string[],
): AppResult<string> {
  const text = requiredText(mapper, field, itemIndex);
  if (!text.ok) return text;
  return checkUrl(text.value, field, domains);
}

function optionalUrl(
  mapper: ItemMapper,
  field: string,
  itemIndex: number,
  domains: readonly string[],
): AppResult<string | undefined> {
  const text = optionalText(mapper, field, itemIndex);
  if (!text.ok) return text;
  if (text.value === undefined) return ok(undefined);
  return checkUrl(text.value, field, domains);
}

function normalizeContentRating(value: unknown): ContentRating | undefined {
  const text = asText(value);
  if (text === undefined) return undefined;
  switch (text.trim().toLowerCase()) {
    case 'safe':
      return 'safe';
    case 'suggestive':
      return 'suggestive';
    case 'mature':
      return 'mature';
    case 'erotica':
    case 'pornographic':
    case 'explicit':
      return 'explicit';
    default:
      return 'unknown';
  }
}

function collectTagLabels(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectTagLabels(entry, out);
    return;
  }
  const text = asText(value);
  if (text === undefined) return;
  const trimmed = text.trim();
  if (trimmed.length > 0) out.push(trimmed);
}

/** The distinct labels one field lists. */
function labelsFrom(
  mapper: ItemMapper,
  field: 'tags' | 'authors' | 'artists',
): AppResult<readonly string[]> {
  const values = mapper.values(field);
  if (!values.ok) return values;
  const labels: string[] = [];
  for (const value of values.value) collectTagLabels(value, labels);
  for (const label of labels) {
    if (label.length > RECIPE_LIMITS.stringLength) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.stringLimit,
          `A label exceeds ${RECIPE_LIMITS.stringLength} characters.`,
          { field, size: label.length },
        ),
      );
    }
  }
  return ok([...new Set(labels)]);
}

/**
 * What the source says about the series. A word we do not know means "not known", so a source that
 * changes its wording loses the fact and keeps the title.
 */
function seriesFactsFrom(mapper: ItemMapper): AppResult<ProviderSeriesFacts> {
  const statusRaw = mapper.scalar('status');
  if (!statusRaw.ok) return statusRaw;
  const yearRaw = mapper.scalar('releaseYear');
  if (!yearRaw.ok) return yearRaw;
  const demographicRaw = mapper.scalar('demographic');
  if (!demographicRaw.ok) return demographicRaw;
  const tags = labelsFrom(mapper, 'tags');
  if (!tags.ok) return tags;
  const status = parseMangaStatus(asText(statusRaw.value) ?? '');
  const releaseYear = parseReleaseYear(yearRaw.value);
  const demographic = parseMangaDemographic(demographicRaw.value);
  return ok({
    ...(status !== undefined ? { status } : {}),
    ...(releaseYear !== undefined ? { releaseYear } : {}),
    ...(demographic !== undefined ? { demographic } : {}),
    ...(tags.value.length > 0
      ? { tags: tags.value.map((label) => ({ id: label.toLowerCase(), label })) }
      : {}),
  });
}

/** Stable-identity dedupe for browse pages: one row per provider manga id, first wins. */
function dedupeBrowseItems(
  items: readonly ProviderSearchResultItem[],
): readonly ProviderSearchResultItem[] {
  const seen = new Set<string>();
  const out: ProviderSearchResultItem[] = [];
  for (const item of items) {
    const key = String(item.providerMangaId);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** The top of the source's score range; a v1 document has none to state. */
function scoreScaleOf(op: object): number {
  return 'scoreScale' in op && typeof op.scoreScale === 'number' ? op.scoreScale : 10;
}

/**
 * An extra number on a title: zero, text or anything past `max` means "not known", so a source
 * that changes its markup loses the number and keeps the title.
 */
function positiveNumber(value: unknown, max: number): number | undefined {
  const text = asText(value)?.trim();
  if (text === undefined || !/^\d+(?:[.,]\d+)?$/.test(text)) return undefined;
  const number = Number(text.replace(',', '.'));
  return number > 0 && number <= max ? number : undefined;
}

function collectAltTitles(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectAltTitles(entry, out);
    return;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length > 0) out.push(trimmed);
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    out.push(String(value));
    return;
  }
  if (isRecord(value)) {
    for (const candidate of Object.values(value)) {
      collectAltTitles(candidate, out);
    }
  }
}

function altTitlesFrom(mapper: ItemMapper): AppResult<readonly string[]> {
  const values = mapper.values('altTitles');
  if (!values.ok) return values;
  const raw: string[] = [];
  for (const value of values.value) collectAltTitles(value, raw);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const title of raw) {
    if (title.length > RECIPE_LIMITS.stringLength) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.stringLimit,
          `Alternate title exceeds ${RECIPE_LIMITS.stringLength} characters.`,
          { field: 'altTitles', size: title.length },
        ),
      );
    }
    if (seen.has(title)) continue;
    seen.add(title);
    out.push(title);
    if (out.length >= RECIPE_LIMITS.catalogAltTitles) break;
  }
  return ok(out);
}

/** The number after a chapter word, or else after `#`: both beat any other number in the text. */
const NAMED_CHAPTER =
  /\b(?:ch(?:ap(?:ter|itre)?)?|cap(?:[ií]tulo)?|ep(?:isode)?)[.:#\s_-]*(\d[\d,.]*)/i;
const HASH_NUMBER = /#\s*(\d[\d,.]*)/;
/** What counts something else than chapters. */
const OTHER_NUMBER = /\b(?:vol(?:ume)?|season|temporada|tomo|part|s)[.\s_-]*\d+/gi;
const NUMBER = /\d[\d,.]*/g;
const CHAPTER_TEXT_LENGTH = 200;
/** `12`, `12.5`, `1,234`: no source counts past five digits. */
const CHAPTER_NUMBER = /^(?:\d{1,5}|\d{1,2},\d{3})(?:\.\d{1,3})?$/;

/**
 * The chapter's number in what the site writes: "#241", "Vol. 2 Ch. 12.5", "chapter-8". Nothing when
 * the text holds no number, or several and no word that says which one is the chapter.
 */
function chapterNumberIn(value: unknown): string | undefined {
  const text = templateText(value)?.trim();
  // No chapter is called by a page of text, and the patterns below get slow on one.
  if (text === undefined || text.startsWith('-') || text.length > CHAPTER_TEXT_LENGTH)
    return undefined;
  const others = text.replaceAll(OTHER_NUMBER, ' ').match(NUMBER) ?? [];
  const found =
    NAMED_CHAPTER.exec(text)?.[1] ??
    HASH_NUMBER.exec(text)?.[1] ??
    (others.length === 1 ? others[0] : undefined);
  const written = found?.replace(/[.,]+$/, '');
  if (written === undefined || !CHAPTER_NUMBER.test(written)) return undefined;
  const number = Number(written.replace(',', ''));
  return number === 0 ? undefined : String(number);
}

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/i;

/**
 * An ISO instant, the ISO day of a site that writes no time, or nothing: a date nobody can read
 * must not cost the title its place. Only ISO dates count, because the browser's own reading makes
 * a year up for "Dec 28" and turns "05/12/2026" into May. A site that writes no zone is read as UTC, a few hours off at most.
 */
function instantIn(value: unknown): string | undefined {
  const text = templateText(value)?.trim() ?? '';
  const parts = ISO_DATE.exec(text);
  if (parts === null) return undefined;
  const [, year, month, day, hour, minute = '00', second = '00', zone = 'Z'] = parts;
  const date = `${year}-${month}-${day}`;
  const midnight = new Date(`${date}T00:00:00Z`);
  // `2026-02-31` would quietly become the third of March.
  if (Number.isNaN(midnight.getTime()) || !midnight.toISOString().startsWith(date))
    return undefined;
  // A day alone is that day wherever it is read, not midnight in one zone.
  if (hour === undefined) return date;
  const offset = zone.toUpperCase().replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const at = Date.parse(`${date}T${hour}:${minute}:${second}${offset}`);
  return Number.isNaN(at) ? undefined : new Date(at).toISOString();
}

function normalizeSearchItem(
  mapper: ItemMapper,
  index: number,
  domains: readonly string[],
  scoreScale: number,
): AppResult<ProviderSearchResultItem> {
  const mangaId = requiredText(mapper, 'mangaId', index);
  if (!mangaId.ok) return mangaId;
  const title = requiredText(mapper, 'title', index);
  if (!title.ok) return title;
  const description = optionalText(mapper, 'description', index);
  if (!description.ok) return description;
  const coverUrl = optionalUrl(mapper, 'coverUrl', index, domains);
  if (!coverUrl.ok) return coverUrl;
  const score = mapper.scalar('communityScore');
  if (!score.ok) return score;
  const count = mapper.scalar('chapterCount');
  if (!count.ok) return count;
  const facts = seriesFactsFrom(mapper);
  if (!facts.ok) return facts;
  const communityScore = positiveNumber(score.value, scoreScale);
  const chapterCount = positiveNumber(count.value, Number.MAX_SAFE_INTEGER);
  const newest = mapper.scalar('latestChapter');
  if (!newest.ok) return newest;
  const newestAt = mapper.scalar('latestChapterAt');
  if (!newestAt.ok) return newestAt;
  const latestChapter = chapterNumberIn(newest.value);
  const latestChapterAt = instantIn(newestAt.value);
  return ok({
    providerMangaId: toProviderMangaId(mangaId.value),
    title: title.value,
    ...(description.value !== undefined ? { description: description.value } : {}),
    ...(coverUrl.value !== undefined ? { coverUrl: coverUrl.value } : {}),
    ...(communityScore !== undefined ? { communityScore: (communityScore / scoreScale) * 10 } : {}),
    ...(chapterCount !== undefined && Number.isInteger(chapterCount) ? { chapterCount } : {}),
    ...facts.value,
    ...(latestChapter !== undefined ? { latestChapter } : {}),
    ...(latestChapterAt !== undefined ? { latestChapterAt } : {}),
  });
}

function normalizeDetail(
  mapper: ItemMapper,
  domains: readonly string[],
): AppResult<ProviderDetails> {
  const mangaId = requiredText(mapper, 'mangaId', 0);
  if (!mangaId.ok) return mangaId;
  const title = requiredText(mapper, 'title', 0);
  if (!title.ok) return title;
  const description = optionalText(mapper, 'description', 0);
  if (!description.ok) return description;
  const coverUrl = optionalUrl(mapper, 'coverUrl', 0, domains);
  if (!coverUrl.ok) return coverUrl;
  const ratingRaw = mapper.scalar('contentRating');
  if (!ratingRaw.ok) return ratingRaw;
  const facts = seriesFactsFrom(mapper);
  if (!facts.ok) return facts;
  const authors = labelsFrom(mapper, 'authors');
  if (!authors.ok) return authors;
  const artists = labelsFrom(mapper, 'artists');
  if (!artists.ok) return artists;
  const contentRating = normalizeContentRating(ratingRaw.value);
  return ok({
    providerMangaId: toProviderMangaId(mangaId.value),
    titles: [{ value: title.value }],
    ...(description.value !== undefined ? { description: description.value } : {}),
    ...(coverUrl.value !== undefined ? { coverUrl: coverUrl.value } : {}),
    ...(contentRating !== undefined ? { contentRating } : {}),
    ...facts.value,
    ...(authors.value.length > 0 ? { authors: authors.value } : {}),
    ...(artists.value.length > 0 ? { artists: artists.value } : {}),
  });
}

function normalizeChapter(
  mapper: ItemMapper,
  index: number,
  languageAliases: Readonly<Record<string, string>> | undefined,
  defaultLanguage: string | undefined,
): AppResult<ProviderChapter> {
  const chapterId = requiredText(mapper, 'chapterId', index);
  if (!chapterId.ok) return chapterId;
  const title = requiredText(mapper, 'title', index);
  if (!title.ok) return title;
  const indexRaw = mapper.scalar('index');
  if (!indexRaw.ok) return indexRaw;
  const parsedIndex = asNumber(indexRaw.value);
  const publishedAt = optionalText(mapper, 'publishedAt', index);
  if (!publishedAt.ok) return publishedAt;
  const language = mapper.scalar('language');
  if (!language.ok) return language;
  const releaseId = mapper.scalar('releaseId');
  if (!releaseId.ok) return releaseId;
  const mappedLanguage =
    language.value === undefined
      ? undefined
      : normalizeLanguageTag(language.value, languageAliases);
  const normalizedLanguage =
    mappedLanguage === undefined || mappedLanguage === UNKNOWN_LANGUAGE_TAG
      ? (defaultLanguage ?? mappedLanguage)
      : mappedLanguage;
  const normalizedRelease =
    releaseId.value === undefined ? undefined : templateText(releaseId.value)?.trim();
  if (normalizedRelease !== undefined && normalizedRelease.length > RECIPE_LIMITS.releaseIdLength) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.stringLimit,
        `Release id exceeds ${RECIPE_LIMITS.releaseIdLength} characters.`,
        { field: 'releaseId', size: normalizedRelease.length },
      ),
    );
  }
  return ok({
    id: chapterId.value,
    title: title.value,
    index: parsedIndex !== undefined ? parsedIndex : index + 1,
    ...(normalizedRelease !== undefined && normalizedRelease.length > 0
      ? { releaseId: normalizedRelease }
      : {}),
    ...(normalizedLanguage !== undefined ? { language: normalizedLanguage } : {}),
    ...(publishedAt.value !== undefined ? { publishedAt: publishedAt.value } : {}),
  });
}

/**
 * The per-page Referer a pages operation's `imageReferer: 'origin'` derives:
 * the operation's origin, as `<origin>/`. Absent when the operation does not
 * opt in.
 */
function resolvePageReferer(
  op: JsonOperation | HtmlOperation | JsonOperationV2 | HtmlOperationV2,
  requestUrl: string,
): string | undefined {
  if (op.imageReferer !== 'origin') return undefined;
  if (!URL.canParse(requestUrl)) return undefined;
  const origin = new URL(requestUrl).origin;
  if (origin === 'null') return undefined;
  return `${origin}/`;
}

function normalizePage(
  mapper: ItemMapper,
  index: number,
  domains: readonly string[],
  referer: string | undefined,
): AppResult<ProviderPage> {
  const imageUrl = requiredUrl(mapper, 'imageUrl', index, domains);
  if (!imageUrl.ok) return imageUrl;
  return ok({
    index,
    imageUrl: imageUrl.value,
    ...(referer !== undefined ? { referer } : {}),
  });
}

/**
 * Release identity, not the array ordinal or the display number: two
 * translations/groups can share a number, and a re-ordered feed must not change
 * which rows exist. `id` is the fallback for sources with one identity.
 */
function chapterReleaseId(chapter: ProviderChapter): string {
  return chapter.releaseId ?? chapter.id;
}

function compareReleases(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * One entry per exact release. Number order is display order only; the release
 * id is the deterministic tie-breaker, so equal numbers never collapse.
 */
function sortAndDedupeChapters(chapters: readonly ProviderChapter[]): readonly ProviderChapter[] {
  const sorted = [...chapters].sort(
    (a, b) => a.index - b.index || compareReleases(chapterReleaseId(a), chapterReleaseId(b)),
  );
  const seen = new Set<string>();
  return sorted.filter((chapter) => {
    const release = chapterReleaseId(chapter);
    if (seen.has(release)) return false;
    seen.add(release);
    return true;
  });
}

function normalizeParamValues(
  specs: Readonly<Record<string, RecipeParamSpec>>,
  input: Readonly<Record<string, unknown>>,
): AppResult<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(input)) {
    if (!(name in specs)) {
      return err(
        recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Unknown param "${name}".`, { param: name }),
      );
    }
  }
  for (const [name, spec] of Object.entries(specs)) {
    let value = input[name];
    if (value === undefined || value === null) {
      if (spec.default !== undefined) value = spec.default;
      else if (spec.required === false) continue;
      else {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsMissing, `Param "${name}" is required.`, {
            param: name,
          }),
        );
      }
    }
    if (spec.type === 'string') {
      if (typeof value !== 'string') {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" must be a string.`, {
            param: name,
          }),
        );
      }
      if (spec.minLength !== undefined && value.length < spec.minLength) {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" is too short.`, {
            param: name,
            minLength: spec.minLength,
          }),
        );
      }
      if (spec.maxLength !== undefined && value.length > spec.maxLength) {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" is too long.`, {
            param: name,
            maxLength: spec.maxLength,
          }),
        );
      }
      if (spec.enum !== undefined && !spec.enum.includes(value)) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.paramsInvalid,
            `Param "${name}" is not an allowed value.`,
            {
              param: name,
            },
          ),
        );
      }
    } else if (spec.type === 'integer') {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" must be an integer.`, {
            param: name,
          }),
        );
      }
      if (spec.min !== undefined && value < spec.min) {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" is below its minimum.`, {
            param: name,
            min: spec.min,
          }),
        );
      }
      if (spec.max !== undefined && value > spec.max) {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" is above its maximum.`, {
            param: name,
            max: spec.max,
          }),
        );
      }
      if (spec.enum !== undefined && !spec.enum.includes(value)) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.paramsInvalid,
            `Param "${name}" is not an allowed value.`,
            {
              param: name,
            },
          ),
        );
      }
    } else {
      if (typeof value !== 'boolean') {
        return err(
          recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" must be a boolean.`, {
            param: name,
          }),
        );
      }
      if (spec.enum !== undefined && !spec.enum.includes(value)) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.paramsInvalid,
            `Param "${name}" is not an allowed value.`,
            {
              param: name,
            },
          ),
        );
      }
    }
    out[name] = value;
  }
  return ok(out);
}

/** A param's effective integer value: what the caller sent, else its schema default. */
function effectiveInteger(
  params: Readonly<Record<string, RecipeParamSpec>>,
  input: Readonly<Record<string, unknown>>,
  name: string,
): number | undefined {
  return readInteger(input[name]) ?? readInteger(params[name]?.default);
}

function prepareParams(
  op: RecipeOperation | RecipeOperationV2,
  input: Readonly<Record<string, unknown>>,
): AppResult<Record<string, unknown>> {
  const specs = op.request?.params;
  if (specs === undefined) {
    return err(
      recipeError(RECIPE_ERROR_CODES.requestInvalid, 'The operation declares no request step.'),
    );
  }
  const candidates: Record<string, unknown> = { ...input };
  const pagination = op.pagination;
  if (pagination?.mode === 'offset') {
    const hasExplicitPage = readInteger(input[pagination.pageParam]) !== undefined;
    const explicitOffset = readInteger(input[pagination.offsetParam]);
    if (!hasExplicitPage && explicitOffset !== undefined) {
      candidates[pagination.offsetParam] = explicitOffset;
    } else {
      // The offset is derived from the values the request will actually send, so a
      // defaulted `limit`/`page` counts: deriving from a literal 20 while the request
      // sends the schema's default (e.g. 100) overlaps page N with N-1. The offset is
      // seeded before the one validation pass, so a recipe need not default it.
      const page = effectiveInteger(specs, input, pagination.pageParam) ?? 1;
      const limit = effectiveInteger(specs, input, pagination.limitParam) ?? 20;
      candidates[pagination.offsetParam] = Math.max(0, (page - 1) * limit);
    }
  }
  return normalizeParamValues(specs, candidates);
}

function checkPaginationBounds(
  op: RecipeOperation | RecipeOperationV2,
  params: Readonly<Record<string, unknown>>,
): AppResult<void> {
  const pagination = op.pagination;
  const checkPage = (name: string): AppResult<void> => {
    const value = params[name];
    if (typeof value !== 'number') return ok(undefined);
    if (value < 1 || value > RECIPE_LIMITS.page) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsInvalid,
          `Param "${name}" must be between 1 and ${RECIPE_LIMITS.page}.`,
          { param: name, min: 1, max: RECIPE_LIMITS.page },
        ),
      );
    }
    return ok(undefined);
  };
  const checkLimit = (name: string): AppResult<void> => {
    const value = params[name];
    if (typeof value !== 'number') return ok(undefined);
    if (value < 1 || value > RECIPE_LIMITS.pageLimit) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsInvalid,
          `Param "${name}" must be between 1 and ${RECIPE_LIMITS.pageLimit}.`,
          { param: name, min: 1, max: RECIPE_LIMITS.pageLimit },
        ),
      );
    }
    return ok(undefined);
  };
  const checks: (() => AppResult<void>)[] = [];
  if (pagination?.mode === 'page') {
    const pageParam = pagination.pageParam;
    checks.push(() => checkPage(pageParam));
    if (pagination.limitParam !== undefined) {
      const limitParam = pagination.limitParam;
      checks.push(() => checkLimit(limitParam));
    }
  } else if (pagination?.mode === 'offset') {
    const pageParam = pagination.pageParam;
    const limitParam = pagination.limitParam;
    checks.push(() => checkPage(pageParam));
    checks.push(() => checkLimit(limitParam));
  }
  if ('page' in params) checks.push(() => checkPage('page'));
  if ('limit' in params) checks.push(() => checkLimit('limit'));
  for (const check of checks) {
    const result = check();
    if (!result.ok) return result;
  }
  return ok(undefined);
}

function buildRequestUrl(
  request: RecipeRequest | RecipeRequestV2,
  params: Readonly<Record<string, unknown>>,
  domains: readonly string[],
): AppResult<string> {
  const values: Record<string, string> = {};
  for (const name of Object.keys(request.params)) {
    const value = params[name];
    const text = templateText(value);
    if (text !== undefined) values[name] = text;
  }
  const substituted = substituteTemplate(request.url, values);
  if (!substituted.ok) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.paramsMissing,
        `Param "${substituted.missing}" is required by the request URL.`,
        { param: substituted.missing },
      ),
    );
  }
  if (substituted.value.length > RECIPE_LIMITS.urlLength) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.requestInvalid,
        `Built request URL exceeds ${RECIPE_LIMITS.urlLength} characters.`,
        { limit: RECIPE_LIMITS.urlLength },
      ),
    );
  }
  if (!URL.canParse(substituted.value)) {
    return err(recipeError(RECIPE_ERROR_CODES.requestInvalid, 'Built request URL is not valid.'));
  }
  const url = new URL(substituted.value);
  if (url.protocol !== 'https:') {
    return err(recipeError(RECIPE_ERROR_CODES.requestInvalid, 'Request URL must use https.'));
  }
  if (url.username !== '' || url.password !== '' || url.port !== '') {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.requestInvalid,
        'Request URL must not carry credentials or a port.',
      ),
    );
  }
  if (!isDeclaredRecipeHost(domains, url.hostname)) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.domainUndeclared,
        `Request host "${url.hostname}" is not declared in domains.`,
        { host: url.hostname },
      ),
    );
  }
  return ok(url.toString());
}

function resolvedBodyValue(
  field: unknown,
  params: Readonly<Record<string, unknown>>,
): AppResult<string | number | boolean> {
  if (typeof field === 'object' && field !== null && 'param' in field) {
    const param = (field as { readonly param?: unknown }).param;
    if (typeof param !== 'string') {
      return err(
        recipeError(RECIPE_ERROR_CODES.requestInvalid, 'A body param reference is invalid.'),
      );
    }
    const value = params[param];
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsMissing,
          `Param "${param}" is required by the request body.`,
          { param },
        ),
      );
    }
    return ok(value);
  }
  if (typeof field === 'string' || typeof field === 'number' || typeof field === 'boolean') {
    return ok(field);
  }
  return err(
    recipeError(RECIPE_ERROR_CODES.requestInvalid, 'A body field declaration is invalid.'),
  );
}

/**
 * Serializes a declared v2 POST body from validated params. The host re-checks
 * and canonicalizes the result against the reviewed plan before any I/O; the
 * worker never picks the content type.
 */
function buildV2RequestBody(
  request: RecipeRequestV2,
  params: Readonly<Record<string, unknown>>,
): AppResult<string | undefined> {
  if (request.method !== 'POST') return ok(undefined);
  const declaration = request.body;
  if (declaration === undefined) {
    return err(
      recipeError(RECIPE_ERROR_CODES.requestInvalid, 'A POST request requires a declared body.'),
    );
  }
  let body: string;
  if (declaration.kind === 'form') {
    const fields = new URLSearchParams();
    for (const [name, field] of Object.entries(declaration.fields)) {
      const value = resolvedBodyValue(field, params);
      if (!value.ok) return value;
      fields.append(name, String(value.value));
    }
    body = fields.toString();
  } else if (declaration.kind === 'json') {
    const fields: Record<string, string | number | boolean> = {};
    for (const [name, field] of Object.entries(declaration.fields)) {
      const value = resolvedBodyValue(field, params);
      if (!value.ok) return value;
      fields[name] = value.value;
    }
    body = JSON.stringify(fields);
  } else {
    let variables: Record<string, string | number | boolean> | undefined;
    if (declaration.variables !== undefined) {
      variables = {};
      for (const [name, field] of Object.entries(declaration.variables)) {
        const value = resolvedBodyValue(field, params);
        if (!value.ok) return value;
        variables[name] = value.value;
      }
    }
    body = JSON.stringify({
      operationName: declaration.operationName,
      query: declaration.document,
      ...(variables !== undefined ? { variables } : {}),
    });
  }
  if (utf8ByteLength(body) > RECIPE_LIMITS.requestBodyBytes) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.requestInvalid,
        `Request body exceeds ${RECIPE_LIMITS.requestBodyBytes} bytes.`,
        { limit: RECIPE_LIMITS.requestBodyBytes },
      ),
    );
  }
  return ok(body);
}

function emptyHeadResult(
  operation: RecipeOperationName,
  params: Readonly<Record<string, unknown>>,
): AppResult<RecipeOperationResult> {
  switch (operation) {
    case 'search':
    case 'browseLatest':
    case 'browsePopular':
    case 'browseTrending':
    case 'browseRecent':
    case 'browseTopRated':
    case 'browseFinished':
    case 'browseGenre':
      return ok({ items: [] });
    case 'detail':
      return ok({
        providerMangaId: toProviderMangaId(String(params['mangaId'] ?? '')),
        titles: [],
      });
    case 'chapters':
      return ok([]);
    case 'pages':
      return ok([]);
  }
}

/** Appends a declared v2 language grant structurally, never as a query fragment. */
function applyLanguagePlan(url: string, plan: ResolvedRecipeLanguagePlan): AppResult<string> {
  if (plan.queryParam === undefined || plan.values === undefined) return ok(url);
  if (!URL.canParse(url)) {
    return err(recipeError(RECIPE_ERROR_CODES.requestInvalid, 'Request URL is not valid.'));
  }
  const parsed = new URL(url);
  if (parsed.searchParams.has(plan.queryParam)) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.requestInvalid,
        `The language parameter "${plan.queryParam}" is already present.`,
        { param: plan.queryParam },
      ),
    );
  }
  for (const value of plan.values) parsed.searchParams.append(plan.queryParam, value);
  const text = parsed.toString();
  if (text.length > RECIPE_LIMITS.urlLength) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.requestInvalid,
        `Built request URL exceeds ${RECIPE_LIMITS.urlLength} characters.`,
        { limit: RECIPE_LIMITS.urlLength },
      ),
    );
  }
  return ok(text);
}

function resolveContextValues(
  op: JsonOperation | JsonOperationV2,
  root: unknown,
): AppResult<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if (op.context === undefined) return ok(out);
  for (const [name, expression] of Object.entries(op.context)) {
    const parsed = parseJsonPath(expression, true);
    if (!parsed.ok) {
      return err(
        recipeError(RECIPE_ERROR_CODES.invalid, `Context path "${expression}" is invalid.`, {
          path: expression,
        }),
      );
    }
    const evaluation = evaluateJsonPath(root, parsed.steps);
    if (evaluation.overflow) {
      return err(
        recipeError(RECIPE_ERROR_CODES.itemLimit, `Context path "${expression}" overflowed.`, {
          path: expression,
        }),
      );
    }
    const first = evaluation.values[0];
    if (first !== undefined) out[name] = first;
  }
  return ok(out);
}

function itemLimitForOperation(operation: RecipeOperationName): number {
  if (operation === 'chapters') return RECIPE_LIMITS.chaptersItems;
  if (operation === 'pages') return RECIPE_LIMITS.pagesItems;
  return RECIPE_LIMITS.items;
}

function selectJsonPath(
  path: string,
  root: unknown,
  maxItems: number,
): AppResult<readonly unknown[]> {
  const parsed = parseJsonPath(path, true);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Items path "${path}" is invalid.`, {
        path,
      }),
    );
  }
  const evaluation = evaluateJsonPath(root, parsed.steps, maxItems * 4);
  if (evaluation.overflow) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Items path "${path}" selected more than ${maxItems * 4} values.`,
        { limit: maxItems * 4 },
      ),
    );
  }
  let values = evaluation.values;
  if (values.length === 1) {
    const only = values[0];
    if (Array.isArray(only)) values = only;
  }
  if (values.length > maxItems) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Operation selected ${values.length} items (limit ${maxItems}).`,
        { count: values.length, limit: maxItems },
      ),
    );
  }
  return ok(values);
}

function extractJsonPayload(
  op: JsonOperation | JsonOperationV2,
  bodyText: string,
  now: () => number,
  deadline: number,
): AppResult<string> {
  if (!('jsonScript' in op) || op.jsonScript === undefined) return ok(bodyText);
  const parsedHtml = parseHtml(bodyText);
  if (!parsedHtml.ok) {
    return err(recipeError(RECIPE_ERROR_CODES.parseInvalid, 'Response is not parseable HTML.'));
  }
  if (now() > deadline) return timeLimited();
  const parsedSelector = parseSelector(op.jsonScript, { extended: true });
  if (!parsedSelector.ok) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.invalid,
        `jsonScript selector is invalid: ${parsedSelector.reason}`,
        {
          selector: op.jsonScript,
        },
      ),
    );
  }
  const selected = selectElements(parsedHtml.value, parsedSelector.groups, false, 1, {
    extended: true,
  });
  if (selected.budgetExceeded) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.selectorLimit,
        `Selector walk exceeded ${RECIPE_LIMITS.selectorNodes} elements.`,
        { limit: RECIPE_LIMITS.selectorNodes },
      ),
    );
  }
  const element = selected.elements[0];
  if (element === undefined) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.parseMissing,
        `jsonScript selector "${op.jsonScript}" matched no element.`,
        { selector: op.jsonScript },
      ),
    );
  }
  return ok(element.rawText ?? element.text);
}

function selectJsonItems(
  op: JsonOperation | JsonOperationV2,
  root: unknown,
  maxItems: number = RECIPE_LIMITS.items,
  now?: () => number,
  deadline?: number,
): AppResult<readonly unknown[]> {
  const filter = 'itemFilter' in op ? op.itemFilter : undefined;
  const rawLimit =
    filter !== undefined
      ? Math.min(Math.max(maxItems * 4, RECIPE_LIMITS.items * 4), RECIPE_LIMITS.catalogItems)
      : maxItems;
  let selected: AppResult<readonly unknown[]> = ok([]);
  for (const path of typeof op.items === 'string' ? [op.items] : op.items) {
    selected = selectJsonPath(path, root, rawLimit);
    if (!selected.ok || selected.value.length > 0) break;
  }
  if (!selected.ok || filter === undefined) return selected;
  const filtered: unknown[] = [];
  for (const item of selected.value) {
    if (now !== undefined && deadline !== undefined && now() > deadline) return timeLimited();
    const candidate = evaluateItemPath(item, filter.field, RECIPE_LIMITS.items * 4);
    if (!candidate.ok) return candidate;
    const matched =
      'equals' in filter
        ? candidate.value.some((value) => value === filter.equals)
        : filter.exists
          ? candidate.value.some((value) => value !== undefined && value !== null)
          : candidate.value.every((value) => value === undefined || value === null);
    if (matched) {
      filtered.push(item);
      if (filtered.length > maxItems) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.itemLimit,
            `Operation selected more than ${maxItems} items after itemFilter.`,
            { count: filtered.length, limit: maxItems },
          ),
        );
      }
    }
  }
  return ok(filtered);
}

function selectHtmlItems(
  op: HtmlOperation | HtmlOperationV2,
  root: HTMLElement,
  extended: boolean,
  maxItems: number = RECIPE_LIMITS.items,
): AppResult<readonly HTMLElement[]> {
  const parsed = parseSelector(op.items, { extended });
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Items selector is invalid: ${parsed.reason}`, {
        selector: op.items,
      }),
    );
  }
  const selected = selectElements(root, parsed.groups, false, maxItems, { extended });
  if (selected.elements.length > maxItems) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Operation selected ${selected.elements.length} items (limit ${maxItems}).`,
        { count: selected.elements.length, limit: maxItems },
      ),
    );
  }
  if (selected.truncated) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.selectorLimit,
        `Selector walk exceeded ${RECIPE_LIMITS.selectorNodes} elements.`,
        { limit: RECIPE_LIMITS.selectorNodes },
      ),
    );
  }
  return ok(selected.elements);
}

function firstRootValue(root: unknown, expression: string): AppResult<unknown> {
  const parsed = parseJsonPath(expression, true);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Path "${expression}" is invalid.`, {
        path: expression,
      }),
    );
  }
  const evaluation = evaluateJsonPath(root, parsed.steps);
  if (evaluation.overflow) {
    return err(
      recipeError(RECIPE_ERROR_CODES.itemLimit, `Path "${expression}" overflowed.`, {
        path: expression,
      }),
    );
  }
  if (evaluation.values.length > 1) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.parseAmbiguous,
        `Path "${expression}" selected more than one value.`,
        { path: expression },
      ),
    );
  }
  return ok(evaluation.values[0]);
}

function computeHasMore(
  op: RecipeOperation | RecipeOperationV2,
  params: Readonly<Record<string, unknown>>,
  root: unknown,
  itemCount: number,
): AppResult<boolean | undefined> {
  const pagination = op.pagination;
  if (pagination === undefined) return ok(undefined);
  if (pagination.mode === 'cursor') {
    const next = firstRootValue(root, pagination.nextPagePath);
    if (!next.ok) return next;
    const text = templateText(next.value);
    return ok(text !== undefined && text.length > 0);
  }
  const page = readInteger(params[pagination.pageParam]) ?? 1;
  const limit =
    pagination.limitParam !== undefined ? readInteger(params[pagination.limitParam]) : undefined;
  const total =
    pagination.totalPath !== undefined
      ? (() => {
          const value = firstRootValue(root, pagination.totalPath);
          if (!value.ok) return value;
          return ok(readFiniteNumber(value.value));
        })()
      : ok(undefined);
  if (!total.ok) return total;
  if (pagination.mode === 'offset') {
    const offset = readInteger(params[pagination.offsetParam]) ?? 0;
    if (total.value !== undefined && limit !== undefined) {
      return ok(offset + limit < total.value);
    }
    return ok(limit !== undefined ? itemCount >= limit : itemCount > 0);
  }
  if (total.value !== undefined && limit !== undefined) {
    return ok(page * limit < total.value);
  }
  return ok(limit !== undefined ? itemCount >= limit : itemCount > 0);
}

interface CpuBudget {
  readonly now: () => number;
  deadline: number;
}

function createCpuBudget(now: () => number): CpuBudget {
  return { now, deadline: now() + RECIPE_LIMITS.timeBudgetMs };
}

/**
 * Network wait is bounded by `request.timeoutMs`, not the synchronous CPU
 * `timeBudgetMs` budget, so pause the cooperative deadline across `deps.request`.
 */
async function requestExcludingBudget(
  deps: RecipeEngineDeps,
  request: ProviderRequest,
  budget: CpuBudget,
): Promise<Awaited<ReturnType<RecipeEngineDeps['request']>>> {
  const waitStartedAt = budget.now();
  try {
    return await deps.request(request);
  } finally {
    const waitedMs = budget.now() - waitStartedAt;
    if (waitedMs > 0) budget.deadline += waitedMs;
  }
}

function timeLimited(): AppResult<never> {
  return err(
    recipeError(
      RECIPE_ERROR_CODES.timeLimit,
      `Operation exceeded its ${RECIPE_LIMITS.timeBudgetMs} ms budget.`,
      { limitMs: RECIPE_LIMITS.timeBudgetMs },
    ),
  );
}

const FORWARDED_TRANSPORT_DETAIL_KEYS = [
  'gatewayError',
  'source',
  'scope',
  'host',
  'endpoint',
  'retryAfterSeconds',
  'aborted',
] as const;

function transportFailure(error: AppErrorLike): AppResult<never> {
  const status = error.details?.status;
  const retryAfterMs = error.details?.retryAfterMs;
  const details: Record<string, string | number | boolean | null> = {
    transport: error.code,
    ...(typeof status === 'number' ? { status } : {}),
    ...(typeof retryAfterMs === 'number' ? { retryAfterMs } : {}),
  };
  if (error.details !== undefined) {
    for (const key of FORWARDED_TRANSPORT_DETAIL_KEYS) {
      const value = error.details[key];
      if (value !== undefined) details[key] = value;
    }
  }
  return err(
    createAppError({
      code: RECIPE_ERROR_CODES.transportFailed,
      message: `Recipe request failed: ${error.code}${
        typeof status === 'number' ? ` (HTTP ${status})` : ''
      }.`,
      retryable: error.retryable === true,
      details,
    }),
  );
}

interface AppErrorLike {
  readonly code: string;
  readonly message: string;
  readonly retryable?: boolean;
  readonly details?: Readonly<Record<string, string | number | boolean | null>>;
}

async function runJsonOperation(
  recipe: Recipe,
  op: JsonOperation | JsonOperationV2,
  operation: RecipeOperationName,
  params: Readonly<Record<string, unknown>>,
  requestUrl: string,
  bodyText: string,
  now: () => number,
  deadline: number,
): Promise<AppResult<RecipeOperationResult>> {
  const payload = extractJsonPayload(op, bodyText, now, deadline);
  if (!payload.ok) return payload;
  const parsed = parseBoundedJson(payload.value, RECIPE_LIMITS.responseBytes);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.parseInvalid, 'Response is not valid JSON.', {
        offset: parsed.offset,
      }),
    );
  }
  if (now() > deadline) return timeLimited();
  const root = parsed.value;
  const contextValues = resolveContextValues(op, root);
  if (!contextValues.ok) return contextValues;
  const selection = selectJsonItems(op, root, itemLimitForOperation(operation), now, deadline);
  if (!selection.ok) return selection;
  const items = selection.value;
  const context: JsonMapperContext = {
    domains: recipe.domains,
    baseUrl: op.baseUrl ?? requestUrl,
    contextValues: contextValues.value,
  };

  if (operation === 'detail') {
    if (items.length === 0) {
      return err(
        recipeError(RECIPE_ERROR_CODES.parseMissing, 'Detail selection matched no item.', {
          field: 'items',
        }),
      );
    }
    if (items.length > 1) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.parseAmbiguous,
          `Detail selection matched ${items.length} items (expected one).`,
          { count: items.length },
        ),
      );
    }
    const item = items[0];
    return normalizeDetail(createJsonMapper(op, item, context), recipe.domains);
  }

  if (isRecipeSearchShapedOperation(operation)) {
    const mapped: ProviderSearchResultItem[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const result = normalizeSearchItem(
        createJsonMapper(op, items[index], context),
        index,
        recipe.domains,
        scoreScaleOf(op),
      );
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    const hasMore = computeHasMore(op, params, root, items.length);
    if (!hasMore.ok) return hasMore;
    return ok({
      items: operation === 'search' ? mapped : dedupeBrowseItems(mapped),
      ...(hasMore.value !== undefined ? { hasMore: hasMore.value } : {}),
    });
  }

  if (operation === 'chapters') {
    const defaultLanguage = singleDeclaredLanguage(recipe.languages);
    const mapped: ProviderChapter[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const result = normalizeChapter(
        createJsonMapper(op, items[index], context),
        index,
        recipe.languageAliases,
        defaultLanguage,
      );
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    return ok(sortAndDedupeChapters(mapped));
  }

  const mapped: ProviderPage[] = [];
  const pageReferer = resolvePageReferer(op, requestUrl);
  for (let index = 0; index < items.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const result = normalizePage(
      createJsonMapper(op, items[index], context),
      index,
      recipe.domains,
      pageReferer,
    );
    if (!result.ok) return result;
    mapped.push(result.value);
  }
  return ok(mapped);
}

function runHtmlOperation(
  recipe: Recipe,
  op: HtmlOperation,
  operation: RecipeOperationName,
  params: Readonly<Record<string, unknown>>,
  requestUrl: string,
  bodyText: string,
  now: () => number,
  deadline: number,
): AppResult<RecipeOperationResult> {
  const parsed = parseHtml(bodyText);
  if (!parsed.ok) {
    return err(recipeError(RECIPE_ERROR_CODES.parseInvalid, 'Response is not parseable HTML.'));
  }
  if (now() > deadline) return timeLimited();
  const extended = recipe.schemaVersion === 2;
  const selection = selectHtmlItems(op, parsed.value, extended, itemLimitForOperation(operation));
  if (!selection.ok) return selection;
  const items = selection.value;
  const baseUrl = op.baseUrl ?? requestUrl;
  const mapperFor = (element: HTMLElement): ItemMapper =>
    createHtmlMapper(op, element, baseUrl, extended);

  if (operation === 'detail') {
    if (items.length === 0) {
      return err(
        recipeError(RECIPE_ERROR_CODES.parseMissing, 'Detail selection matched no element.', {
          field: 'items',
        }),
      );
    }
    if (items.length > 1) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.parseAmbiguous,
          `Detail selection matched ${items.length} elements (expected one).`,
          { count: items.length },
        ),
      );
    }
    const first = items[0];
    if (first === undefined) {
      return err(
        recipeError(RECIPE_ERROR_CODES.parseMissing, 'Detail selection matched no element.', {
          field: 'items',
        }),
      );
    }
    return normalizeDetail(mapperFor(first), recipe.domains);
  }

  if (isRecipeSearchShapedOperation(operation)) {
    const mapped: ProviderSearchResultItem[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const element = items[index];
      if (element === undefined) continue;
      const result = normalizeSearchItem(
        mapperFor(element),
        index,
        recipe.domains,
        scoreScaleOf(op),
      );
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    const hasMore = computeHasMore(op, params, undefined, items.length);
    if (!hasMore.ok) return hasMore;
    return ok({
      items: operation === 'search' ? mapped : dedupeBrowseItems(mapped),
      ...(hasMore.value !== undefined ? { hasMore: hasMore.value } : {}),
    });
  }

  if (operation === 'chapters') {
    const defaultLanguage = singleDeclaredLanguage(recipe.languages);
    const mapped: ProviderChapter[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const element = items[index];
      if (element === undefined) continue;
      const result = normalizeChapter(
        mapperFor(element),
        index,
        recipe.languageAliases,
        defaultLanguage,
      );
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    return ok(sortAndDedupeChapters(mapped));
  }

  const mapped: ProviderPage[] = [];
  const pageReferer = resolvePageReferer(op, requestUrl);
  for (let index = 0; index < items.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const element = items[index];
    if (element === undefined) continue;
    const result = normalizePage(mapperFor(element), index, recipe.domains, pageReferer);
    if (!result.ok) return result;
    mapped.push(result.value);
  }
  return ok(mapped);
}

async function runOperation(
  recipe: RecipeV1,
  operation: RecipeOperationName,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<RecipeOperationResult>> {
  const operations: Readonly<Record<string, RecipeOperation | undefined>> = recipe.operations;
  const op = operations[operation];
  if (op === undefined) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.operationUnsupported,
        `Recipe does not declare the ${operation} operation.`,
        { operation },
      ),
    );
  }
  const now = deps.now ?? Date.now;
  const budget = createCpuBudget(now);
  const prepared = prepareParams(op, params);
  if (!prepared.ok) return prepared;
  if (operation === 'browseGenre') {
    const genre = prepared.value['genre'];
    if (typeof genre !== 'string' || !isSafeRecipeGenreValue(genre)) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsInvalid,
          'Param "genre" must be a safe genre identifier without path traversal or URL delimiters.',
          { param: 'genre' },
        ),
      );
    }
  }
  const bounds = checkPaginationBounds(op, prepared.value);
  if (!bounds.ok) return bounds;
  const built = buildRequestUrl(op.request, prepared.value, recipe.domains);
  if (!built.ok) return built;
  if (now() > budget.deadline) return timeLimited();

  const request: ProviderRequest = {
    url: built.value,
    method: 'GET',
    operation,
    timeoutMs: op.request.timeoutMs ?? RECIPE_DEFAULT_TIMEOUT_MS,
    ...(op.request.headers !== undefined ? { headers: op.request.headers } : {}),
  };
  const response = await requestExcludingBudget(deps, request, budget);
  if (!response.ok) return transportFailure(response.error);
  if (now() > budget.deadline) return timeLimited();
  if (utf8ByteLength(response.value.bodyText) > RECIPE_LIMITS.responseBytes) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.responseLimit,
        `Response body exceeds ${RECIPE_LIMITS.responseBytes} bytes.`,
        { limit: RECIPE_LIMITS.responseBytes },
      ),
    );
  }

  if (op.response === 'json') {
    return runJsonOperation(
      recipe,
      op,
      operation,
      prepared.value,
      built.value,
      response.value.bodyText,
      now,
      budget.deadline,
    );
  }
  return runHtmlOperation(
    recipe,
    op,
    operation,
    prepared.value,
    built.value,
    response.value.bodyText,
    now,
    budget.deadline,
  );
}

interface PreparedClientFilterParams {
  readonly query: string;
  readonly offset: number;
  readonly limit: number;
  readonly upstream: Readonly<Record<string, unknown>>;
}

const CLIENT_FILTER_MAX_OFFSET = RECIPE_LIMITS.page * RECIPE_LIMITS.pageLimit;

function prepareClientFilterParams(
  requestPlan: RecipeRequestV2,
  input: Readonly<Record<string, unknown>>,
): AppResult<PreparedClientFilterParams> {
  const upstreamInput: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(input)) {
    if (name === 'query' || name === 'page' || name === 'limit' || name === 'offset') continue;
    upstreamInput[name] = value;
  }
  const upstream = normalizeParamValues(requestPlan.params, upstreamInput);
  if (!upstream.ok) return upstream;

  const rawQuery = input['query'];
  let query = '';
  if (rawQuery !== undefined && rawQuery !== null) {
    if (typeof rawQuery !== 'string') {
      return err(
        recipeError(RECIPE_ERROR_CODES.paramsInvalid, 'Param "query" must be a string.', {
          param: 'query',
        }),
      );
    }
    if (rawQuery.length > RECIPE_LIMITS.clientFilterQueryLength) {
      return err(
        recipeError(RECIPE_ERROR_CODES.paramsInvalid, 'Param "query" is too long.', {
          param: 'query',
          maxLength: RECIPE_LIMITS.clientFilterQueryLength,
        }),
      );
    }
    query = rawQuery;
  }

  let limit = RECIPE_CLIENT_FILTER_DEFAULT_LIMIT;
  if (input['limit'] !== undefined && input['limit'] !== null) {
    const parsedLimit = readInteger(input['limit']);
    if (parsedLimit === undefined || parsedLimit < 1 || parsedLimit > RECIPE_LIMITS.pageLimit) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsInvalid,
          `Param "limit" must be an integer between 1 and ${RECIPE_LIMITS.pageLimit}.`,
          { param: 'limit', min: 1, max: RECIPE_LIMITS.pageLimit },
        ),
      );
    }
    limit = parsedLimit;
  }

  let page: number | undefined;
  if (input['page'] !== undefined && input['page'] !== null) {
    const parsedPage = readInteger(input['page']);
    if (parsedPage === undefined || parsedPage < 1 || parsedPage > RECIPE_LIMITS.page) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsInvalid,
          `Param "page" must be an integer between 1 and ${RECIPE_LIMITS.page}.`,
          { param: 'page', min: 1, max: RECIPE_LIMITS.page },
        ),
      );
    }
    page = parsedPage;
  }

  let explicitOffset: number | undefined;
  if (input['offset'] !== undefined && input['offset'] !== null) {
    const parsedOffset = readInteger(input['offset']);
    if (parsedOffset === undefined || parsedOffset < 0 || parsedOffset > CLIENT_FILTER_MAX_OFFSET) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsInvalid,
          `Param "offset" must be an integer between 0 and ${CLIENT_FILTER_MAX_OFFSET}.`,
          { param: 'offset', min: 0, max: CLIENT_FILTER_MAX_OFFSET },
        ),
      );
    }
    explicitOffset = parsedOffset;
  }

  const offset =
    page === undefined && explicitOffset !== undefined
      ? explicitOffset
      : Math.max(0, ((page ?? 1) - 1) * limit);

  return ok({ query, offset, limit, upstream: upstream.value });
}

function parseJsonCatalogEntries(
  recipe: RecipeV2,
  op: JsonOperationV2,
  requestUrl: string,
  bodyText: string,
  now: () => number,
  deadline: number,
): AppResult<readonly IndexedCatalogEntry[]> {
  const payload = extractJsonPayload(op, bodyText, now, deadline);
  if (!payload.ok) return payload;
  const parsed = parseBoundedJson(payload.value, RECIPE_LIMITS.responseBytes);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.parseInvalid, 'Response is not valid JSON.', {
        offset: parsed.offset,
      }),
    );
  }
  if (now() > deadline) return timeLimited();
  const root = parsed.value;
  const contextValues = resolveContextValues(op, root);
  if (!contextValues.ok) return contextValues;
  const selection = selectJsonItems(op, root, RECIPE_LIMITS.catalogItems, now, deadline);
  if (!selection.ok) return selection;
  const items = selection.value;
  const context: JsonMapperContext = {
    domains: recipe.domains,
    baseUrl: op.baseUrl ?? requestUrl,
    contextValues: contextValues.value,
  };
  const scale = scoreScaleOf(op);
  const indexed: IndexedCatalogEntry[] = [];
  for (let index = 0; index < items.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const mapper = createJsonMapper(op, items[index], context);
    const normalized = normalizeSearchItem(mapper, index, recipe.domains, scale);
    if (!normalized.ok) return normalized;
    const alts = altTitlesFrom(mapper);
    if (!alts.ok) return alts;
    indexed.push(indexCatalogEntry(normalized.value, index, alts.value));
  }
  return ok(indexed);
}

function parseHtmlCatalogEntries(
  recipe: RecipeV2,
  op: HtmlOperationV2,
  requestUrl: string,
  bodyText: string,
  now: () => number,
  deadline: number,
): AppResult<readonly IndexedCatalogEntry[]> {
  const parsed = parseHtml(bodyText);
  if (!parsed.ok) {
    return err(recipeError(RECIPE_ERROR_CODES.parseInvalid, 'Response is not parseable HTML.'));
  }
  if (now() > deadline) return timeLimited();
  const selection = selectHtmlItems(op, parsed.value, true, RECIPE_LIMITS.catalogItems);
  if (!selection.ok) return selection;
  const items = selection.value;
  const baseUrl = op.baseUrl ?? requestUrl;
  const scale = scoreScaleOf(op);
  const indexed: IndexedCatalogEntry[] = [];
  for (let index = 0; index < items.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const element = items[index];
    if (element === undefined) continue;
    const mapper = createHtmlMapper(op, element, baseUrl, true);
    const normalized = normalizeSearchItem(mapper, index, recipe.domains, scale);
    if (!normalized.ok) return normalized;
    const alts = altTitlesFrom(mapper);
    if (!alts.ok) return alts;
    indexed.push(indexCatalogEntry(normalized.value, index, alts.value));
  }
  return ok(indexed);
}

/**
 * Runs a v2 `search` operation declaring `clientFilter`: fetches the static
 * catalog index once (cached in-memory per `(providerId, operation, url)` for
 * the declared bounded TTL), then filters, ranks and paginates locally.
 */
async function runV2ClientFilteredSearch(
  recipe: RecipeV2,
  op: RecipeOperationV2,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<ProviderSearchResult>> {
  const filter = op.clientFilter;
  const requestPlan = op.request;
  if (filter === undefined || requestPlan === undefined) {
    return err(
      recipeError(RECIPE_ERROR_CODES.requestInvalid, 'The operation declares no request step.'),
    );
  }
  const now = deps.now ?? Date.now;
  const budget = createCpuBudget(now);
  const prepared = prepareClientFilterParams(requestPlan, params);
  if (!prepared.ok) return prepared;

  const language = resolveRecipeLanguagePlan(recipe, op, deps.contentSelection);
  if (!language.ok) return language;
  const built = buildRequestUrl(requestPlan, prepared.value.upstream, recipe.domains);
  if (!built.ok) return built;
  const requestUrl = applyLanguagePlan(built.value, language.value);
  if (!requestUrl.ok) return requestUrl;
  if (now() > budget.deadline) return timeLimited();

  const ttlMs = filter.cacheTtlMs ?? RECIPE_CLIENT_FILTER_DEFAULT_CACHE_TTL_MS;
  const cache = deps.catalogCache ?? defaultRecipeCatalogCache;
  const fingerprint = deps.continuationBinding?.recipeDigest ?? canonicalDocumentText(op);
  const cacheKey = buildCatalogCacheKey(recipe.id, 'search', requestUrl.value, fingerprint);

  let entries = ttlMs > 0 ? cache.get(cacheKey, now()) : undefined;
  if (entries === undefined) {
    const request: ProviderRequest = {
      url: requestUrl.value,
      method: requestPlan.method,
      operation: 'search',
      timeoutMs: requestPlan.timeoutMs ?? RECIPE_DEFAULT_TIMEOUT_MS,
      ...(requestPlan.headers !== undefined ? { headers: requestPlan.headers } : {}),
    };
    const response = await requestExcludingBudget(deps, request, budget);
    if (!response.ok) return transportFailure(response.error);
    if (now() > budget.deadline) return timeLimited();
    if (utf8ByteLength(response.value.bodyText) > RECIPE_LIMITS.responseBytes) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.responseLimit,
          `Response body exceeds ${RECIPE_LIMITS.responseBytes} bytes.`,
          { limit: RECIPE_LIMITS.responseBytes },
        ),
      );
    }

    const parsedCatalog = isJsonMappedOperation(op)
      ? parseJsonCatalogEntries(
          recipe,
          op as JsonOperationV2,
          requestUrl.value,
          response.value.bodyText,
          now,
          budget.deadline,
        )
      : parseHtmlCatalogEntries(
          recipe,
          op as HtmlOperationV2,
          requestUrl.value,
          response.value.bodyText,
          now,
          budget.deadline,
        );
    if (!parsedCatalog.ok) return parsedCatalog;
    entries = parsedCatalog.value;
    if (ttlMs > 0) {
      const storedAt = now();
      cache.set(cacheKey, recipe.id, entries, storedAt + ttlMs, storedAt);
    }
  }

  if (now() > budget.deadline) return timeLimited();
  const filtered = filterAndPaginateCatalog(entries, {
    query: prepared.value.query,
    offset: prepared.value.offset,
    limit: prepared.value.limit,
    fields: filter.fields,
    match: filter.match ?? 'tokens',
  });
  if (now() > budget.deadline) return timeLimited();
  return ok(filtered);
}

/**
 * Runs one v2 operation that is not a chapter feed. It resolves the language
 * grant first, so an unsupported selection fails before the request, then uses
 * the same parsing and mapping the v1 path uses.
 */
async function runV2SingleOperation(
  recipe: RecipeV2,
  operation: RecipeOperationName,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<RecipeOperationResult>> {
  const op = recipe.operations[operation];
  if (op === undefined) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.operationUnsupported,
        `Recipe does not declare the ${operation} operation.`,
        { operation },
      ),
    );
  }
  if (operation === 'search' && op.clientFilter !== undefined) {
    return runV2ClientFilteredSearch(recipe, op, params, deps);
  }
  if (op.steps !== undefined) {
    return runV2SteppedSingleOperation(recipe, operation, op, params, deps);
  }
  const requestPlan = op.request;
  if (requestPlan === undefined) {
    return err(
      recipeError(RECIPE_ERROR_CODES.requestInvalid, 'The operation declares no request step.'),
    );
  }
  const now = deps.now ?? Date.now;
  const budget = createCpuBudget(now);
  const prepared = prepareParams(op, params);
  if (!prepared.ok) return prepared;
  if (operation === 'browseGenre') {
    const genre = prepared.value['genre'];
    if (typeof genre !== 'string' || !isSafeRecipeGenreValue(genre)) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.paramsInvalid,
          'Param "genre" must be a safe genre identifier without path traversal or URL delimiters.',
          { param: 'genre' },
        ),
      );
    }
  }
  const bounds = checkPaginationBounds(op, prepared.value);
  if (!bounds.ok) return bounds;
  const language = resolveRecipeLanguagePlan(recipe, op, deps.contentSelection);
  if (!language.ok) return language;
  const built = buildRequestUrl(requestPlan, prepared.value, recipe.domains);
  if (!built.ok) return built;
  const requestUrl = applyLanguagePlan(built.value, language.value);
  if (!requestUrl.ok) return requestUrl;
  if (now() > budget.deadline) return timeLimited();

  const body = buildV2RequestBody(requestPlan, prepared.value);
  if (!body.ok) return body;
  const request: ProviderRequest = {
    url: requestUrl.value,
    method: requestPlan.method,
    operation,
    timeoutMs: requestPlan.timeoutMs ?? RECIPE_DEFAULT_TIMEOUT_MS,
    ...(body.value !== undefined ? { body: body.value } : {}),
    ...(requestPlan.headers !== undefined ? { headers: requestPlan.headers } : {}),
  };
  const response = await requestExcludingBudget(deps, request, budget);
  if (!response.ok) return transportFailure(response.error);
  if (now() > budget.deadline) return timeLimited();
  if (requestPlan.method === 'HEAD') return emptyHeadResult(operation, prepared.value);
  if (utf8ByteLength(response.value.bodyText) > RECIPE_LIMITS.responseBytes) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.responseLimit,
        `Response body exceeds ${RECIPE_LIMITS.responseBytes} bytes.`,
        { limit: RECIPE_LIMITS.responseBytes },
      ),
    );
  }

  if (isJsonMappedOperation(op)) {
    return runJsonOperation(
      recipe,
      op as JsonOperationV2,
      operation,
      prepared.value,
      requestUrl.value,
      response.value.bodyText,
      now,
      budget.deadline,
    );
  }
  return runHtmlOperation(
    recipe,
    op as unknown as HtmlOperation,
    operation,
    prepared.value,
    requestUrl.value,
    response.value.bodyText,
    now,
    budget.deadline,
  );
}

/** Canonical digest of the prior steps' parsed outputs a stepped continuation is bound to. */
async function priorOutputsDigest(outputs: readonly unknown[]): Promise<string> {
  return canonicalTextHash(canonicalDocumentText(outputs), 32);
}

/** Preserves typed recipe refusals/limits/cancellation; wraps transport failures like v1/v2. */
function stepRequestFailure(error: AppError): AppResult<never> {
  if (error.code.startsWith('extensions.recipe.')) return err(error);
  return transportFailure(error);
}

function checkSteppedInputKeys(
  steps: readonly RecipeOperationStepPlan[],
  input: Readonly<Record<string, unknown>>,
): AppResult<void> {
  const declared = new Set<string>();
  for (const step of steps) {
    for (const name of Object.keys(step.request.params)) declared.add(name);
  }
  for (const name of Object.keys(input)) {
    if (!declared.has(name)) {
      return err(
        recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Unknown param "${name}".`, { param: name }),
      );
    }
  }
  return ok(undefined);
}

function resolveSteppedLanguages(
  recipe: RecipeV2,
  steps: readonly RecipeOperationStepPlan[],
  selection: ContentSelection | undefined,
): AppResult<readonly ResolvedRecipeLanguagePlan[]> {
  const resolved: ResolvedRecipeLanguagePlan[] = [];
  for (const step of steps) {
    const language = resolveRecipeLanguagePlanFor(recipe, step.language, selection);
    if (!language.ok) return language;
    resolved.push(language.value);
  }
  return ok(resolved);
}

function resolveReferencedParam(
  step: RecipeOperationStepPlan,
  name: string,
  from: string,
  priorRoots: readonly unknown[],
): AppResult<unknown> {
  const ref = parseRecipeStepRef(from);
  if (!ref.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" reference is invalid.`, {
        param: name,
        step: step.index,
      }),
    );
  }
  if (ref.stepIndex >= step.index || ref.stepIndex >= priorRoots.length) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.paramsInvalid,
        `Param "${name}" must reference an earlier declared step.`,
        { param: name, step: step.index },
      ),
    );
  }
  const parsedPath = parseJsonPath(ref.path, false);
  if (!parsedPath.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.paramsInvalid, `Param "${name}" reference path is invalid.`, {
        param: name,
        step: step.index,
      }),
    );
  }
  const evaluation = evaluateJsonPath(
    priorRoots[ref.stepIndex],
    parsedPath.steps,
    RECIPE_LIMITS.selectionList,
  );
  if (evaluation.overflow) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Param "${name}" reference selected more than ${RECIPE_LIMITS.selectionList} values.`,
        { param: name, limit: RECIPE_LIMITS.selectionList },
      ),
    );
  }
  if (evaluation.values.length === 0) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.paramsMissing,
        `Param "${name}" reference selected no value.`,
        {
          param: name,
          step: step.index,
          ref: from,
        },
      ),
    );
  }
  if (evaluation.values.length > 1) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.parseAmbiguous,
        `Param "${name}" reference selected ${evaluation.values.length} values (expected one).`,
        { param: name, step: step.index, count: evaluation.values.length },
      ),
    );
  }
  const value = evaluation.values[0];
  if (value === null || typeof value === 'object') {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.paramsInvalid,
        `Param "${name}" reference is not a scalar param value.`,
        { param: name, step: step.index },
      ),
    );
  }
  return ok(value);
}

function prepareSteppedParams(
  op: RecipeOperationV2,
  step: RecipeOperationStepPlan,
  input: Readonly<Record<string, unknown>>,
  priorRoots: readonly unknown[],
  finalIndex: number,
): AppResult<Record<string, unknown>> {
  const specs = step.request.params;
  const candidates: Record<string, unknown> = {};
  for (const name of Object.keys(specs)) {
    if (Object.prototype.hasOwnProperty.call(input, name)) {
      const spec = specs[name];
      if (spec !== undefined && spec.from !== undefined) continue;
      candidates[name] = input[name];
    }
  }
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.from === undefined) continue;
    const resolved = resolveReferencedParam(step, name, spec.from, priorRoots);
    if (!resolved.ok) return resolved;
    candidates[name] = resolved.value;
  }
  if (step.index === finalIndex && op.pagination?.mode === 'offset') {
    const page = effectiveInteger(specs, candidates, op.pagination.pageParam) ?? 1;
    const limit = effectiveInteger(specs, candidates, op.pagination.limitParam) ?? 20;
    candidates[op.pagination.offsetParam] = Math.max(0, (page - 1) * limit);
  }
  return normalizeParamValues(specs, candidates);
}

async function executeSteppedRequest(
  recipe: RecipeV2,
  operation: RecipeOperationName,
  step: RecipeOperationStepPlan,
  preparedParams: Readonly<Record<string, unknown>>,
  language: ResolvedRecipeLanguagePlan,
  deps: RecipeEngineDeps,
  budget: CpuBudget,
  onRequest?: () => AppResult<void>,
): Promise<
  AppResult<{
    readonly bodyText: string;
    readonly requestUrl: string;
    readonly params: Readonly<Record<string, unknown>>;
  }>
> {
  const built = buildRequestUrl(step.request, preparedParams, recipe.domains);
  if (!built.ok) return built;
  const requestUrl = applyLanguagePlan(built.value, language);
  if (!requestUrl.ok) return requestUrl;
  if (budget.now() > budget.deadline) return timeLimited();
  const body = buildV2RequestBody(step.request, preparedParams);
  if (!body.ok) return body;
  if (onRequest !== undefined) {
    const requestBudget = onRequest();
    if (!requestBudget.ok) return requestBudget;
  }
  const request: ProviderRequest = {
    url: requestUrl.value,
    method: step.request.method,
    operation,
    stepIndex: step.index,
    timeoutMs: step.request.timeoutMs ?? RECIPE_DEFAULT_TIMEOUT_MS,
    ...(body.value !== undefined ? { body: body.value } : {}),
    ...(step.request.headers !== undefined ? { headers: step.request.headers } : {}),
  };
  const response = await requestExcludingBudget(deps, request, budget);
  if (!response.ok) return stepRequestFailure(response.error);
  if (budget.now() > budget.deadline) return timeLimited();
  if (step.request.method === 'HEAD') {
    return ok({ bodyText: '', requestUrl: requestUrl.value, params: preparedParams });
  }
  if (utf8ByteLength(response.value.bodyText) > RECIPE_LIMITS.responseBytes) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.responseLimit,
        `Response body exceeds ${RECIPE_LIMITS.responseBytes} bytes.`,
        { limit: RECIPE_LIMITS.responseBytes },
      ),
    );
  }
  return ok({
    bodyText: response.value.bodyText,
    requestUrl: requestUrl.value,
    params: preparedParams,
  });
}

/**
 * Runs an explicit multi-step v2 single-result operation. Steps execute in
 * order in the worker; every step's request is its own reviewed plan and the
 * host re-validates each final intent before I/O. Any step failure aborts the
 * plan typed with no partial result, and cancellation/staleness between steps
 * prevents any later request.
 */
async function runV2SteppedSingleOperation(
  recipe: RecipeV2,
  operation: RecipeOperationName,
  op: RecipeOperationV2,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<RecipeOperationResult>> {
  const steps = recipeOperationSteps(op);
  const now = deps.now ?? Date.now;
  const budget = createCpuBudget(now);
  const input = params;
  const keys = checkSteppedInputKeys(steps, input);
  if (!keys.ok) return keys;
  const languages = resolveSteppedLanguages(recipe, steps, deps.contentSelection);
  if (!languages.ok) return languages;
  const finalIndex = steps.length - 1;
  const priorRoots: unknown[] = [];
  for (const step of steps) {
    const prepared = prepareSteppedParams(op, step, input, priorRoots, finalIndex);
    if (!prepared.ok) return prepared;
    const bounds = checkPaginationBounds(op, prepared.value);
    if (!bounds.ok) return bounds;
    const executed = await executeSteppedRequest(
      recipe,
      operation,
      step,
      prepared.value,
      languages.value[step.index]!,
      deps,
      budget,
    );
    if (!executed.ok) return executed;
    const isFinal = step.index === finalIndex;
    if (step.request.method === 'HEAD') {
      if (!isFinal) {
        priorRoots.push(null);
        continue;
      }
      return emptyHeadResult(operation, executed.value.params);
    }
    if (!isFinal) {
      const parsed = parseBoundedJson(executed.value.bodyText, RECIPE_LIMITS.responseBytes);
      if (!parsed.ok) {
        return err(
          recipeError(
            RECIPE_ERROR_CODES.parseInvalid,
            `Step ${step.index} response is not valid JSON.`,
            { step: step.index, offset: parsed.offset },
          ),
        );
      }
      priorRoots.push(parsed.value);
      continue;
    }
    if (isJsonMappedOperation(op)) {
      return runJsonOperation(
        recipe,
        op as JsonOperationV2,
        operation,
        executed.value.params,
        executed.value.requestUrl,
        executed.value.bodyText,
        now,
        budget.deadline,
      );
    }
    return runHtmlOperation(
      recipe,
      op as unknown as HtmlOperation,
      operation,
      executed.value.params,
      executed.value.requestUrl,
      executed.value.bodyText,
      now,
      budget.deadline,
    );
  }
  return err(
    recipeError(RECIPE_ERROR_CODES.requestInvalid, 'The operation declared no request steps.'),
  );
}

async function steppedFeedIncomplete(
  items: readonly ProviderChapter[],
  state: RecipeChapterPageState | undefined,
  reason: RecipeChapterFeedReason,
  binding: RecipeContinuationBinding,
  stepIndex: number,
  outputsDigest: string,
): Promise<RecipeChapterFeed> {
  if (state === undefined) {
    return { items: sortAndDedupeChapters(items), complete: false, reason };
  }
  const next = await encodeChapterContinuation(state, binding, 'chapters', {
    stepIndex,
    priorOutputsDigest: outputsDigest,
  });
  if (next === undefined) {
    return {
      items: sortAndDedupeChapters(items),
      complete: false,
      reason: 'continuation-too-long',
    };
  }
  return { items: sortAndDedupeChapters(items), complete: false, next, reason };
}

/**
 * Runs an explicit multi-step v2 chapter feed. Prior steps resolve values for
 * the final paginated step; a continuation token binds the final step index and
 * the digest of the prior parsed outputs (rc2-style extended binding), and any
 * step failure or budget refusal aborts typed without a partial result. Caps
 * (`page-limit`, `row-limit`, `no-progress`, `continuation-too-long`) still
 * return an explicit incomplete feed with a continuation, never a complete one.
 */
async function runV2SteppedChapterFeed(
  recipe: RecipeV2,
  op: RecipeOperationV2,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<RecipeChapterFeed>> {
  const steps = recipeOperationSteps(op);
  const finalIndex = steps.length - 1;
  const finalStep = steps[finalIndex]!;
  const binding: RecipeContinuationBinding = deps.continuationBinding ?? {
    providerId: '',
    recipeDigest: '',
  };
  const continuationValue = params['continuation'];
  const continuation = await parseChapterContinuation(continuationValue, op, binding, 'chapters');
  if (!continuation.ok) return continuation;
  const now = deps.now ?? Date.now;
  const budget = createCpuBudget(now);
  const baseInput: Record<string, unknown> = { ...params };
  delete baseInput['continuation'];
  const keys = checkSteppedInputKeys(steps, baseInput);
  if (!keys.ok) return keys;
  const languages = resolveSteppedLanguages(recipe, steps, deps.contentSelection);
  if (!languages.ok) return languages;
  const finalLanguage = languages.value[finalIndex]!;
  const filter = finalLanguage.localFilter;
  const priorRoots: unknown[] = [];
  let totalRequests = 0;

  for (const step of steps.slice(0, finalIndex)) {
    const prepared = prepareSteppedParams(op, step, baseInput, priorRoots, finalIndex);
    if (!prepared.ok) return prepared;
    const bounds = checkPaginationBounds(op, prepared.value);
    if (!bounds.ok) return bounds;
    const executed = await executeSteppedRequest(
      recipe,
      'chapters',
      step,
      prepared.value,
      languages.value[step.index]!,
      deps,
      budget,
      () => {
        if (totalRequests >= RECIPE_LIMITS.chapterPages) {
          return err(
            recipeError(
              RECIPE_ERROR_CODES.budgetLimit,
              `The plan exceeded its ${RECIPE_LIMITS.chapterPages}-request shared budget.`,
              { limit: RECIPE_LIMITS.chapterPages },
            ),
          );
        }
        totalRequests += 1;
        return ok(undefined);
      },
    );
    if (!executed.ok) return executed;
    if (step.request.method === 'HEAD') {
      priorRoots.push(null);
      continue;
    }
    const parsed = parseBoundedJson(executed.value.bodyText, RECIPE_LIMITS.responseBytes);
    if (!parsed.ok) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.parseInvalid,
          `Step ${step.index} response is not valid JSON.`,
          { step: step.index, offset: parsed.offset },
        ),
      );
    }
    priorRoots.push(parsed.value);
  }

  const outputsDigest = await priorOutputsDigest(priorRoots);
  if (continuationValue !== undefined) {
    const state = continuation.value;
    if (
      state === undefined ||
      state.stepIndex !== finalIndex ||
      state.priorOutputsDigest !== outputsDigest
    ) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.continuationInvalid,
          'A chapter continuation does not match the prior step outputs.',
          { limit: RECIPE_LIMITS.continuationLength },
        ),
      );
    }
  }
  let pageState: RecipeChapterPageState | undefined =
    continuationValue === undefined ? undefined : continuation.value;
  if (continuationValue !== undefined && pageState === undefined) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.continuationInvalid,
        'A chapter continuation is missing its page state.',
        { limit: RECIPE_LIMITS.continuationLength },
      ),
    );
  }
  const collected: ProviderChapter[] = [];
  let rawRows = 0;
  const pagesCap = RECIPE_LIMITS.chapterPages;
  while (rawRows < RECIPE_LIMITS.chapterRows) {
    const pageStateAtStart = pageState;
    const pageInput = paramsWithPageState(op, baseInput, pageStateAtStart);
    const prepared = prepareSteppedParams(op, finalStep, pageInput, priorRoots, finalIndex);
    if (!prepared.ok) return prepared;
    const bounds = checkPaginationBounds(op, prepared.value);
    if (!bounds.ok) return bounds;
    if (totalRequests >= pagesCap) {
      return ok(
        await steppedFeedIncomplete(
          collected,
          pageStateAtStart,
          'page-limit',
          binding,
          finalIndex,
          outputsDigest,
        ),
      );
    }
    const executed = await executeSteppedRequest(
      recipe,
      'chapters',
      finalStep,
      prepared.value,
      finalLanguage,
      deps,
      budget,
      () => {
        if (totalRequests >= pagesCap) {
          return err(
            recipeError(
              RECIPE_ERROR_CODES.budgetLimit,
              `The plan exceeded its ${pagesCap}-request shared budget.`,
              { limit: pagesCap },
            ),
          );
        }
        totalRequests += 1;
        return ok(undefined);
      },
    );
    if (!executed.ok) return executed;
    if (finalStep.request.method === 'HEAD') {
      return ok({ items: sortAndDedupeChapters(collected), complete: true });
    }
    const page = isJsonMappedOperation(op)
      ? mapJsonChapterPage(
          recipe,
          op as JsonOperationV2,
          prepared.value,
          executed.value.requestUrl,
          executed.value.bodyText,
          now,
          budget.deadline,
        )
      : mapHtmlChapterPage(
          recipe,
          op as HtmlOperationV2,
          prepared.value,
          executed.value.requestUrl,
          executed.value.bodyText,
          now,
          budget.deadline,
        );
    if (!page.ok) return page;
    rawRows += page.value.chapters.length;
    for (const chapter of page.value.chapters) {
      if (filter !== undefined && !chapterLanguageAllowed(filter, chapter.language ?? 'und')) {
        continue;
      }
      collected.push(chapter);
    }
    if (!page.value.hasMore) {
      return ok({ items: sortAndDedupeChapters(collected), complete: true });
    }
    const nextState = nextPageState(op, finalStep.request.params, prepared.value, page.value);
    if (!nextState.ok) return nextState;
    const next = nextState.value;
    if (next === undefined) return ok({ items: sortAndDedupeChapters(collected), complete: true });
    if (samePageState(pageStateAtStart, next)) {
      return ok(
        await steppedFeedIncomplete(
          collected,
          undefined,
          'no-progress',
          binding,
          finalIndex,
          outputsDigest,
        ),
      );
    }
    if (rawRows >= RECIPE_LIMITS.chapterRows) {
      return ok(
        await steppedFeedIncomplete(
          collected,
          next,
          'row-limit',
          binding,
          finalIndex,
          outputsDigest,
        ),
      );
    }
    if (totalRequests >= pagesCap) {
      return ok(
        await steppedFeedIncomplete(
          collected,
          next,
          'page-limit',
          binding,
          finalIndex,
          outputsDigest,
        ),
      );
    }
    pageState = next;
  }
  return ok(
    await steppedFeedIncomplete(
      collected,
      pageState,
      'row-limit',
      binding,
      finalIndex,
      outputsDigest,
    ),
  );
}

interface ChapterPage {
  readonly chapters: readonly ProviderChapter[];
  readonly hasMore: boolean;
  readonly nextCursor?: string;
}

function mapJsonChapterPage(
  recipe: RecipeV2,
  op: JsonOperationV2,
  params: Readonly<Record<string, unknown>>,
  requestUrl: string,
  bodyText: string,
  now: () => number,
  deadline: number,
): AppResult<ChapterPage> {
  const payload = extractJsonPayload(op, bodyText, now, deadline);
  if (!payload.ok) return payload;
  const parsed = parseBoundedJson(payload.value, RECIPE_LIMITS.responseBytes);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.parseInvalid, 'Response is not valid JSON.', {
        offset: parsed.offset,
      }),
    );
  }
  if (now() > deadline) return timeLimited();
  const root = parsed.value;
  const contextValues = resolveContextValues(op, root);
  if (!contextValues.ok) return contextValues;
  const selection = selectJsonItems(op, root, RECIPE_LIMITS.chaptersItems, now, deadline);
  if (!selection.ok) return selection;
  const context: JsonMapperContext = {
    domains: recipe.domains,
    baseUrl: op.baseUrl ?? requestUrl,
    contextValues: contextValues.value,
  };
  const defaultLanguage = singleDeclaredLanguage(recipe.languages);
  const managed: ProviderChapter[] = [];
  for (let index = 0; index < selection.value.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const mapped = normalizeChapter(
      createJsonMapper(op, selection.value[index], context),
      index,
      recipe.languageAliases,
      defaultLanguage,
    );
    if (!mapped.ok) return mapped;
    managed.push(mapped.value);
  }
  const hasMore = computeHasMore(op, params, root, selection.value.length);
  if (!hasMore.ok) return hasMore;
  let nextCursor: string | undefined;
  if (op.pagination?.mode === 'cursor') {
    const next = firstRootValue(root, op.pagination.nextPagePath);
    if (!next.ok) return next;
    const text = templateText(next.value);
    if (text !== undefined && text.length > 0) nextCursor = text;
  }
  return ok({
    chapters: managed,
    hasMore: hasMore.value === true,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
  });
}

function mapHtmlChapterPage(
  recipe: RecipeV2,
  op: HtmlOperationV2,
  params: Readonly<Record<string, unknown>>,
  requestUrl: string,
  bodyText: string,
  now: () => number,
  deadline: number,
): AppResult<ChapterPage> {
  const parsed = parseHtml(bodyText);
  if (!parsed.ok) {
    return err(recipeError(RECIPE_ERROR_CODES.parseInvalid, 'Response is not parseable HTML.'));
  }
  if (now() > deadline) return timeLimited();
  const selection = selectHtmlItems(op, parsed.value, true, RECIPE_LIMITS.chaptersItems);
  if (!selection.ok) return selection;
  const baseUrl = op.baseUrl ?? requestUrl;
  const defaultLanguage = singleDeclaredLanguage(recipe.languages);
  const managed: ProviderChapter[] = [];
  for (let index = 0; index < selection.value.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const element = selection.value[index];
    if (element === undefined) continue;
    const mapped = normalizeChapter(
      createHtmlMapper(op, element, baseUrl, true),
      index,
      recipe.languageAliases,
      defaultLanguage,
    );
    if (!mapped.ok) return mapped;
    managed.push(mapped.value);
  }
  const hasMore = computeHasMore(op, params, undefined, selection.value.length);
  if (!hasMore.ok) return hasMore;
  return ok({ chapters: managed, hasMore: hasMore.value === true });
}

/**
 * Derives the next page state from the params of the request that was actually
 * sent: for a single-step operation that is `request.params`, and for an
 * explicit stepped operation it is the final (paginated) step's params. It
 * never reads the implicit `request` of a stepped operation, and a pagination
 * param the reviewed plan cannot carry fails typed instead of throwing.
 */
function nextPageState(
  op: RecipeOperationV2,
  specs: Readonly<Record<string, RecipeParamSpec>>,
  params: Readonly<Record<string, unknown>>,
  page: ChapterPage,
): AppResult<RecipeChapterPageState | undefined> {
  if (!page.hasMore) return ok(undefined);
  const pagination = op.pagination;
  if (pagination === undefined) return ok(undefined);
  if (pagination.mode === 'cursor') {
    if (page.nextCursor === undefined) return ok(undefined);
    if (
      pagination.cursorParam.length === 0 ||
      !Object.prototype.hasOwnProperty.call(specs, pagination.cursorParam)
    ) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.requestInvalid,
          `Pagination param "${pagination.cursorParam}" is not declared on the final request step.`,
          { param: pagination.cursorParam },
        ),
      );
    }
    return ok({ mode: 'cursor', cursor: page.nextCursor });
  }
  const pageSpec = specs[pagination.pageParam];
  if (pageSpec === undefined || pageSpec.type !== 'integer') {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.requestInvalid,
        `Pagination param "${pagination.pageParam}" is not an integer on the final request step.`,
        { param: pagination.pageParam },
      ),
    );
  }
  const current = effectiveInteger(specs, params, pagination.pageParam) ?? 1;
  return ok({ mode: pagination.mode, page: current + 1 });
}

function paramsWithPageState(
  op: RecipeOperationV2,
  params: Readonly<Record<string, unknown>>,
  state: RecipeChapterPageState | undefined,
): Readonly<Record<string, unknown>> {
  const pagination = op.pagination;
  if (state === undefined || pagination === undefined) return params;
  if (pagination.mode === 'cursor' && state.mode === 'cursor') {
    return { ...params, [pagination.cursorParam]: state.cursor };
  }
  if (pagination.mode !== 'cursor' && state.mode !== 'cursor') {
    return { ...params, [pagination.pageParam]: state.page };
  }
  return params;
}

function samePageState(
  left: RecipeChapterPageState | undefined,
  right: RecipeChapterPageState | undefined,
): boolean {
  if (left === undefined || right === undefined) return false;
  if (left.mode !== right.mode) return false;
  if (left.mode === 'cursor' && right.mode === 'cursor') return left.cursor === right.cursor;
  if (left.mode !== 'cursor' && right.mode !== 'cursor') return left.page === right.page;
  return false;
}

async function feedIncomplete(
  items: readonly ProviderChapter[],
  state: RecipeChapterPageState | undefined,
  reason: RecipeChapterFeedReason,
  binding: RecipeContinuationBinding,
): Promise<RecipeChapterFeed> {
  if (state === undefined) {
    return { items: sortAndDedupeChapters(items), complete: false, reason };
  }
  const next = await encodeChapterContinuation(state, binding, 'chapters');
  if (next === undefined) {
    return {
      items: sortAndDedupeChapters(items),
      complete: false,
      reason: 'continuation-too-long',
    };
  }
  return { items: sortAndDedupeChapters(items), complete: false, next, reason };
}

/**
 * Fetches a bounded v2 chapter feed. A request/page/row cap is an explicit
 * partial result with a continuation, not a provider error. A repeated cursor
 * stops with `no-progress`; a transport failure after some rows stops with
 * `partial` (a mapping error still fails the operation).
 */
async function runV2ChapterFeed(
  recipe: RecipeV2,
  op: RecipeOperationV2,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<RecipeChapterFeed>> {
  if (op.steps !== undefined) {
    return runV2SteppedChapterFeed(recipe, op, params, deps);
  }
  const requestPlan = op.request;
  if (requestPlan === undefined) {
    return err(
      recipeError(RECIPE_ERROR_CODES.requestInvalid, 'The operation declares no request step.'),
    );
  }
  const binding: RecipeContinuationBinding = deps.continuationBinding ?? {
    providerId: '',
    recipeDigest: '',
  };
  const continuationValue = params['continuation'];
  const continuation = await parseChapterContinuation(continuationValue, op, binding, 'chapters');
  if (!continuation.ok) return continuation;
  const language = resolveRecipeLanguagePlan(recipe, op, deps.contentSelection);
  if (!language.ok) return language;
  const baseParams: Record<string, unknown> = { ...params };
  delete baseParams['continuation'];
  let state = continuation.value;
  const collected: ProviderChapter[] = [];
  let pages = 0;
  let rawRows = 0;
  const now = deps.now ?? Date.now;
  const budget = createCpuBudget(now);
  const filter = language.value.localFilter;

  while (pages < RECIPE_LIMITS.chapterPages && rawRows < RECIPE_LIMITS.chapterRows) {
    const pageState = state;
    const pageParams = paramsWithPageState(op, baseParams, pageState);
    const prepared = prepareParams(op, pageParams);
    if (!prepared.ok) return prepared;
    const bounds = checkPaginationBounds(op, prepared.value);
    if (!bounds.ok) return bounds;
    const built = buildRequestUrl(requestPlan, prepared.value, recipe.domains);
    if (!built.ok) return built;
    const requestUrl = applyLanguagePlan(built.value, language.value);
    if (!requestUrl.ok) return requestUrl;
    if (now() > budget.deadline) return timeLimited();

    const body = buildV2RequestBody(requestPlan, prepared.value);
    if (!body.ok) return body;
    const request: ProviderRequest = {
      url: requestUrl.value,
      method: requestPlan.method,
      operation: 'chapters',
      timeoutMs: requestPlan.timeoutMs ?? RECIPE_DEFAULT_TIMEOUT_MS,
      ...(body.value !== undefined ? { body: body.value } : {}),
      ...(requestPlan.headers !== undefined ? { headers: requestPlan.headers } : {}),
    };
    const response = await requestExcludingBudget(deps, request, budget);
    if (!response.ok) {
      if (collected.length > 0) {
        const cancelled =
          response.error.code === RECIPE_ERROR_CODES.rpcCancelled ||
          response.error.code === RECIPE_ERROR_CODES.rpcStale;
        return ok(
          await feedIncomplete(collected, pageState, cancelled ? 'cancelled' : 'partial', binding),
        );
      }
      return transportFailure(response.error);
    }
    if (now() > budget.deadline) return timeLimited();
    if (requestPlan.method === 'HEAD') {
      return ok({ items: sortAndDedupeChapters(collected), complete: true });
    }
    if (utf8ByteLength(response.value.bodyText) > RECIPE_LIMITS.responseBytes) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.responseLimit,
          `Response body exceeds ${RECIPE_LIMITS.responseBytes} bytes.`,
          { limit: RECIPE_LIMITS.responseBytes },
        ),
      );
    }

    const page = isJsonMappedOperation(op)
      ? mapJsonChapterPage(
          recipe,
          op as JsonOperationV2,
          prepared.value,
          requestUrl.value,
          response.value.bodyText,
          now,
          budget.deadline,
        )
      : mapHtmlChapterPage(
          recipe,
          op as HtmlOperationV2,
          prepared.value,
          requestUrl.value,
          response.value.bodyText,
          now,
          budget.deadline,
        );
    if (!page.ok) return page;
    pages += 1;
    rawRows += page.value.chapters.length;
    for (const chapter of page.value.chapters) {
      if (filter !== undefined && !chapterLanguageAllowed(filter, chapter.language ?? 'und')) {
        continue;
      }
      collected.push(chapter);
    }
    if (!page.value.hasMore) {
      return ok({ items: sortAndDedupeChapters(collected), complete: true });
    }
    const nextState = nextPageState(op, requestPlan.params, prepared.value, page.value);
    if (!nextState.ok) return nextState;
    const next = nextState.value;
    if (next === undefined) return ok({ items: sortAndDedupeChapters(collected), complete: true });
    if (samePageState(pageState, next)) {
      return ok(await feedIncomplete(collected, undefined, 'no-progress', binding));
    }
    if (pages >= RECIPE_LIMITS.chapterPages) {
      return ok(await feedIncomplete(collected, next, 'page-limit', binding));
    }
    if (rawRows >= RECIPE_LIMITS.chapterRows) {
      return ok(await feedIncomplete(collected, next, 'row-limit', binding));
    }
    state = next;
  }
  return ok(
    await feedIncomplete(
      collected,
      state,
      rawRows >= RECIPE_LIMITS.chapterRows ? 'row-limit' : 'page-limit',
      binding,
    ),
  );
}

/**
 * The paged entry point (proposal §5 "Chapter feed result"). A v1 document
 * still produces its exact array; a v2 chapter feed reports completeness and a
 * continuation. `RECIPE_CHAPTER_FEED_REASONS` is the closed reason set.
 */
export async function runRecipeOperationPage<K extends RecipeOperationName>(
  recipe: unknown,
  operation: K,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<RecipeRuntimeResultMap[K]>> {
  const validated = validateRecipeDocument(recipe);
  if (!validated.ok) return err(validated.error);
  if (validated.value.schemaVersion === 1) {
    const result = await runOperation(validated.value, operation, params, deps);
    if (!result.ok) return result;
    if (operation === 'chapters') {
      return ok({
        items: result.value as readonly ProviderChapter[],
        complete: true,
      } as RecipeRuntimeResultMap[K]);
    }
    return result as AppResult<RecipeRuntimeResultMap[K]>;
  }
  if (operation === 'chapters') {
    const op = validated.value.operations.chapters;
    if (op === undefined) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.operationUnsupported,
          'Recipe does not declare the chapters operation.',
          { operation },
        ),
      );
    }
    return (await runV2ChapterFeed(validated.value, op, params, deps)) as AppResult<
      RecipeRuntimeResultMap[K]
    >;
  }
  return (await runV2SingleOperation(validated.value, operation, params, deps)) as AppResult<
    RecipeRuntimeResultMap[K]
  >;
}

/**
 * Runs one declared operation through the injected request client. The recipe
 * is validated on every call, so an unvalidated or tampered document can never
 * reach the transport. Mapping, parsing and selection are synchronous; the host
 * runs this off the UI thread (a worker or the Electron data process) because
 * the budget below is cooperative, not preemptive.
 */
export async function runRecipeOperation<K extends RecipeOperationName>(
  recipe: unknown,
  operation: K,
  params: Readonly<Record<string, unknown>>,
  deps: RecipeEngineDeps,
): Promise<AppResult<RecipeOperationResultMap[K]>> {
  const validated = validateRecipeDocument(recipe);
  if (!validated.ok) return err(validated.error);
  if (validated.value.schemaVersion === 1) {
    const result = await runOperation(validated.value, operation, params, deps);
    return result as AppResult<RecipeOperationResultMap[K]>;
  }
  if (operation === 'chapters') {
    const op = validated.value.operations.chapters;
    if (op === undefined) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.operationUnsupported,
          'Recipe does not declare the chapters operation.',
          { operation },
        ),
      );
    }
    const feed = await runV2ChapterFeed(validated.value, op, params, deps);
    if (!feed.ok) return feed;
    return ok(feed.value.items as RecipeOperationResultMap[K]);
  }
  const result = await runV2SingleOperation(validated.value, operation, params, deps);
  return result as AppResult<RecipeOperationResultMap[K]>;
}
