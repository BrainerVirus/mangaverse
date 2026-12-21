import type { AppError, AppResult, ContentSelection } from '@app/shared';
import { createAppError, err, normalizeLanguageTag, ok, parseContentSelection } from '@app/shared';

import {
  isRecipeSearchShapedOperation,
  RECIPE_ALLOWED_HEADERS,
  RECIPE_CHAPTER_FEED_REASONS,
  RECIPE_LIMITS,
  RECIPE_MAX_TIMEOUT_MS,
  RECIPE_OPERATIONS,
  RECIPE_REQUEST_METHODS,
  RECIPE_RPC_VERSION,
  type RecipeOperationName,
  type RecipeRequestMethod,
} from './constants.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import { utf8ByteLength } from './json.js';
import { parseRecipeIntentUrl } from './request-url.js';

/**
 * The versioned recipe worker RPC (S7, proposal §4 RPC and §A.5 T3).
 *
 * One job is one operation call: the host creates the job id, instance
 * generation, provider id, recipe digest and operation, and the worker may only
 * act inside that tuple. The worker cannot name another installation, and the
 * host re-validates every request before I/O. Messages are plain JSON and are
 * validated in both directions; an unknown version, a late reply or a tuple that
 * does not match fails closed.
 *
 * The worker is a trusted, app-owned interpreter, not a sandbox for downloaded
 * code (proposal §4 "Isolation"). It never receives credentials, a database
 * handle, an AbortSignal, raw headers or the page's `fetch`.
 */

export const RECIPE_RPC_KINDS = [
  'hello',
  'load',
  'loaded',
  'run',
  'request',
  'response',
  'result',
  'cancel',
  'error',
  'dispose',
] as const;
export type RecipeRpcKind = (typeof RECIPE_RPC_KINDS)[number];

/** Hard limits for one RPC message. They bound both directions of the channel. */
export const RECIPE_RPC_LIMITS = {
  /** Largest serialized message either side may send (fits a 4 MiB response plus envelope). */
  messageBytes: 5 * 1024 * 1024,
  /** Largest `run` params object. */
  paramsBytes: 16 * 1024,
  /** Most requests one job may make. v1 recipes make one; a v2 feed may page. */
  requestsPerJob: 20,
  /** Most response bytes one job may receive across all its requests. */
  responseBytesPerJob: 16 * 1024 * 1024,
  /** Most request headers one `request` message may carry. */
  requestHeaders: RECIPE_ALLOWED_HEADERS.length,
  /** Longest error text forwarded to the other side. */
  errorMessageLength: 300,
  /** Longest error detail string. */
  errorDetailLength: 200,
  /** Most error detail entries. */
  errorDetails: 16,
  /** Longest job, generation, provider and request id. */
  idLength: 96,
} as const;

export type RecipeRpcCancelReason = 'user' | 'timeout' | 'stale';

export interface RecipeRpcSafeError {
  readonly code: string;
  readonly message: string;
  readonly retryable?: boolean;
  readonly details?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface RecipeRpcHello {
  readonly rpcVersion: number;
  readonly kind: 'hello';
  readonly engineVersion: string;
  readonly workerBuild: string;
}

export interface RecipeRpcJobFields {
  readonly jobId: string;
  readonly instanceGeneration: number;
  readonly providerId: string;
  readonly recipeDigest: string;
  readonly operation: RecipeOperationName;
}

export interface RecipeRpcRequestPayload {
  readonly requestId: string;
  readonly url: string;
  readonly method: RecipeRequestMethod;
  /** Reviewed request-step index for an explicit multi-step operation (absent = step 0). */
  readonly stepIndex?: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** Declared POST body bytes; only the host decides content type and grants it. */
  readonly body?: string;
  readonly timeoutMs: number;
}

export type RecipeRpcTransportOutcome =
  | {
      readonly ok: true;
      readonly status: number;
      readonly bodyText: string;
    }
  | { readonly ok: false; readonly error: RecipeRpcSafeError };

export type RecipeRpcRunOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: RecipeRpcSafeError };

