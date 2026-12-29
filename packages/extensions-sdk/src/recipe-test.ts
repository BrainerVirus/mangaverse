import type { AppError, AppResult, ContentSelection, WebTrafficRequestKind } from '@app/shared';
import { createAppError, err, ok, webTrafficHeaders } from '@app/shared';

import type { ProviderRequest } from './contract-types.js';
import type { ProviderRequestResponse } from './request-client.js';
import { createRequestGate, type RequestGate } from './request-gate.js';
import {
  createRecipeCatalogCache,
  isRecipeSearchShapedOperation,
  RECIPE_ERROR_CODES,
  RECIPE_LIMITS,
  RECIPE_MAP_FIELDS,
  RECIPE_RPC_LIMITS,
  recipeError,
  recipeOperationSteps,
  runRecipeOperationPage,
  validateRecipeRequestIntent,
  type Recipe,
  type RecipeOperation,
  type RecipeOperationName,
  type RecipeOperationStepPlan,
  type RecipeTransportSurface,
} from './recipe/index.js';

/**
 * Runs a recipe the way a reader would (search, details, chapters, pages), with
 * each real result feeding the next step, and says what is wrong with it. The
 * network is injected, so the same run works live, from recorded responses and
 * in tests. `scripts/recipe-test.mjs` is the command built on it.
 */

/** At most one request starts in this window, redirects included. */
export const RECIPE_TEST_PACE_MS = 2_000;
/** A longer `Retry-After` ends the run instead of holding the terminal. */
const MAX_RETRY_AFTER_MS = 120_000;
export const RECIPE_TEST_DEFAULT_QUERY = 'one';
const SAMPLE_SIZE = 5;

/** One reviewed request, with the host-owned headers already added. */
export interface RecipeTestOutgoingRequest {
  readonly operation: RecipeOperationName;
  readonly stepIndex: number;
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs: number;
}

/**
 * Sends one request. `waitForTurn` must be awaited before each extra connection
 * a request opens (a redirect hop), so redirects cannot outrun the pace.
 */
export type RecipeTestSend = (
  request: RecipeTestOutgoingRequest,
  waitForTurn: () => Promise<void>,
) => Promise<AppResult<ProviderRequestResponse>>;

export interface RecipeTestRequestReport {
  readonly operation: RecipeOperationName;
  readonly step: number;
  readonly method: string;
  readonly url: string;
  readonly status?: number;
  readonly durationMs: number;
  readonly bytes: number;
  readonly error?: string;
}

export interface RecipeTestProblem {
  readonly operation: RecipeOperationName;
  /** A warning is worth reading but does not fail the run. */
  readonly severity: 'error' | 'warning';
  /** Whether the recipe has to change or the site could not be reached. */
  readonly cause: 'recipe' | 'site';
  readonly message: string;
  readonly field?: string;
  readonly code?: string;
}

export interface RecipeTestOperationReport {
  readonly operation: RecipeOperationName;
  readonly ok: boolean;
  readonly count: number;
  /** The first results, as the app would receive them. */
  readonly results: readonly unknown[];
  /** Why a list was cut short, in the engine's words. */
  readonly incomplete?: string;
  readonly problems: readonly RecipeTestProblem[];
}

export interface RecipeTestReport {
  readonly outcome: 'pass' | 'recipe-problem' | 'site-unreachable';
  readonly requests: readonly RecipeTestRequestReport[];
  readonly operations: readonly RecipeTestOperationReport[];
  readonly skipped: readonly RecipeOperationName[];
}

export interface RecipeTestOptions {
  readonly send: RecipeTestSend;
  readonly userAgent: string;
  readonly query?: string;
  /** Test only this operation; the steps it needs run first. */
  readonly operation?: RecipeOperationName;
  /** Shares one pace with other runs, instead of `paceMs`. */
  readonly gate?: RequestGate;
  /** How many results of each operation the report keeps. */
  readonly sampleSize?: number;
  /** What the run may send: `web` has no POST, like the web gateway. */
  readonly surface?: RecipeTransportSurface;
  /** `0` turns pacing off, for recorded responses. */
  readonly paceMs?: number;
  readonly now?: () => number;
  readonly sleep?: (delayMs: number, signal?: AbortSignal) => Promise<void>;
  readonly onRequest?: (report: RecipeTestRequestReport) => void;
  readonly onOperation?: (report: RecipeTestOperationReport) => void;
}

