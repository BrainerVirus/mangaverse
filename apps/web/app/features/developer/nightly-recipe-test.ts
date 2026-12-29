import type { RecipeInstallReview, RecipeRunEvent, RecipeWorkerFactory } from '@app/extensions';
import {
  isRecipeBrowseOperation,
  isRecipeSearchShapedOperation,
  RECIPE_ERROR_CODES,
  recipeError,
  recipeOperationSteps,
  type Recipe,
  type RecipeOperationName,
  type RecipeRuntimeResultMap,
  type RequestGate,
} from '@app/extensions-sdk';
import {
  fetchThroughGateway,
  platformGatewayRefused,
  platformIoFailed,
  type WebGatewayConfig,
} from '@app/platform';
import {
  createAppError,
  err,
  isPlainObject,
  ok,
  type AppError,
  type AppResult,
  type ContentSelection,
} from '@app/shared';

import { readGatewayConfig } from '@/lib/gateway-routing.js';
import { gateFor, loadRecipeRuntimeHostModule } from '@/lib/provider-registry.js';
import { recordRecipeEvent } from '@/lib/recipe-request-log.js';
import { createModuleRecipeWorker } from '@/lib/recipe-worker/module-worker.js';

/** Default query prefilled for live search tests (matches `scripts/recipe-test.mjs`). */
export const NIGHTLY_TEST_DEFAULT_QUERY = 'one';

/** Stable display and fallback order for testable recipe operations. */
const OPERATION_ORDER: readonly RecipeOperationName[] = [
  'search',
  'browseLatest',
  'browsePopular',
  'browseTrending',
  'browseRecent',
  'browseTopRated',
  'browseFinished',
  'browseGenre',
  'detail',
  'chapters',
  'pages',
];

const PREVIEW_LIMIT = 3;
const PREVIEW_TEXT_LIMIT = 80;

/**
 * Gateway-owned JSON refusal error codes (matching `packages/platform/src/web.ts`
 * plus request-validation / auth refusals). Upstream HTTP errors from the target
 * site do not carry these gateway payloads and stay ordinary HTTP responses.
 */
const GATEWAY_REFUSAL_ERRORS = new Set<string>([
  'bad_url',
  'blocked_address',
  'method_not_allowed',
  'content_type_not_allowed',
  'body_too_large',
  'unauthenticated',
  'not_invited',
  'session_revoked',
  'auth_unavailable',
  'not_configured',
  'plan_required',
  'plan_not_found',
  'plan_mismatch',
  'plan_verification_failed',
  'policy_unavailable',
  'route_disabled',
  'plan_denied',
  'not_available',
  'gateway_disabled',
  'gateway_unavailable',
  'limiter_unavailable',
  'budget_reached',
  'rate_limited',
]);

type GatewayTokenSource = (options?: {
  readonly refusedToken?: string;
}) => string | undefined | Promise<string | undefined>;

interface GatewayRefusalFields {
  readonly source?: string;
  readonly scope?: string;
  readonly host?: string;
  readonly endpoint?: string;
  readonly retryAfterMs?: number;
  readonly retryAfterSeconds?: number;
}

export interface NightlyRecipeTestInput {
  readonly review: RecipeInstallReview;
  readonly operation: RecipeOperationName;
  readonly query?: string;
  readonly genre?: string;
  readonly mangaId?: string;
  readonly chapterId?: string;
  readonly signal?: AbortSignal;
}

export interface NightlyRecipeTestOutcome {
  readonly operation: RecipeOperationName;
  readonly count: number;
  readonly previews: readonly string[];
}

export interface NightlyRecipeTestDeps {
  readonly readGatewayConfig?: () => WebGatewayConfig | null;
  readonly fetchThroughGateway?: typeof fetchThroughGateway;
  readonly fetchImpl?: typeof fetch;
  readonly loadRuntimeHost?: () => Promise<
    Pick<
      Awaited<ReturnType<typeof loadRecipeRuntimeHostModule>>,
      'RECIPE_DEFAULT_RATE_LIMIT_RPM' | 'createRecipeRuntimeHost'
    >
  >;
  readonly createWorker?: RecipeWorkerFactory;
  readonly gateFor?: (providerId: string, defaultRequestsPerMinute: number) => RequestGate;
  readonly onEvent?: (event: RecipeRunEvent) => void;
}