export type RecipeRpcJobMessage =
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'load';
      readonly payload: { readonly recipe: unknown; readonly engineVersion: string };
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'loaded';
      readonly payload: { readonly engineVersion: string };
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'run';
      readonly payload: {
        readonly params: Readonly<Record<string, unknown>>;
        /** The resolved atomic content choice, only for a v2 document. */
        readonly contentSelection?: ContentSelection;
        /** Opaque v2 chapter continuation from an incomplete feed pass. */
        readonly continuation?: string;
      };
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'request';
      readonly payload: RecipeRpcRequestPayload;
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'response';
      readonly payload: { readonly requestId: string; readonly outcome: RecipeRpcTransportOutcome };
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'result';
      readonly payload: { readonly outcome: RecipeRpcRunOutcome };
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'cancel';
      readonly payload: { readonly reason: RecipeRpcCancelReason };
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'error';
      readonly payload: { readonly error: RecipeRpcSafeError };
    })
  | (RecipeRpcJobFields & {
      readonly rpcVersion: number;
      readonly kind: 'dispose';
      readonly payload: Record<string, never>;
    });

export type RecipeRpcMessage = RecipeRpcHello | RecipeRpcJobMessage;

/** Messages the host sends into a worker. */
export type RecipeRpcHostMessage = Extract<
  RecipeRpcJobMessage,
  { kind: 'load' | 'run' | 'response' | 'cancel' | 'error' | 'dispose' }
>;

/** Messages a worker sends to the host. */
export type RecipeRpcWorkerMessage =
  | RecipeRpcHello
  | Extract<RecipeRpcJobMessage, { kind: 'loaded' | 'request' | 'result' | 'error' }>;

const JOB_FIELD_NAMES = [
  'jobId',
  'instanceGeneration',
  'providerId',
  'recipeDigest',
  'operation',
] as const;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(record: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= RECIPE_RPC_LIMITS.idLength &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}

function isOperation(value: unknown): value is RecipeOperationName {
  return typeof value === 'string' && (RECIPE_OPERATIONS as readonly string[]).includes(value);
}

function isDigest(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 160 &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}

function isProviderId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 64 &&
    /^[a-z0-9][a-z0-9._-]*$/.test(value)
  );
}

function isGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isCancelReason(value: unknown): value is RecipeRpcCancelReason {
  return value === 'user' || value === 'timeout' || value === 'stale';
}

function protocolError(
  message: string,
  details?: Readonly<Record<string, string | number | boolean | null>>,
): AppError {
  return recipeError(RECIPE_ERROR_CODES.rpcProtocol, message, details);
}

function tooLargeError(): AppError {
  return recipeError(
    RECIPE_ERROR_CODES.rpcMessageTooLarge,
    `Recipe runtime message exceeds ${RECIPE_RPC_LIMITS.messageBytes} bytes.`,
    { limit: RECIPE_RPC_LIMITS.messageBytes },
  );
}

function payloadInvalid(message: string, field?: string): AppError {
  return recipeError(
    RECIPE_ERROR_CODES.rpcPayloadInvalid,
    message,
    field === undefined ? undefined : { field },
  );
}

function versionMismatch(value: unknown): AppError {
  return recipeError(
    RECIPE_ERROR_CODES.rpcVersionMismatch,
    `Unsupported recipe runtime version; expected ${RECIPE_RPC_VERSION}.`,
    { expected: RECIPE_RPC_VERSION, received: typeof value === 'number' ? value : 'unknown' },
  );
}

/**
 * A bounded, throw-free JSON size estimate. Structured clone can carry cycles and
 * BigInt; either is invalid on this channel, so they fail closed instead of
 * reaching `JSON.stringify`, which would throw.
 */