/** Refusals the recipe or gateway policy causes; every other transport failure is the site's. */
const RECIPE_CAUSED_TRANSPORT_CODES = new Set([
  'network.invalid-url',
  'network.blocked-url',
  'network.blocked-address',
  'network.redirect-refused',
  'network.redirect-limit',
  'network.body-too-large',
  'recipe-test.not-recorded',
  'gateway.bad_url',
  'gateway.plan_required',
  'gateway.plan_not_found',
  'gateway.plan_mismatch',
  'gateway.plan_denied',
  'gateway.route_disabled',
  'gateway.not_available',
  'gateway.blocked_address',
  'gateway.redirect_not_allowed',
  'gateway.invalid_redirect',
  'gateway.too_many_redirects',
  'gateway.content_type_not_allowed',
  'gateway.body_too_large',
]);

/** Whether a transport error code blames the recipe/policy rather than the upstream site. */
export function isRecipeCausedTransportCode(code: string): boolean {
  return RECIPE_CAUSED_TRANSPORT_CODES.has(code);
}

/** Statuses that say "not now" or "not you", unlike a 404 for a wrong URL. */
function isSiteStatus(status: number): boolean {
  return [401, 403, 408, 425, 429, 451].includes(status) || status >= 500;
}

interface Failure {
  readonly cause: RecipeTestProblem['cause'];
  readonly message: string;
  readonly code: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stepPlans(recipe: Recipe, operation: RecipeOperationName): RecipeOperationStepPlan[] {
  if (recipe.schemaVersion !== 2) return [];
  const op = recipe.operations[operation];
  return op === undefined ? [] : [...recipeOperationSteps(op)];
}

function declaredMap(
  recipe: Recipe,
  operation: RecipeOperationName,
): Readonly<Record<string, unknown>> {
  const operations = recipe.operations as Readonly<Record<string, unknown>>;
  const op = operations[operation];
  return isRecord(op) && isRecord(op['map']) ? op['map'] : {};
}

function withMap(
  recipe: Recipe,
  operation: RecipeOperationName,
  map: Readonly<Record<string, unknown>>,
): unknown {
  const operations = recipe.operations as Readonly<Record<string, unknown>>;
  const op = operations[operation];
  // Validation refuses one object used twice, so each field gets its own copy.
  const fields = Object.fromEntries(
    Object.entries(map).map(([field, entry]) => [field, structuredClone(entry)]),
  );
  return {
    ...recipe,
    operations: { ...operations, [operation]: { ...(isRecord(op) ? op : {}), map: fields } },
  };
}

/** Only params some step declares; the engine refuses an unknown one. */
function declaresParam(recipe: Recipe, operation: RecipeOperationName, name: string): boolean {
  if (recipe.schemaVersion === 2) {
    return stepPlans(recipe, operation).some((step) => name in step.request.params);
  }
  const operations: Readonly<Record<string, RecipeOperation | undefined>> = recipe.operations;
  const params = operations[operation]?.request.params;
  return params !== undefined && name in params;
}

function hasClientFilterSearch(recipe: Recipe): boolean {
  return recipe.schemaVersion === 2 && recipe.operations.search?.clientFilter !== undefined;
}

/** A one-language operation cannot run on "all languages", so test its first one. */
function selectionFor(
  recipe: Recipe,
  operation: RecipeOperationName,
): ContentSelection | undefined {
  const one = stepPlans(recipe, operation).some((step) => step.language?.mode === 'one');
  const language = recipe.languages[0];
  return one && language !== undefined ? { kind: 'only', tags: [language] } : undefined;
}

function responseKindFor(
  recipe: Recipe,
  operation: RecipeOperationName,
  stepIndex: number,
  stepCount: number,
): WebTrafficRequestKind {
  if (stepIndex < stepCount - 1) return 'json';
  const operations = recipe.operations as Readonly<
    Record<string, { readonly response?: 'html' | 'json' } | undefined>
  >;
  const response = operations[operation]?.response;
  return response === 'html' || response === 'json' ? response : 'any';
}

/** The host-owned headers the desktop app would add for this step. */
function outgoingHeaders(
  recipe: Recipe,
  operation: RecipeOperationName,
  stepIndex: number,
  stepCount: number,
  request: ProviderRequest,
  plan: RecipeOperationStepPlan | undefined,
  contentType: string | undefined,
  userAgent: string,
): Record<string, string> {
  const headers: Record<string, string> = webTrafficHeaders(
    responseKindFor(recipe, operation, stepIndex, stepCount),
    { userAgent },
  );
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    const lower = name.toLowerCase();
    if (lower === 'user-agent') continue;
    headers[lower] = value;
  }
  headers['user-agent'] = userAgent;
  if (contentType !== undefined) headers['content-type'] = contentType;
  const context = plan?.request.contextHeaders ?? [];
  if (context.includes('origin')) headers['origin'] = new URL(request.url).origin;
  if (context.includes('referer')) {
    const source = new URL(recipe.source);
    headers['referer'] = `${source.origin}${source.pathname}`;
  }
  return headers;
}

