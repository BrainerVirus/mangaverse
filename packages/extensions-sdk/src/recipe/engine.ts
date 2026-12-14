import type { AppResult, ContentRating } from '@app/shared';
import { createAppError, err, normalizeLanguageTag, ok, toProviderMangaId } from '@app/shared';
import { type HTMLElement } from 'node-html-parser';

import type {
  ProviderChapter,
  ProviderDetails,
  ProviderPage,
  ProviderRequest,
  ProviderSearchResult,
  ProviderSearchResultItem,
  ProviderTag,
} from '../contract-types.js';
import { parseHtml } from '../parse-html.js';
import type { ProviderRequestClient } from '../request-client.js';
import {
  RECIPE_DEFAULT_TIMEOUT_MS,
  RECIPE_LIMITS,
  type RecipeOperationName,
  type RecipeTransformName,
} from './constants.js';
import { isDeclaredRecipeHost } from './domain.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import { parseBoundedJson, utf8ByteLength } from './json.js';
import { evaluateJsonPath, parseJsonPath } from './path.js';
import {
  type Recipe,
  type RecipeHtmlMapEntry,
  type RecipeMapEntry,
  type RecipeOperation,
  type RecipeParamSpec,
  type RecipeRequest,
  validateRecipeDocument,
} from './schema.js';
import { parseSelector, selectElements } from './selectors.js';
import { parseTemplate, substituteTemplate, substituteTemplateRaw } from './template.js';
import { applyTransform } from './transforms.js';

/** The injected transport plus an optional clock for the cooperative budget. */
export interface RecipeEngineDeps {
  readonly request: ProviderRequestClient['request'];
  readonly now?: () => number;
}

export interface RecipeSearchParams extends Readonly<Record<string, unknown>> {
  readonly query?: string;
  readonly page?: number;
  readonly limit?: number;
}

export interface RecipeDetailParams extends Readonly<Record<string, unknown>> {
  readonly mangaId: string;
}

export interface RecipeChaptersParams extends Readonly<Record<string, unknown>> {
  readonly mangaId: string;
  readonly page?: number;
  readonly limit?: number;
}

export interface RecipePagesParams extends Readonly<Record<string, unknown>> {
  readonly mangaId: string;
  readonly chapterId: string;
}

export interface RecipeOperationResultMap {
  readonly search: ProviderSearchResult;
  readonly detail: ProviderDetails;
  /** Each chapter carries its stable `releaseId` and canonical `language` (S8). */
  readonly chapters: readonly ProviderChapter[];
  readonly pages: readonly ProviderPage[];
}

type RecipeOperationResult = RecipeOperationResultMap[RecipeOperationName];

interface JsonMapperContext {
  readonly domains: readonly string[];
  readonly baseUrl: string;
  readonly contextValues: Readonly<Record<string, unknown>>;
}

type JsonOperation = Extract<RecipeOperation, { response: 'json' }>;
type HtmlOperation = Extract<RecipeOperation, { response: 'html' }>;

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
  transform: RecipeTransformName | undefined,
  value: unknown,
  baseUrl: string,
): unknown {
  if (transform === undefined || value === undefined) return value;
  return applyTransform(transform, value, { baseUrl });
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
  entry: RecipeMapEntry,
  item: unknown,
  context: JsonMapperContext,
): AppResult<readonly unknown[]> {
  if (typeof entry === 'string') {
    return evaluateItemPath(item, entry, RECIPE_LIMITS.items * 4);
  }
  if ('path' in entry) {
    const values = evaluateItemPath(item, entry.path, RECIPE_LIMITS.items * 4);
    if (!values.ok) return values;
    const transform = entry.transform;
    if (transform === undefined) return values;
    return ok(
      values.value.map((value: unknown) => applyEntryTransform(transform, value, context.baseUrl)),
    );
  }
  const parsed = parseTemplate(entry.template);
  if (!parsed.ok) {
    return err(recipeError(RECIPE_ERROR_CODES.invalid, 'Map template is invalid.'));
  }
  const values: Record<string, string> = {};
  for (const name of parsed.names) {
    const source = name === 'item' ? item : context.contextValues[name];
    const text = templateText(source);
    if (text === undefined) return ok([]);
    values[name] = text;
  }
  const substituted = substituteTemplateRaw(entry.template, values);
  if (!substituted.ok) return ok([]);
  const value = applyEntryTransform(entry.transform, substituted.value, context.baseUrl);
  return ok(value === undefined ? [] : [value]);
}