function jsonSize(value: unknown, limit: number): number | undefined {
  let total = 0;
  let nodes = 0;
  const seen = new WeakSet();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    if (nodes++ > 100_000) return undefined;
    const current = stack.pop();
    if (current === null) {
      total += 4;
    } else if (typeof current === 'string') {
      total += utf8ByteLength(current) + 2;
    } else if (typeof current === 'number') {
      if (!Number.isFinite(current)) return undefined;
      total += String(current).length;
    } else if (typeof current === 'boolean') {
      total += current ? 4 : 5;
    } else if (typeof current === 'object') {
      if (seen.has(current)) return undefined;
      seen.add(current);
      if (Array.isArray(current)) {
        total += 2;
        for (const item of current) stack.push(item);
      } else {
        total += 2;
        for (const [key, entry] of Object.entries(current)) {
          total += utf8ByteLength(key) + 3;
          stack.push(entry);
        }
      }
    } else {
      return undefined;
    }
    if (total > limit) return total;
  }
  return total;
}

function serializeSize(value: unknown): number | undefined {
  return jsonSize(value, RECIPE_RPC_LIMITS.messageBytes);
}

function withinPayloadLimit(value: unknown, limit: number): boolean {
  const size = jsonSize(value, limit);
  return size !== undefined && size <= limit;
}