/** Operations declared in both `review.capabilities` and `review.recipe.operations`. */
export function declaredRecipeOperations(
  review: Pick<RecipeInstallReview, 'capabilities' | 'recipe'>,
): readonly RecipeOperationName[] {
  const operations: Readonly<Record<string, unknown>> = review.recipe.operations;
  return OPERATION_ORDER.filter(
    (operation) => review.capabilities.includes(operation) && operations[operation] !== undefined,
  );
}

/** Picks the best default operation: search, then browseLatest, then browsePopular, else first. */
export function defaultRecipeTestOperation(
  operations: readonly RecipeOperationName[],
): RecipeOperationName | null {
  for (const preferred of ['search', 'browseLatest', 'browsePopular'] as const) {
    if (operations.includes(preferred)) return preferred;
  }
  return operations[0] ?? null;
}

/** Whether any request step of `operation` declares parameter `name`. */
export function recipeOperationDeclaresParam(
  recipe: Recipe,
  operation: RecipeOperationName,
  name: string,
): boolean {
  if (recipe.schemaVersion === 2) {
    const entry = recipe.operations[operation];
    if (entry === undefined) return false;
    return recipeOperationSteps(entry).some((step) => name in step.request.params);
  }
  const operations = recipe.operations as Readonly<
    Record<
      string,
      { readonly request?: { readonly params?: Readonly<Record<string, unknown>> } } | undefined
    >
  >;
  const params = operations[operation]?.request?.params;
  return params !== undefined && name in params;
}

function selectionFor(
  recipe: Recipe,
  operation: RecipeOperationName,
): ContentSelection | undefined {
  if (recipe.schemaVersion !== 2) return undefined;
  const entry = recipe.operations[operation];
  if (entry === undefined) return undefined;
  const needsOne = recipeOperationSteps(entry).some((step) => step.language?.mode === 'one');
  const language = recipe.languages[0];
  return needsOne && language !== undefined ? { kind: 'only', tags: [language] } : undefined;
}

function defaultGenreFor(recipe: Recipe): string {
  if (recipe.schemaVersion !== 2) return '';
  const fromSections = recipe.sections?.genres?.items[0]?.genre;
  if (fromSections !== undefined) return fromSections;
  const genreParam = recipe.operations.browseGenre?.request?.params['genre'];
  if (typeof genreParam?.default === 'string') return genreParam.default;
  const firstEnum = genreParam?.enum?.[0];
  return typeof firstEnum === 'string' ? firstEnum : '';
}

function buildOperationParams(
  recipe: Recipe,
  operation: RecipeOperationName,
  input: Pick<NightlyRecipeTestInput, 'query' | 'genre' | 'mangaId' | 'chapterId'>,
): AppResult<Readonly<Record<string, unknown>>> {
  if (operation === 'search') {
    const query = (input.query ?? NIGHTLY_TEST_DEFAULT_QUERY).trim();
    return ok({
      ...(recipeOperationDeclaresParam(recipe, 'search', 'query') ? { query } : {}),
      ...(recipeOperationDeclaresParam(recipe, 'search', 'page') ? { page: 1 } : {}),
    });
  }
  if (operation === 'browseGenre') {
    const genre = (input.genre ?? '').trim() || defaultGenreFor(recipe);
    if (genre.length === 0) {
      return err(
        createAppError({
          code: 'developer.recipe_test.input_required',
          message: 'Enter a genre parameter to test this operation.',
          retryable: false,
        }),
      );
    }
    return ok({
      genre,
      ...(recipeOperationDeclaresParam(recipe, 'browseGenre', 'page') ? { page: 1 } : {}),
    });
  }
  if (isRecipeBrowseOperation(operation)) {
    return ok({
      ...(recipeOperationDeclaresParam(recipe, operation, 'page') ? { page: 1 } : {}),
    });
  }
  if (operation === 'detail' || operation === 'chapters') {
    const mangaId = (input.mangaId ?? '').trim();
    if (mangaId.length === 0) {
      return err(
        createAppError({
          code: 'developer.recipe_test.input_required',
          message: 'Enter a manga ID to test this operation.',
          retryable: false,
        }),
      );
    }
    return ok({
      mangaId,
      ...(operation === 'chapters' && recipeOperationDeclaresParam(recipe, 'chapters', 'page')
        ? { page: 1 }
        : {}),
    });
  }
  const chapterId = (input.chapterId ?? '').trim();
  if (chapterId.length === 0) {
    return err(
      createAppError({
        code: 'developer.recipe_test.input_required',
        message: 'Enter a chapter ID to test this operation.',
        retryable: false,
      }),
    );
  }
  if (recipeOperationDeclaresParam(recipe, 'pages', 'mangaId')) {
    const mangaId = (input.mangaId ?? '').trim();
    if (mangaId.length === 0) {
      return err(
        createAppError({
          code: 'developer.recipe_test.input_required',
          message: 'Enter a manga ID to test this operation.',
          retryable: false,
        }),
      );
    }
    return ok({ mangaId, chapterId });
  }
  return ok({ chapterId });
}