function resolveHtmlEntry(
  entry: RecipeHtmlMapEntry,
  element: HTMLElement,
  baseUrl: string,
): AppResult<readonly unknown[]> {
  let target = element;
  if (entry.selector !== undefined) {
    const parsed = parseSelector(entry.selector);
    if (!parsed.ok) {
      return err(
        recipeError(RECIPE_ERROR_CODES.invalid, `Map selector is invalid: ${parsed.reason}`, {
          selector: entry.selector,
        }),
      );
    }
    const selected = selectElements(element, parsed.groups, true, 1);
    const first = selected.elements[0];
    if (first === undefined) return ok([]);
    target = first;
  }
  const raw =
    entry.attr !== undefined
      ? target.getAttribute(entry.attr)
      : entry.transform === 'strip-html'
        ? target.innerHTML
        : target.text;
  if (raw === undefined) return ok([]);
  const value = applyEntryTransform(entry.transform, raw, baseUrl);
  return ok(value === undefined ? [] : [value]);
}

function createJsonMapper(
  op: JsonOperation,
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

function createHtmlMapper(op: HtmlOperation, element: HTMLElement, baseUrl: string): ItemMapper {
  const values = (field: string): AppResult<readonly unknown[]> => {
    const entry = op.map[field];
    if (entry === undefined) return ok([]);
    return resolveHtmlEntry(entry, element, baseUrl);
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

function tagsFrom(mapper: ItemMapper): AppResult<readonly ProviderTag[]> {
  const values = mapper.values('tags');
  if (!values.ok) return values;
  const labels: string[] = [];
  for (const value of values.value) collectTagLabels(value, labels);
  const seen = new Set<string>();
  const tags: ProviderTag[] = [];
  for (const label of labels) {
    if (label.length > RECIPE_LIMITS.stringLength) {
      return err(
        recipeError(
          RECIPE_ERROR_CODES.stringLimit,
          `Tag label exceeds ${RECIPE_LIMITS.stringLength} characters.`,
          { field: 'tags', size: label.length },
        ),
      );
    }
    if (seen.has(label)) continue;
    seen.add(label);
    tags.push({ id: label.toLowerCase(), label });
  }
  return ok(tags);
}

function normalizeSearchItem(
  mapper: ItemMapper,
  index: number,
  domains: readonly string[],
): AppResult<ProviderSearchResultItem> {
  const mangaId = requiredText(mapper, 'mangaId', index);
  if (!mangaId.ok) return mangaId;
  const title = requiredText(mapper, 'title', index);
  if (!title.ok) return title;
  const coverUrl = optionalUrl(mapper, 'coverUrl', index, domains);
  if (!coverUrl.ok) return coverUrl;
  return ok({
    providerMangaId: toProviderMangaId(mangaId.value),
    title: title.value,
    ...(coverUrl.value !== undefined ? { coverUrl: coverUrl.value } : {}),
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
  const tags = tagsFrom(mapper);
  if (!tags.ok) return tags;
  const contentRating = normalizeContentRating(ratingRaw.value);
  return ok({
    providerMangaId: toProviderMangaId(mangaId.value),
    titles: [{ value: title.value }],
    ...(description.value !== undefined ? { description: description.value } : {}),
    ...(coverUrl.value !== undefined ? { coverUrl: coverUrl.value } : {}),
    ...(contentRating !== undefined ? { contentRating } : {}),
    ...(tags.value.length > 0 ? { tags: tags.value } : {}),
  });
}

function normalizeChapter(
  mapper: ItemMapper,
  index: number,
  languageAliases: Readonly<Record<string, string>> | undefined,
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
  const normalizedLanguage =
    language.value === undefined
      ? undefined
      : normalizeLanguageTag(language.value, languageAliases);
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

function normalizePage(
  mapper: ItemMapper,
  index: number,
  domains: readonly string[],
): AppResult<ProviderPage> {
  const imageUrl = requiredUrl(mapper, 'imageUrl', index, domains);
  if (!imageUrl.ok) return imageUrl;
  return ok({ index, imageUrl: imageUrl.value });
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
  op: RecipeOperation,
  input: Readonly<Record<string, unknown>>,
): AppResult<Record<string, unknown>> {
  const candidates: Record<string, unknown> = { ...input };
  const pagination = op.pagination;
  if (pagination?.mode === 'offset') {
    // The offset is derived from the values the request will actually send, so a
    // defaulted `limit`/`page` counts: deriving from a literal 20 while the request
    // sends the schema's default (e.g. 100) overlaps page N with N-1. The offset is
    // seeded before the one validation pass, so a recipe need not default it.
    const page = effectiveInteger(op.request.params, input, pagination.pageParam) ?? 1;
    const limit = effectiveInteger(op.request.params, input, pagination.limitParam) ?? 20;
    candidates[pagination.offsetParam] = Math.max(0, (page - 1) * limit);
  }
  return normalizeParamValues(op.request.params, candidates);
}

function checkPaginationBounds(
  op: RecipeOperation,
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
  request: RecipeRequest,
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

function resolveContextValues(
  op: JsonOperation,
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

function selectJsonItems(op: JsonOperation, root: unknown): AppResult<readonly unknown[]> {
  const parsed = parseJsonPath(op.items, true);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Items path "${op.items}" is invalid.`, {
        path: op.items,
      }),
    );
  }
  const evaluation = evaluateJsonPath(root, parsed.steps, RECIPE_LIMITS.items * 4);
  if (evaluation.overflow) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Items path "${op.items}" selected more than ${RECIPE_LIMITS.items * 4} values.`,
        { limit: RECIPE_LIMITS.items * 4 },
      ),
    );
  }
  let values = evaluation.values;
  if (values.length === 1) {
    const only = values[0];
    if (Array.isArray(only)) values = only;
  }
  if (values.length > RECIPE_LIMITS.items) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Operation selected ${values.length} items (limit ${RECIPE_LIMITS.items}).`,
        { count: values.length, limit: RECIPE_LIMITS.items },
      ),
    );
  }
  return ok(values);
}

function selectHtmlItems(op: HtmlOperation, root: HTMLElement): AppResult<readonly HTMLElement[]> {
  const parsed = parseSelector(op.items);
  if (!parsed.ok) {
    return err(
      recipeError(RECIPE_ERROR_CODES.invalid, `Items selector is invalid: ${parsed.reason}`, {
        selector: op.items,
      }),
    );
  }
  const selected = selectElements(root, parsed.groups, false, RECIPE_LIMITS.items);
  if (selected.elements.length > RECIPE_LIMITS.items) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.itemLimit,
        `Operation selected ${selected.elements.length} items (limit ${RECIPE_LIMITS.items}).`,
        { count: selected.elements.length, limit: RECIPE_LIMITS.items },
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
  op: RecipeOperation,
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

function timeLimited(): AppResult<never> {
  return err(
    recipeError(
      RECIPE_ERROR_CODES.timeLimit,
      `Operation exceeded its ${RECIPE_LIMITS.timeBudgetMs} ms budget.`,
      { limitMs: RECIPE_LIMITS.timeBudgetMs },
    ),
  );
}

function transportFailure(error: AppErrorLike): AppResult<never> {
  const status = error.details?.status;
  const retryAfterMs = error.details?.retryAfterMs;
  return err(
    createAppError({
      code: RECIPE_ERROR_CODES.transportFailed,
      message: `Recipe request failed: ${error.code}.`,
      retryable: error.retryable === true,
      details: {
        transport: error.code,
        ...(typeof status === 'number' ? { status } : {}),
        ...(typeof retryAfterMs === 'number' ? { retryAfterMs } : {}),
      },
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
  op: JsonOperation,
  operation: RecipeOperationName,
  params: Readonly<Record<string, unknown>>,
  requestUrl: string,
  bodyText: string,
  now: () => number,
  deadline: number,
): Promise<AppResult<RecipeOperationResult>> {
  const parsed = parseBoundedJson(bodyText, RECIPE_LIMITS.responseBytes);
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
  const selection = selectJsonItems(op, root);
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

  if (operation === 'search') {
    const mapped: ProviderSearchResultItem[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const result = normalizeSearchItem(
        createJsonMapper(op, items[index], context),
        index,
        recipe.domains,
      );
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    const hasMore = computeHasMore(op, params, root, items.length);
    if (!hasMore.ok) return hasMore;
    return ok({
      items: mapped,
      ...(hasMore.value !== undefined ? { hasMore: hasMore.value } : {}),
    });
  }

  if (operation === 'chapters') {
    const mapped: ProviderChapter[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const result = normalizeChapter(
        createJsonMapper(op, items[index], context),
        index,
        recipe.languageAliases,
      );
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    return ok(sortAndDedupeChapters(mapped));
  }

  const mapped: ProviderPage[] = [];
  for (let index = 0; index < items.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const result = normalizePage(
      createJsonMapper(op, items[index], context),
      index,
      recipe.domains,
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
  const selection = selectHtmlItems(op, parsed.value);
  if (!selection.ok) return selection;
  const items = selection.value;
  const baseUrl = op.baseUrl ?? requestUrl;
  const mapperFor = (element: HTMLElement): ItemMapper => createHtmlMapper(op, element, baseUrl);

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

  if (operation === 'search') {
    const mapped: ProviderSearchResultItem[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const element = items[index];
      if (element === undefined) continue;
      const result = normalizeSearchItem(mapperFor(element), index, recipe.domains);
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    const hasMore = computeHasMore(op, params, undefined, items.length);
    if (!hasMore.ok) return hasMore;
    return ok({
      items: mapped,
      ...(hasMore.value !== undefined ? { hasMore: hasMore.value } : {}),
    });
  }

  if (operation === 'chapters') {
    const mapped: ProviderChapter[] = [];
    for (let index = 0; index < items.length; index += 1) {
      if (now() > deadline) return timeLimited();
      const element = items[index];
      if (element === undefined) continue;
      const result = normalizeChapter(mapperFor(element), index, recipe.languageAliases);
      if (!result.ok) return result;
      mapped.push(result.value);
    }
    return ok(sortAndDedupeChapters(mapped));
  }

  const mapped: ProviderPage[] = [];
  for (let index = 0; index < items.length; index += 1) {
    if (now() > deadline) return timeLimited();
    const element = items[index];
    if (element === undefined) continue;
    const result = normalizePage(mapperFor(element), index, recipe.domains);
    if (!result.ok) return result;
    mapped.push(result.value);
  }
  return ok(mapped);
}

async function runOperation(
  recipe: Recipe,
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
  const now = deps.now ?? Date.now;
  const deadline = now() + RECIPE_LIMITS.timeBudgetMs;
  const prepared = prepareParams(op, params);
  if (!prepared.ok) return prepared;
  const bounds = checkPaginationBounds(op, prepared.value);
  if (!bounds.ok) return bounds;
  const built = buildRequestUrl(op.request, prepared.value, recipe.domains);
  if (!built.ok) return built;
  if (now() > deadline) return timeLimited();

  const request: ProviderRequest = {
    url: built.value,
    method: 'GET',
    timeoutMs: op.request.timeoutMs ?? RECIPE_DEFAULT_TIMEOUT_MS,
    ...(op.request.headers !== undefined ? { headers: op.request.headers } : {}),
  };
  const response = await deps.request(request);
  if (!response.ok) return transportFailure(response.error);
  if (now() > deadline) return timeLimited();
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
      deadline,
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
    deadline,
  );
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
  const result = await runOperation(validated.value, operation, params, deps);
  return result as AppResult<RecipeOperationResultMap[K]>;
}