/** Keeps only safe, bounded diagnostic fields. Never forwards `cause` or objects. */
export function toRecipeRpcSafeError(error: unknown): RecipeRpcSafeError {
  const source = isRecord(error) ? error : {};
  const rawCode = source['code'];
  const rawMessage = source['message'];
  const code =
    typeof rawCode === 'string' && rawCode.length > 0
      ? rawCode.slice(0, RECIPE_RPC_LIMITS.errorMessageLength)
      : RECIPE_ERROR_CODES.rpcProtocol;
  const message =
    typeof rawMessage === 'string' && rawMessage.length > 0
      ? rawMessage.slice(0, RECIPE_RPC_LIMITS.errorMessageLength)
      : 'The recipe runtime failed.';
  const retryable = source['retryable'] === true;
  const rawDetails = source['details'];
  const details: Record<string, string | number | boolean | null> = {};
  if (isRecord(rawDetails)) {
    for (const [key, value] of Object.entries(rawDetails)) {
      if (Object.keys(details).length >= RECIPE_RPC_LIMITS.errorDetails) break;
      if (key.length === 0 || key.length > 64) continue;
      if (typeof value === 'string') {
        details[key] = value.slice(0, RECIPE_RPC_LIMITS.errorDetailLength);
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        details[key] = value;
      } else if (typeof value === 'boolean' || value === null) {
        details[key] = value;
      }
    }
  }
  return {
    code,
    message,
    ...(retryable ? { retryable: true } : {}),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
}

/** Rebuilds a typed error from a safe payload. The original cause is gone by design. */
export function fromRecipeRpcSafeError(error: RecipeRpcSafeError): AppError {
  return createAppError({
    code: error.code,
    message: error.message,
    ...(error.retryable !== undefined ? { retryable: error.retryable } : {}),
    ...(error.details !== undefined ? { details: error.details } : {}),
  });
}

function parseSafeError(value: unknown): AppResult<RecipeRpcSafeError> {
  if (!isRecord(value)) return err(payloadInvalid('An error payload must be an object.', 'error'));
  const code = value['code'];
  const message = value['message'];
  if (
    typeof code !== 'string' ||
    code.length === 0 ||
    code.length > RECIPE_RPC_LIMITS.errorMessageLength
  ) {
    return err(payloadInvalid('An error payload needs a bounded code.', 'error.code'));
  }
  if (
    typeof message !== 'string' ||
    message.length === 0 ||
    message.length > RECIPE_RPC_LIMITS.errorMessageLength
  ) {
    return err(payloadInvalid('An error payload needs a bounded message.', 'error.message'));
  }
  const retryable = value['retryable'];
  if (retryable !== undefined && typeof retryable !== 'boolean') {
    return err(
      payloadInvalid('An error payload has an invalid retryable flag.', 'error.retryable'),
    );
  }
  const details = value['details'];
  if (details !== undefined) {
    if (!isRecord(details))
      return err(payloadInvalid('Error details must be an object.', 'error.details'));
    const entries = Object.entries(details);
    if (entries.length > RECIPE_RPC_LIMITS.errorDetails) {
      return err(payloadInvalid('Error details are too many.', 'error.details'));
    }
    for (const [key, detail] of entries) {
      if (key.length === 0 || key.length > 64) {
        return err(payloadInvalid('An error detail key is invalid.', 'error.details'));
      }
      if (typeof detail === 'string') {
        if (detail.length > RECIPE_RPC_LIMITS.errorDetailLength) {
          return err(payloadInvalid('An error detail value is too long.', 'error.details'));
        }
      } else if (typeof detail === 'number') {
        if (!Number.isFinite(detail)) {
          return err(payloadInvalid('An error detail number is invalid.', 'error.details'));
        }
      } else if (typeof detail !== 'boolean' && detail !== null) {
        return err(payloadInvalid('An error detail has an unsupported type.', 'error.details'));
      }
    }
  }
  return ok({
    code,
    message,
    ...(typeof retryable === 'boolean' ? { retryable } : {}),
    ...(isRecord(details)
      ? {
          details: Object.fromEntries(
            Object.entries(details).map(([key, detail]) => [
              key,
              typeof detail === 'string'
                ? detail.slice(0, RECIPE_RPC_LIMITS.errorDetailLength)
                : (detail as string | number | boolean | null),
            ]),
          ),
        }
      : {}),
  });
}

function parseHeaders(value: unknown): AppResult<Readonly<Record<string, string>> | undefined> {
  if (value === undefined) return ok(undefined);
  if (!isRecord(value)) return err(payloadInvalid('Request headers must be an object.', 'headers'));
  const entries = Object.entries(value);
  if (entries.length > RECIPE_RPC_LIMITS.requestHeaders) {
    return err(payloadInvalid('Too many request headers.', 'headers'));
  }
  const out: Record<string, string> = {};
  for (const [rawName, rawValue] of entries) {
    const name = rawName.toLowerCase();
    if (!(RECIPE_ALLOWED_HEADERS as readonly string[]).includes(name)) {
      return err(payloadInvalid(`Header "${name}" is not allowed in a recipe request.`, 'headers'));
    }
    if (typeof rawValue !== 'string' || rawValue.length > RECIPE_LIMITS.headerLength) {
      return err(payloadInvalid(`Header "${name}" has an invalid value.`, 'headers'));
    }
    if (Object.prototype.hasOwnProperty.call(out, name)) {
      return err(payloadInvalid(`Header "${name}" appears more than once.`, 'headers'));
    }
    out[name] = rawValue;
  }
  return ok(out);
}

function parseRequestUrl(value: unknown): AppResult<string> {
  if (typeof value !== 'string' || value.length > RECIPE_LIMITS.urlLength) {
    return err(payloadInvalid('A request URL is missing or too long.', 'url'));
  }
  const parsed = parseRecipeIntentUrl(value, RECIPE_ERROR_CODES.rpcPayloadInvalid);
  if (!parsed.ok) return err(parsed.error);
  return ok(value);
}

function parseTimeout(value: unknown): AppResult<number> {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > RECIPE_MAX_TIMEOUT_MS
  ) {
    return err(payloadInvalid('A request timeout is invalid.', 'timeoutMs'));
  }
  return ok(value);
}