function boundedField(value: unknown, maxLength: number, allowSlash: boolean): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return undefined;
  const forbidden = allowSlash ? /[\s@]/ : /[\s/@:]/;
  if (forbidden.test(trimmed)) return undefined;
  return trimmed;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function retryAfterHeaderMs(headers: Headers | undefined, nowMs = Date.now()): number | undefined {
  const raw = headers?.get('retry-after')?.trim();
  if (raw === undefined || raw.length === 0) return undefined;
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const dateMs = Date.parse(raw);
  if (Number.isNaN(dateMs)) return undefined;
  return Math.max(0, dateMs - nowMs);
}

function refusalFieldsFrom(
  parsed: Readonly<Record<string, unknown>>,
  headers: Headers | undefined,
): GatewayRefusalFields {
  const source = boundedField(parsed['source'], 64, false);
  const scope = boundedField(parsed['scope'], 64, false);
  const host = boundedField(parsed['host'], 253, false);
  const endpoint = boundedField(parsed['endpoint'], 128, true);
  const bodyMs = nonNegativeNumber(parsed['retryAfterMs']);
  const bodySeconds = nonNegativeNumber(parsed['retryAfterSeconds']);
  const headerMs = retryAfterHeaderMs(headers);
  const candidates = [
    ...(bodyMs !== undefined ? [bodyMs] : []),
    ...(bodySeconds !== undefined ? [bodySeconds * 1000] : []),
    ...(headerMs !== undefined ? [headerMs] : []),
  ];
  const retryAfterMs = candidates.length > 0 ? Math.round(Math.max(...candidates)) : undefined;
  const retryAfterSeconds =
    retryAfterMs !== undefined
      ? Math.ceil(retryAfterMs / 1000)
      : bodySeconds !== undefined
        ? bodySeconds
        : undefined;
  return {
    ...(source !== undefined ? { source } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

function isSharedGatewayScope(scope: string | undefined): boolean {
  return (
    scope === 'host_rate' ||
    scope === 'endpoint_parked' ||
    scope === 'upstream' ||
    scope === 'budget'
  );
}

function gatewayRefusalMessage(
  providerId: string,
  error: string,
  fields: GatewayRefusalFields = {},
): string {
  if (error === 'rate_limited' || error === 'budget_reached') {
    const seconds = fields.retryAfterSeconds;
    const wait = seconds !== undefined ? `Try again in ${seconds}s.` : 'Try again later.';
    if (isSharedGatewayScope(fields.scope) || error === 'budget_reached') {
      return seconds !== undefined
        ? `The nightly gateway is at its limit right now. ${wait}`
        : 'The nightly gateway is busy or at its limit. Try again later.';
    }
    if (fields.scope === 'user_rate' || fields.scope === 'user_daily') {
      return `Your nightly gateway allowance is used up. ${wait}`;
    }
    return `The nightly gateway is busy or at its limit. ${wait}`;
  }
  if (
    error === 'gateway_unavailable' ||
    error === 'gateway_disabled' ||
    error === 'limiter_unavailable' ||
    error === 'policy_unavailable' ||
    error === 'auth_unavailable' ||
    error === 'not_configured'
  ) {
    return 'The nightly gateway is unavailable. Try again later.';
  }
  if (error === 'unauthenticated') {
    return 'Sign in to test live requests through the nightly gateway.';
  }
  if (error === 'not_invited' || error === 'session_revoked') {
    return 'This account is not active for the nightly gateway.';
  }
  if (
    error === 'plan_not_found' ||
    error === 'plan_required' ||
    error === 'plan_mismatch' ||
    error === 'plan_verification_failed'
  ) {
    return `The nightly gateway has no active reviewed plan for "${providerId}" (${error}).`;
  }
  if (error === 'plan_denied' || error === 'route_disabled' || error === 'not_available') {
    return `This site or route is not allowed on the nightly gateway (${error}).`;
  }
  return `The nightly gateway refused this request (${error}).`;
}

function gatewaySessionExpired(): AppError {
  return createAppError({
    code: 'platform.session-expired',
    message: 'Your session expired. Sign in again to test through the nightly gateway.',
    retryable: false,
  });
}

async function gatewayRefusalFromResponse(
  providerId: string,
  status: number,
  bodyText: string,
  headers?: Headers,
): Promise<AppError | undefined> {
  if (status < 400) return undefined;
  const parsed = await Promise.resolve()
    .then(() => JSON.parse(bodyText) as unknown)
    .catch(() => undefined);
  if (!isPlainObject(parsed)) return undefined;
  const error = parsed['error'];
  if (typeof error !== 'string' || !GATEWAY_REFUSAL_ERRORS.has(error)) return undefined;
  const fields = refusalFieldsFrom(parsed, headers);
  return platformGatewayRefused(gatewayRefusalMessage(providerId, error, fields), {
    status,
    gatewayError: error,
    ...fields,
  });
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function abortFailure(signal: AbortSignal): unknown {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('The operation was aborted.', 'AbortError');
}

function cancelledFailure(): AppError {
  return recipeError(RECIPE_ERROR_CODES.rpcCancelled, 'The live test was cancelled.', {
    retryable: false,
  });
}

function previewLabel(item: unknown): string | undefined {
  if (!isPlainObject(item)) return undefined;
  const direct = item['title'];
  if (typeof direct === 'string' && direct.trim().length > 0) {
    return direct.trim().slice(0, PREVIEW_TEXT_LIMIT);
  }
  const titles = item['titles'];
  if (Array.isArray(titles)) {
    const first = titles[0];
    if (
      isPlainObject(first) &&
      typeof first['value'] === 'string' &&
      first['value'].trim() !== ''
    ) {
      return first['value'].trim().slice(0, PREVIEW_TEXT_LIMIT);
    }
  }
  const chapterNumber = item['chapterNumber'];
  if (typeof chapterNumber === 'string' && chapterNumber.trim().length > 0) {
    return `Chapter ${chapterNumber.trim()}`.slice(0, PREVIEW_TEXT_LIMIT);
  }
  const imageUrl = item['imageUrl'];
  if (typeof imageUrl === 'string' && imageUrl.trim().length > 0) {
    return imageUrl.trim().slice(0, PREVIEW_TEXT_LIMIT);
  }
  const id = item['providerMangaId'] ?? item['id'];
  if (typeof id === 'string' && id.trim().length > 0) {
    return id.trim().slice(0, PREVIEW_TEXT_LIMIT);
  }
  return undefined;
}

function extractItems(value: unknown): readonly unknown[] {
  if (Array.isArray(value)) return value;
  if (isPlainObject(value) && Array.isArray(value['items'])) return value['items'];
  return [];
}

function summarizeOperationResult<K extends RecipeOperationName>(
  operation: K,
  value: RecipeRuntimeResultMap[K],
): NightlyRecipeTestOutcome {
  if (isRecipeSearchShapedOperation(operation)) {
    const items = extractItems(value);
    return {
      operation,
      count: items.length,
      previews: items
        .slice(0, PREVIEW_LIMIT)
        .map(previewLabel)
        .filter((label): label is string => label !== undefined),
    };
  }
  if (operation === 'detail') {
    const label = previewLabel(value);
    return {
      operation,
      count: 1,
      previews: label === undefined ? [] : [label],
    };
  }
  const items = extractItems(value);
  return {
    operation,
    count: items.length,
    previews: items
      .slice(0, PREVIEW_LIMIT)
      .map(previewLabel)
      .filter((label): label is string => label !== undefined),
  };
}

function readRequestedOperation(init: RequestInit | undefined): string | undefined {
  if (init === undefined || !('operation' in init)) return undefined;
  const candidate = Reflect.get(init, 'operation');
  return typeof candidate === 'string' ? candidate : undefined;
}

function readContentTypeHeader(headers: HeadersInit | undefined): string | undefined {
  if (headers === undefined) return undefined;
  const value = new Headers(headers).get('content-type')?.trim();
  return value !== undefined && value.length > 0 ? value : undefined;
}

/**
 * Runs a single validated recipe operation against the configured nightly web gateway
 * inside an ephemeral worker host. Always fails closed: never falls back to direct
 * browser `fetch`, refuses methods outside GET/POST and invalid bodies, refreshes once
 * on 401, maps gateway JSON refusals into typed `AppError`s, records events into the
 * developer request log, and disposes the worker host on completion or failure.
 */
export async function runNightlyGatewayRecipeTest(
  input: NightlyRecipeTestInput,
  deps: NightlyRecipeTestDeps = {},
): Promise<AppResult<NightlyRecipeTestOutcome>> {
  const { review, operation, signal } = input;
  if (isAborted(signal)) return err(cancelledFailure());

  const available = declaredRecipeOperations(review);
  if (!available.includes(operation)) {
    return err(
      recipeError(
        RECIPE_ERROR_CODES.operationUnsupported,
        `This recipe does not declare the ${operation} operation.`,
        { operation },
      ),
    );
  }

  const paramsResult = buildOperationParams(review.recipe, operation, input);
  if (!paramsResult.ok) return paramsResult;

  const config = (deps.readGatewayConfig ?? readGatewayConfig)();
  if (config === null) {
    return err(
      platformGatewayRefused('No web gateway is configured for this build.', {
        gatewayError: 'not_configured',
      }),
    );
  }

  const tokenSource: GatewayTokenSource = config.getAccessToken;
  const initialToken = await Promise.resolve()
    .then(() => tokenSource())
    .catch(() => undefined);
  if (isAborted(signal)) return err(cancelledFailure());
  if (initialToken === undefined || initialToken.length === 0) {
    return err(
      platformGatewayRefused('Sign in to test live requests through the nightly gateway.', {
        gatewayError: 'signed_out',
      }),
    );
  }

  const runtimeModule = await (deps.loadRuntimeHost ?? loadRecipeRuntimeHostModule)();
  if (isAborted(signal)) return err(cancelledFailure());

  const sendGateway = deps.fetchThroughGateway ?? fetchThroughGateway;
  let currentToken = initialToken;
  let lastGatewayError: AppError | undefined;

  const gatewayFetchFor = (
    onFinalUrl: (url: string) => void,
  ): ((requestInput: RequestInfo | URL, init?: RequestInit) => Promise<Response>) => {
    return async (requestInput: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (init?.signal?.aborted === true) throw abortFailure(init.signal);
      const method = init?.method?.toUpperCase() ?? 'GET';
      const rawBody = init?.body;
      if (method !== 'GET' && method !== 'POST') {
        const refusal = platformGatewayRefused(
          'Live web tests only support GET and POST requests.',
          {
            status: 405,
            gatewayError: 'method_not_allowed',
          },
        );
        lastGatewayError = refusal;
        throw refusal;
      }
      if (method === 'GET' && rawBody !== undefined && rawBody !== null) {
        const refusal = platformGatewayRefused('Live web GET requests cannot carry a body.', {
          status: 405,
          gatewayError: 'method_not_allowed',
        });
        lastGatewayError = refusal;
        throw refusal;
      }
      if (rawBody !== undefined && rawBody !== null && typeof rawBody !== 'string') {
        const refusal = platformGatewayRefused(
          'Live web POST requests only support string bodies.',
          {
            status: 405,
            gatewayError: 'method_not_allowed',
          },
        );
        lastGatewayError = refusal;
        throw refusal;
      }

      const targetUrl =
        typeof requestInput === 'string'
          ? requestInput
          : requestInput instanceof URL
            ? requestInput.toString()
            : requestInput.url;
      const gatewayOperation = readRequestedOperation(init) ?? operation;
      const body = method === 'POST' && typeof rawBody === 'string' ? rawBody : undefined;
      const contentType = method === 'POST' ? readContentTypeHeader(init?.headers) : undefined;

      const send = (accessToken: string): Promise<Response> =>
        sendGateway(config, {
          providerId: review.providerId,
          operation: gatewayOperation,
          targetUrl,
          ...(method === 'POST' ? { method: 'POST' as const } : {}),
          ...(body !== undefined ? { body } : {}),
          ...(contentType !== undefined ? { contentType } : {}),
          accessToken,
          ...(init?.signal !== undefined ? { signal: init.signal } : {}),
          ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
        }).catch((cause: unknown) => {
          if (init?.signal?.aborted === true) throw abortFailure(init.signal);
          const failure = platformIoFailed('Could not reach the nightly gateway.', cause);
          lastGatewayError = failure;
          throw failure;
        });

      let response = await send(currentToken);
      if (response.status === 401) {
        if (response.body !== null) await response.body.cancel().catch(() => undefined);
        const replacement = await Promise.resolve()
          .then(() => tokenSource({ refusedToken: currentToken }))
          .catch(() => undefined);
        if (replacement === undefined || replacement.length === 0 || replacement === currentToken) {
          const expired = gatewaySessionExpired();
          lastGatewayError = expired;
          throw expired;
        }
        currentToken = replacement;
        response = await send(replacement);
        if (response.status === 401) {
          if (response.body !== null) await response.body.cancel().catch(() => undefined);
          const expired = gatewaySessionExpired();
          lastGatewayError = expired;
          throw expired;
        }
      }

      if (response.status >= 400) {
        const bodyText = await response.text();
        const refusal = await gatewayRefusalFromResponse(
          review.providerId,
          response.status,
          bodyText,
          response.headers,
        );
        if (refusal !== undefined) {
          lastGatewayError = refusal;
          throw refusal;
        }
        onFinalUrl(targetUrl);
        return new Response(bodyText, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }

      onFinalUrl(targetUrl);
      return response;
    };
  };

  const host = runtimeModule.createRecipeRuntimeHost({
    createWorker: deps.createWorker ?? createModuleRecipeWorker,
    fetchFor: (_providerId, onFinalUrl) => gatewayFetchFor(onFinalUrl),
    gateFor: (providerId) =>
      (deps.gateFor ?? gateFor)(providerId, runtimeModule.RECIPE_DEFAULT_RATE_LIMIT_RPM),
    surface: 'web',
    onEvent: deps.onEvent ?? recordRecipeEvent,
  });

  const contentSelection = selectionFor(review.recipe, operation);
  const runtime = host.runtimeFor({
    providerId: review.providerId,
    digest: review.checksum,
    recipe: review.recipe,
    revision: 1,
  });

  return runtime
    .run(operation, paramsResult.value, {
      ...(signal !== undefined ? { signal } : {}),
      ...(contentSelection !== undefined ? { contentSelection } : {}),
    })
    .then(
      (result): AppResult<NightlyRecipeTestOutcome> => {
        if (!result.ok) {
          if (
            lastGatewayError !== undefined &&
            result.error.code === RECIPE_ERROR_CODES.transportFailed
          ) {
            return err(lastGatewayError);
          }
          return err(result.error);
        }
        return ok(summarizeOperationResult(operation, result.value));
      },
      (error: unknown): AppResult<NightlyRecipeTestOutcome> => {
        if (lastGatewayError !== undefined) return err(lastGatewayError);
        return err(
          createAppError({
            code: 'platform.unexpected',
            message: error instanceof Error ? error.message : 'Live gateway test failed.',
            cause: error,
          }),
        );
      },
    )
    .finally(() => {
      host.dispose();
    });
}