function planOperations(
  recipe: Recipe,
  only: RecipeOperationName | undefined,
): AppResult<readonly RecipeOperationName[]> {
  const operations = recipe.operations as Readonly<Record<string, unknown>>;
  const declared = (name: RecipeOperationName): boolean => operations[name] !== undefined;
  const unsupported = (message: string): AppResult<never> =>
    err(recipeError(RECIPE_ERROR_CODES.operationUnsupported, message));

  if (only !== undefined && !declared(only)) {
    return unsupported(`The recipe does not declare the ${only} operation.`);
  }
  if (only !== undefined && isRecipeSearchShapedOperation(only)) return ok([only]);

  const finders: readonly RecipeOperationName[] = [
    'search',
    'browseLatest',
    'browsePopular',
    'browseTrending',
    'browseRecent',
    'browseTopRated',
    'browseFinished',
    'browseGenre',
  ];
  const finder = finders.find(declared);
  if (finder === undefined) {
    return unsupported('The recipe declares no search or browse operation, so no title is found.');
  }
  if (only === undefined) {
    const rest: readonly RecipeOperationName[] = ['detail', 'chapters', 'pages'];
    return ok([finder, ...rest.filter(declared)]);
  }
  if (only !== 'pages') return ok([finder, only]);
  if (!declared('chapters')) {
    return unsupported('The recipe declares no chapters operation, so no chapter is found.');
  }
  return ok([finder, 'chapters', 'pages']);
}

interface NormalizedResult {
  readonly items: readonly unknown[];
  readonly incomplete?: string;
}

function normalizeResult(value: unknown): NormalizedResult {
  if (Array.isArray(value)) return { items: value };
  if (!isRecord(value) || !Array.isArray(value['items'])) return { items: [value] };
  const incomplete = value['complete'] === false ? String(value['reason'] ?? 'unknown') : undefined;
  return { items: value['items'], ...(incomplete !== undefined ? { incomplete } : {}) };
}

function textField(item: unknown, field: string): string | undefined {
  const value = isRecord(item) ? item[field] : undefined;
  return typeof value === 'string' ? value : undefined;
}

/** One request per `paceMs`, whatever asks for it. */
export function createRecipeTestGate(options: {
  readonly paceMs?: number;
  readonly now?: () => number;
  readonly sleep?: (delayMs: number, signal?: AbortSignal) => Promise<void>;
}): RequestGate {
  const { paceMs = RECIPE_TEST_PACE_MS, ...rest } = options;
  return createRequestGate({ defaultRequestsPerMinute: 1, windowMs: paceMs, ...rest });
}

/** Waits for a turn as long as a site may ask for one. */
export const waitForRecipeTestTurn = (gate: RequestGate): Promise<void> =>
  gate.acquire({ maxWaitMs: MAX_RETRY_AFTER_MS });