function parseRequestPayload(value: unknown): AppResult<RecipeRpcRequestPayload> {
  if (!isRecord(value))
    return err(payloadInvalid('A request payload must be an object.', 'payload'));
  const requestId = value['requestId'];
  const method = value['method'];
  if (!isId(requestId)) return err(payloadInvalid('A request id is invalid.', 'requestId'));
  if (
    typeof method !== 'string' ||
    !(RECIPE_REQUEST_METHODS as readonly string[]).includes(method)
  ) {
    return err(payloadInvalid('A recipe request method is invalid.', 'method'));
  }
  const url = parseRequestUrl(value['url']);
  if (!url.ok) return url;
  const timeoutMs = parseTimeout(value['timeoutMs']);
  if (!timeoutMs.ok) return timeoutMs;
  let stepIndex: number | undefined;
  if (value['stepIndex'] !== undefined) {
    const rawStep = value['stepIndex'];
    if (
      typeof rawStep !== 'number' ||
      !Number.isSafeInteger(rawStep) ||
      rawStep < 0 ||
      rawStep >= RECIPE_LIMITS.steps
    ) {
      return err(payloadInvalid('A request step index is invalid.', 'stepIndex'));
    }
    stepIndex = rawStep;
  }
  const headers = parseHeaders(value['headers']);
  if (!headers.ok) return headers;
  const body = value['body'];
  if (body !== undefined) {
    if (method !== 'POST') {
      return err(payloadInvalid('Only a POST request may carry a body.', 'body'));
    }
    if (typeof body !== 'string' || utf8ByteLength(body) > RECIPE_LIMITS.requestBodyBytes) {
      return err(payloadInvalid('A request body is invalid or too large.', 'body'));
    }
  }
  return ok({
    requestId,
    url: url.value,
    method: method as RecipeRequestMethod,
    timeoutMs: timeoutMs.value,
    ...(stepIndex !== undefined ? { stepIndex } : {}),
    ...(headers.value !== undefined ? { headers: headers.value } : {}),
    ...(typeof body === 'string' ? { body } : {}),
  });
}

function parseTransportOutcome(value: unknown): AppResult<RecipeRpcTransportOutcome> {
  if (!isRecord(value))
    return err(payloadInvalid('A response outcome must be an object.', 'outcome'));
  if (value['ok'] === false) {
    const error = parseSafeError(value['error']);
    if (!error.ok) return error;
    return ok({ ok: false, error: error.value });
  }
  if (value['ok'] !== true)
    return err(payloadInvalid('A response outcome needs ok.', 'outcome.ok'));
  const status = value['status'];
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) {
    return err(payloadInvalid('A response status is invalid.', 'outcome.status'));
  }
  const bodyText = value['bodyText'];
  if (typeof bodyText !== 'string' || utf8ByteLength(bodyText) > RECIPE_LIMITS.responseBytes) {
    return err(payloadInvalid('A response body is invalid or too large.', 'outcome.bodyText'));
  }
  return ok({ ok: true, status, bodyText });
}

function parseRunOutcome(value: unknown): AppResult<RecipeRpcRunOutcome> {
  if (!isRecord(value))
    return err(payloadInvalid('A result outcome must be an object.', 'outcome'));
  if (value['ok'] === false) {
    const error = parseSafeError(value['error']);
    if (!error.ok) return error;
    return ok({ ok: false, error: error.value });
  }
  if (value['ok'] !== true) return err(payloadInvalid('A result outcome needs ok.', 'outcome.ok'));
  if (!withinPayloadLimit(value['value'], RECIPE_RPC_LIMITS.messageBytes)) {
    return err(tooLargeError());
  }
  return ok({ ok: true, value: value['value'] });
}

/**
 * The chapter result carries S8 identity fields. They are optional on the wire
 * (a v1 result has neither), but when present they must be bounded and, for
 * `language`, already canonical: the host never repairs a worker's value.
 */
function validateChapterItems(value: readonly unknown[]): AppResult<void> {
  for (const [index, item] of value.entries()) {
    if (!isRecord(item)) {
      return err(
        payloadInvalid('A chapter result item must be an object.', `value.items[${index}]`),
      );
    }
    const language = item['language'];
    if (language !== undefined) {
      if (typeof language !== 'string' || normalizeLanguageTag(language) !== language) {
        return err(
          payloadInvalid('A chapter language must be a canonical code.', `value.items[${index}]`),
        );
      }
    }
    const releaseId = item['releaseId'];
    if (releaseId !== undefined) {
      if (
        typeof releaseId !== 'string' ||
        releaseId.length === 0 ||
        releaseId.length > RECIPE_LIMITS.releaseIdLength
      ) {
        return err(payloadInvalid('A chapter release id is invalid.', `value.items[${index}]`));
      }
    }
  }
  return ok(undefined);
}

function validateResultShape(operation: RecipeOperationName, value: unknown): AppResult<void> {
  if (isRecipeSearchShapedOperation(operation)) {
    if (!isRecord(value) || !Array.isArray(value['items'])) {
      return err(payloadInvalid(`A ${operation} result needs an items array.`, 'value.items'));
    }
    if (value['items'].length > RECIPE_LIMITS.items) {
      return err(
        recipeError(RECIPE_ERROR_CODES.itemLimit, `A ${operation} result has too many items.`),
      );
    }
    if (value['hasMore'] !== undefined && typeof value['hasMore'] !== 'boolean') {
      return err(payloadInvalid('hasMore must be a boolean.', 'value.hasMore'));
    }
    return ok(undefined);
  }
  if (operation === 'detail') {
    if (!isRecord(value) || typeof value['providerMangaId'] !== 'string') {
      return err(payloadInvalid('A detail result is malformed.', 'value'));
    }
    return ok(undefined);
  }
  if (operation === 'chapters') {
    if (Array.isArray(value)) {
      if (value.length > RECIPE_LIMITS.chaptersItems) {
        return err(
          recipeError(RECIPE_ERROR_CODES.itemLimit, 'A chapters result has too many items.'),
        );
      }
      return validateChapterItems(value);
    }
    if (!isRecord(value)) {
      return err(payloadInvalid('A chapters result must be an array or a paged feed.', 'value'));
    }
    const items = value['items'];
    if (!Array.isArray(items)) {
      return err(payloadInvalid('A paged chapter feed needs an items array.', 'value.items'));
    }
    if (items.length > RECIPE_LIMITS.chapterRows) {
      return err(
        recipeError(RECIPE_ERROR_CODES.itemLimit, 'A paged chapter feed has too many items.'),
      );
    }
    if (typeof value['complete'] !== 'boolean') {
      return err(payloadInvalid('A paged chapter feed needs complete.', 'value.complete'));
    }
    if (value['next'] !== undefined) {
      const next = value['next'];
      if (
        typeof next !== 'string' ||
        next.length === 0 ||
        next.length > RECIPE_LIMITS.continuationLength ||
        !/^[A-Za-z0-9._~%!*'():-]+$/.test(next)
      ) {
        return err(payloadInvalid('A chapter continuation is invalid.', 'value.next'));
      }
    }
    if (value['reason'] !== undefined) {
      if (
        typeof value['reason'] !== 'string' ||
        !(RECIPE_CHAPTER_FEED_REASONS as readonly string[]).includes(value['reason'])
      ) {
        return err(payloadInvalid('A chapter feed reason is invalid.', 'value.reason'));
      }
    }
    if (value['complete'] === true && value['next'] !== undefined) {
      return err(
        payloadInvalid('A complete chapter feed cannot carry a continuation.', 'value.next'),
      );
    }
    return validateChapterItems(items);
  }
  if (!Array.isArray(value)) {
    return err(payloadInvalid(`A ${operation} result must be an array.`, 'value'));
  }
  const maxItems = operation === 'pages' ? RECIPE_LIMITS.pagesItems : RECIPE_LIMITS.items;
  if (value.length > maxItems) {
    return err(
      recipeError(RECIPE_ERROR_CODES.itemLimit, `A ${operation} result has too many items.`),
    );
  }
  return ok(undefined);
}

function parseJobFields(message: Readonly<Record<string, unknown>>): AppResult<RecipeRpcJobFields> {
  for (const field of JOB_FIELD_NAMES) {
    if (!hasOwn(message, field)) {
      return err(protocolError(`A runtime message is missing "${field}".`, { field }));
    }
  }
  const jobId = message['jobId'];
  if (!isId(jobId)) return err(protocolError('A runtime job id is invalid.', { field: 'jobId' }));
  const generation = message['instanceGeneration'];
  if (!isGeneration(generation)) {
    return err(
      protocolError('A runtime instance generation is invalid.', { field: 'instanceGeneration' }),
    );
  }
  const providerId = message['providerId'];
  if (!isProviderId(providerId)) {
    return err(protocolError('A runtime provider id is invalid.', { field: 'providerId' }));
  }
  const digest = message['recipeDigest'];
  if (!isDigest(digest)) {
    return err(protocolError('A runtime recipe digest is invalid.', { field: 'recipeDigest' }));
  }
  const operation = message['operation'];
  if (!isOperation(operation)) {
    return err(protocolError('A runtime operation is invalid.', { field: 'operation' }));
  }
  return ok({
    jobId,
    instanceGeneration: generation,
    providerId,
    recipeDigest: digest,
    operation,
  });
}

function parsePayload(
  kind: RecipeRpcJobMessage['kind'],
  payload: unknown,
  operation: RecipeOperationName,
): AppResult<unknown> {
  if (kind === 'loaded') {
    if (!isRecord(payload))
      return err(payloadInvalid('A loaded payload must be an object.', 'payload'));
    const engineVersion = payload['engineVersion'];
    if (
      typeof engineVersion !== 'string' ||
      engineVersion.length === 0 ||
      engineVersion.length > 32
    ) {
      return err(payloadInvalid('A loaded payload needs an engine version.', 'engineVersion'));
    }
    return ok({ engineVersion });
  }
  if (kind === 'dispose') {
    if (payload !== undefined && !isRecord(payload)) {
      return err(payloadInvalid('The dispose payload must be empty.', 'payload'));
    }
    return ok({});
  }
  if (!isRecord(payload))
    return err(payloadInvalid(`The ${kind} payload must be an object.`, 'payload'));
  if (kind === 'load') {
    const recipe = payload['recipe'];
    if (!isRecord(recipe))
      return err(payloadInvalid('A load payload needs a recipe object.', 'recipe'));
    if (!withinPayloadLimit(recipe, RECIPE_LIMITS.documentBytes + 8 * 1024)) {
      return err(
        recipeError(RECIPE_ERROR_CODES.documentTooLarge, 'The recipe document is too large.'),
      );
    }
    const engineVersion = payload['engineVersion'];
    if (
      typeof engineVersion !== 'string' ||
      engineVersion.length === 0 ||
      engineVersion.length > 32
    ) {
      return err(payloadInvalid('A load payload needs an engine version.', 'engineVersion'));
    }
    return ok({ recipe, engineVersion });
  }
  if (kind === 'run') {
    const params = payload['params'];
    if (!isRecord(params)) return err(payloadInvalid('A run payload needs params.', 'params'));
    if (!withinPayloadLimit(params, RECIPE_RPC_LIMITS.paramsBytes)) {
      return err(payloadInvalid('Run params are too large.', 'params'));
    }
    let contentSelection: ContentSelection | undefined;
    if (payload['contentSelection'] !== undefined) {
      const parsed = parseContentSelection(payload['contentSelection']);
      if (parsed === undefined) {
        return err(payloadInvalid('A run content selection is invalid.', 'contentSelection'));
      }
      contentSelection = parsed;
    }
    let continuation: string | undefined;
    if (payload['continuation'] !== undefined) {
      const value = payload['continuation'];
      if (
        typeof value !== 'string' ||
        value.length === 0 ||
        value.length > RECIPE_LIMITS.continuationLength ||
        !/^[A-Za-z0-9._~%!*'():-]+$/.test(value)
      ) {
        return err(payloadInvalid('A chapter continuation is invalid.', 'continuation'));
      }
      continuation = value;
    }
    return ok({
      params,
      ...(contentSelection !== undefined ? { contentSelection } : {}),
      ...(continuation !== undefined ? { continuation } : {}),
    });
  }
  if (kind === 'request') {
    const request = parseRequestPayload(payload);
    if (!request.ok) return request;
    return ok(request.value);
  }
  if (kind === 'response') {
    const requestId = payload['requestId'];
    if (!isId(requestId))
      return err(payloadInvalid('A response request id is invalid.', 'requestId'));
    const outcome = parseTransportOutcome(payload['outcome']);
    if (!outcome.ok) return outcome;
    return ok({ requestId, outcome: outcome.value });
  }
  if (kind === 'result') {
    const outcome = parseRunOutcome(payload['outcome']);
    if (!outcome.ok) return outcome;
    if (outcome.value.ok) {
      const shape = validateResultShape(operation, outcome.value.value);
      if (!shape.ok) return shape;
    }
    return ok({ outcome: outcome.value });
  }
  if (kind === 'cancel') {
    const reason = payload['reason'];
    if (!isCancelReason(reason))
      return err(payloadInvalid('A cancel reason is invalid.', 'reason'));
    return ok({ reason });
  }
  const error = parseSafeError(payload['error']);
  if (!error.ok) return error;
  return ok({ error: error.value });
}

function buildJobMessage(
  kind: RecipeRpcJobMessage['kind'],
  fields: RecipeRpcJobFields,
  payload: unknown,
): RecipeRpcJobMessage {
  // The caller has just produced the typed payload from this module's own
  // builder or the validator above.
  return {
    rpcVersion: RECIPE_RPC_VERSION,
    ...fields,
    kind,
    payload,
  } as RecipeRpcJobMessage;
}

/** Validates one untrusted value from either side of the worker channel. */
export function parseRecipeRpcMessage(input: unknown): AppResult<RecipeRpcMessage> {
  const size = serializeSize(input);
  if (size === undefined) return err(protocolError('A runtime message is not JSON.'));
  if (size > RECIPE_RPC_LIMITS.messageBytes) return err(tooLargeError());
  if (!isRecord(input)) return err(protocolError('A runtime message must be an object.'));
  if (input['rpcVersion'] !== RECIPE_RPC_VERSION) return err(versionMismatch(input['rpcVersion']));
  const kind = input['kind'];
  if (typeof kind !== 'string' || !(RECIPE_RPC_KINDS as readonly string[]).includes(kind)) {
    return err(protocolError('A runtime message has an unknown kind.', { kind: String(kind) }));
  }
  if (kind === 'hello') {
    const engineVersion = input['engineVersion'];
    const workerBuild = input['workerBuild'];
    if (
      typeof engineVersion !== 'string' ||
      engineVersion.length === 0 ||
      engineVersion.length > 32 ||
      typeof workerBuild !== 'string' ||
      workerBuild.length === 0 ||
      workerBuild.length > 64
    ) {
      return err(protocolError('A hello message is malformed.'));
    }
    return ok({ rpcVersion: RECIPE_RPC_VERSION, kind: 'hello', engineVersion, workerBuild });
  }
  const fields = parseJobFields(input);
  if (!fields.ok) return fields;
  const payload = parsePayload(
    kind as RecipeRpcJobMessage['kind'],
    input['payload'],
    fields.value.operation,
  );
  if (!payload.ok) return payload;
  return ok(buildJobMessage(kind as RecipeRpcJobMessage['kind'], fields.value, payload.value));
}

/**
 * Uppercases the job fields so a caller can construct a message without
 * re-reading the validator. The returned payload is typed by the caller.
 */
export function createRecipeRpcJobMessage<K extends RecipeRpcJobMessage['kind']>(
  kind: K,
  fields: RecipeRpcJobFields,
  payload: unknown,
): Extract<RecipeRpcJobMessage, { kind: K }> {
  return buildJobMessage(kind, fields, payload) as Extract<RecipeRpcJobMessage, { kind: K }>;
}

/** A stable key for a loaded installation: provider id plus reviewed digest. */
export function recipeRuntimeKey(providerId: string, recipeDigest: string): string {
  return `${providerId}:${recipeDigest}`;
}