export async function runRecipeTest(
  recipe: Recipe,
  options: RecipeTestOptions,
): Promise<RecipeTestReport> {
  const now = options.now ?? Date.now;
  const paceMs = options.paceMs ?? RECIPE_TEST_PACE_MS;
  const gate =
    options.gate ??
    (paceMs > 0
      ? createRecipeTestGate({
          paceMs,
          now,
          ...(options.sleep !== undefined ? { sleep: options.sleep } : {}),
        })
      : undefined);
  const waitForTurn = async (): Promise<void> => {
    if (gate !== undefined) await waitForRecipeTestTurn(gate);
  };

  const requests: RecipeTestRequestReport[] = [];
  const operations: RecipeTestOperationReport[] = [];
  const catalogCache = createRecipeCatalogCache();

  /** One attempt, reported as one line. */
  const attempt = async (
    request: RecipeTestOutgoingRequest,
  ): Promise<AppResult<ProviderRequestResponse>> => {
    const turn = await waitForTurn().then(
      () => undefined,
      (error: unknown) => error as AppError,
    );
    if (turn !== undefined) return err(turn);
    const startedAt = now();
    const result = await options.send(request, waitForTurn);
    const report: RecipeTestRequestReport = {
      operation: request.operation,
      step: request.stepIndex,
      method: request.method,
      url: request.url,
      durationMs: Math.max(0, Math.round(now() - startedAt)),
      bytes: result.ok ? new TextEncoder().encode(result.value.bodyText).byteLength : 0,
      ...(result.ok
        ? { status: result.value.status }
        : { error: `${result.error.message} (${result.error.code})` }),
    };
    requests.push(report);
    options.onRequest?.(report);
    return result;
  };

  /** Parks every later request on a 429, or a 503 that names a wait. */
  const parked = (response: ProviderRequestResponse): boolean => {
    const wait =
      response.status === 429 ||
      (response.status === 503 && response.headers['retry-after'] !== undefined);
    if (wait) gate?.noteResponse(429, response.headers);
    return wait && gate !== undefined;
  };

  const runOperation = async (
    operation: RecipeOperationName,
    params: Readonly<Record<string, unknown>>,
  ): Promise<RecipeTestOperationReport> => {
    const plans = stepPlans(recipe, operation);
    const bodies: ProviderRequestResponse[] = [];
    let failure: Failure | undefined;
    let requestCount = 0;
    let responseBytes = 0;

    const refuse = (failed: Failure): AppResult<never> => {
      failure = failed;
      return err(createAppError({ code: failed.code, message: failed.message }));
    };

    const request = async (input: ProviderRequest): Promise<AppResult<ProviderRequestResponse>> => {
      const stepIndex = input.stepIndex ?? 0;
      const method = input.method ?? 'GET';
      const timeoutMs = input.timeoutMs ?? 0;
      const body = typeof input.body === 'string' ? input.body : undefined;
      const intent = validateRecipeRequestIntent(
        recipe,
        operation,
        {
          url: input.url,
          method,
          timeoutMs,
          ...(input.headers !== undefined ? { headers: input.headers } : {}),
          ...(body !== undefined ? { body } : {}),
        },
        { surface: options.surface ?? 'desktop', stepIndex },
      );
      if (!intent.ok) {
        const { code, message } = intent.error;
        return refuse({ cause: 'recipe', code, message });
      }
      requestCount += 1;
      if (requestCount > RECIPE_RPC_LIMITS.requestsPerJob) {
        return refuse({
          cause: 'recipe',
          code: RECIPE_ERROR_CODES.rpcRequestLimit,
          message: `The operation made more than ${RECIPE_RPC_LIMITS.requestsPerJob} requests.`,
        });
      }
      const outgoing: RecipeTestOutgoingRequest = {
        operation,
        stepIndex,
        method,
        url: input.url,
        headers: outgoingHeaders(
          recipe,
          operation,
          stepIndex,
          plans.length,
          input,
          plans[stepIndex],
          intent.value.contentType,
          options.userAgent,
        ),
        timeoutMs,
        ...(intent.value.body !== undefined ? { body: intent.value.body } : {}),
      };
      let result = await attempt(outgoing);
      if (result.ok && parked(result.value)) {
        const refused = result.value.status;
        result = await attempt(outgoing);
        if (!result.ok && result.error.code === 'extensions.sdk.ratelimit.blocked') {
          return refuse({
            cause: 'site',
            code: result.error.code,
            message: `The site answered HTTP ${refused} and asked for a wait of more than ${MAX_RETRY_AFTER_MS / 1000} seconds.`,
          });
        }
      }
      if (!result.ok) {
        const cause = RECIPE_CAUSED_TRANSPORT_CODES.has(result.error.code) ? 'recipe' : 'site';
        return refuse({ cause, code: result.error.code, message: result.error.message });
      }
      const { status } = result.value;
      if (status < 200 || status >= 300) {
        return refuse({
          cause: isSiteStatus(status) ? 'site' : 'recipe',
          code: 'extensions.sdk.request.http_error',
          message: `The site answered HTTP ${status}.`,
        });
      }
      responseBytes += new TextEncoder().encode(result.value.bodyText).byteLength;
      if (responseBytes > RECIPE_RPC_LIMITS.responseBytesPerJob) {
        return refuse({
          cause: 'recipe',
          code: RECIPE_ERROR_CODES.budgetLimit,
          message: 'The operation downloaded more than the app allows.',
        });
      }
      bodies.push(result.value);
      return result;
    };

    const contentSelection = selectionFor(recipe, operation);
    /** Reads the bodies already received through a changed map. No network. */
    const reread = (map: Readonly<Record<string, unknown>>): Promise<AppResult<unknown>> => {
      let next = 0;
      return runRecipeOperationPage(withMap(recipe, operation, map), operation, params, {
        contentSelection,
        catalogCache: createRecipeCatalogCache(),
        request: async () => {
          const body = bodies[next];
          next += 1;
          return body === undefined
            ? err(createAppError({ code: 'recipe-test.not-recorded', message: 'No more bodies.' }))
            : ok(body);
        },
      });
    };
    /** Re-runs the same operation against the warm cache or saved bodies with different params. */
    const rerunLocal = (
      overrideParams: Readonly<Record<string, unknown>>,
    ): Promise<AppResult<unknown>> => {
      let next = 0;
      return runRecipeOperationPage(recipe, operation, overrideParams, {
        now,
        contentSelection,
        catalogCache,
        request: async () => {
          const body = bodies[next];
          next += 1;
          return body === undefined
            ? err(createAppError({ code: 'recipe-test.not-recorded', message: 'No more bodies.' }))
            : ok(body);
        },
      });
    };

    const problems: RecipeTestProblem[] = [];
    const report = (
      severity: RecipeTestProblem['severity'],
      message: string,
      extra: { cause?: RecipeTestProblem['cause']; field?: string; code?: string } = {},
    ): void => {
      problems.push({ operation, severity, cause: 'recipe', message, ...extra });
    };
    const reportMissing = (field: string, missing: number, total: number): void => {
      if (missing === 0) return;
      // One item without a cover or a date is normal; none with it is a broken selector.
      report(
        missing === total && total > 1 ? 'error' : 'warning',
        `${field} is missing in ${missing} of ${total} results.`,
        { field },
      );
    };

    if (plans.some((plan) => plan.request.state !== undefined)) {
      report('warning', 'This operation uses saved cookies or a login, which are not sent here.');
    }

    const map = declaredMap(recipe, operation);
    const { required, optional } = RECIPE_MAP_FIELDS[operation];
    const result = await runRecipeOperationPage(recipe, operation, params, {
      request,
      now,
      contentSelection,
      catalogCache,
    });

    if (!result.ok) {
      const { error } = result;
      const field = typeof error.details?.['field'] === 'string' ? error.details['field'] : '';
      if (failure !== undefined) {
        report('error', failure.message, { cause: failure.cause, code: failure.code });
      } else {
        report('error', error.message, {
          code: error.code,
          ...(field !== '' ? { field } : {}),
        });
      }
      if (error.code === RECIPE_ERROR_CODES.parseMissing && required.includes(field)) {
        // The engine stops at the first missing field. Read each other required
        // field in every required slot, so one run names all of them.
        const others = required.filter((name) => name !== field);
        const reads = await Promise.all(
          others.map((name) =>
            reread(Object.fromEntries(required.map((slot) => [slot, map[name]]))),
          ),
        );
        reads.forEach((read, index) => {
          const name = others[index]!;
          if (read.ok || read.error.code !== RECIPE_ERROR_CODES.parseMissing) return;
          report('error', `Map field "${name}" is missing too.`, {
            field: name,
            code: read.error.code,
          });
        });
      }
      return { operation, ok: false, count: 0, results: [], problems };
    }

    const { items, incomplete } = normalizeResult(result.value);
    if (items.length === 0) {
      report('error', 'The page loaded but no results were found in it.', { field: 'items' });
    }
    if (failure !== undefined) {
      report('error', `Only part of the list loaded. ${failure.message}`, {
        cause: failure.cause,
        code: failure.code,
      });
    } else if (incomplete !== undefined) {
      report('warning', `The list is longer than one pass reads (${incomplete}).`);
    }
    if (operation === 'chapters' && items.length > 0) {
      // A chapter without a number silently gets its position, so read the
      // number through a field the engine leaves out when it is missing.
      const read = await reread({
        ...Object.fromEntries(required.map((name) => [name, map[name]])),
        releaseId: map['index'],
      });
      if (read.ok) {
        const chapters = normalizeResult(read.value).items;
        const missing = chapters.filter(
          (item) => textField(item, 'releaseId') === undefined,
        ).length;
        reportMissing('index', missing, missing === chapters.length ? missing : items.length);
      }
    }
    if (operation === 'search' && hasClientFilterSearch(recipe) && items.length > 0) {
      const sentinel = await rerunLocal({ query: '__mangaverse_client_filter_nomatch_9f2a__' });
      if (sentinel.ok && normalizeResult(sentinel.value).items.length > 0) {
        report(
          'error',
          'Client-side search filter returned results for a non-matching query instead of filtering the catalog.',
          { field: 'clientFilter' },
        );
      }
      const queryText = typeof params['query'] === 'string' ? params['query'].trim() : '';
      if (queryText.length > 0) {
        const unfiltered = await rerunLocal({ query: '', limit: RECIPE_LIMITS.pageLimit });
        if (unfiltered.ok) {
          const unfilteredItems = normalizeResult(unfiltered.value).items;
          const unfilteredHasMore =
            isRecord(unfiltered.value) && unfiltered.value['hasMore'] === true;
          if (
            unfilteredItems.length > 1 &&
            !unfilteredHasMore &&
            items.length >= unfilteredItems.length
          ) {
            report(
              'warning',
              `Search query "${queryText}" matched every title in the catalog (${items.length} of ${unfilteredItems.length}); pass --query with a more specific title to verify filtering.`,
              { field: 'clientFilter' },
            );
          }
        }
      }
    }
    for (const field of optional) {
      // `altTitles` is indexed for `clientFilter` matching and omitted from ProviderSearchResultItem.
      if (field === 'altTitles' || map[field] === undefined) continue;
      const missing = items.filter((item) => !isRecord(item) || item[field] === undefined).length;
      reportMissing(field, missing, items.length);
    }
    return {
      operation,
      ok: problems.every((problem) => problem.severity !== 'error'),
      count: items.length,
      results: items.slice(0, options.sampleSize ?? SAMPLE_SIZE),
      ...(incomplete !== undefined ? { incomplete } : {}),
      problems,
    };
  };

  const finish = (skipped: readonly RecipeOperationName[]): RecipeTestReport => {
    const errors = operations
      .flatMap((operation) => operation.problems)
      .filter((problem) => problem.severity === 'error');
    return {
      outcome:
        errors.length === 0
          ? 'pass'
          : errors.some((problem) => problem.cause === 'recipe')
            ? 'recipe-problem'
            : 'site-unreachable',
      requests,
      operations,
      skipped,
    };
  };
  const record = (report: RecipeTestOperationReport): void => {
    operations.push(report);
    options.onOperation?.(report);
  };

  const planned = planOperations(recipe, options.operation);
  if (!planned.ok) {
    const operation = options.operation ?? 'search';
    const { code, message } = planned.error;
    record({
      operation,
      ok: false,
      count: 0,
      results: [],
      problems: [{ operation, severity: 'error', cause: 'recipe', code, message }],
    });
    return finish([]);
  }

  const defaultGenreValue = (): string | undefined => {
    if (recipe.schemaVersion !== 2) return undefined;
    const sectionGenre = recipe.sections?.genres?.items[0]?.genre;
    if (sectionGenre !== undefined) return sectionGenre;
    const genreParam = recipe.operations.browseGenre?.request?.params['genre'];
    if (typeof genreParam?.default === 'string') return genreParam.default;
    const firstEnum = genreParam?.enum?.[0];
    if (typeof firstEnum === 'string') return firstEnum;
    return options.query;
  };

  let mangaId: string | undefined;
  let chapterId: string | undefined;
  for (const [index, operation] of planned.value.entries()) {
    const finder = isRecipeSearchShapedOperation(operation);
    const query = options.query ?? RECIPE_TEST_DEFAULT_QUERY;
    const genre = operation === 'browseGenre' ? defaultGenreValue() : undefined;
    const params = finder
      ? operation === 'search' &&
        (declaresParam(recipe, operation, 'query') || hasClientFilterSearch(recipe))
        ? { query }
        : operation === 'browseGenre' && genre !== undefined
          ? { genre }
          : {}
      : operation === 'pages'
        ? declaresParam(recipe, operation, 'mangaId')
          ? { mangaId, chapterId }
          : { chapterId }
        : { mangaId };
    // Each step needs the result of the one before it.
    // oxlint-disable-next-line eslint/no-await-in-loop
    const report = await runOperation(operation, params);
    record(report);
    if (finder) mangaId = textField(report.results[0], 'providerMangaId');
    if (operation === 'chapters') chapterId = textField(report.results[0], 'id');
    const unreachable = report.problems.some(
      (problem) => problem.severity === 'error' && problem.cause === 'site',
    );
    const blocked =
      (finder && mangaId === undefined) || (operation === 'chapters' && chapterId === undefined);
    if (unreachable || blocked) return finish(planned.value.slice(index + 1));
  }
  return finish([]);
}
