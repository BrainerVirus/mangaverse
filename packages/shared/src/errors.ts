/**
 * The one place a failure becomes something the UI may show (spec F1). The raw
 * error stays on `cause` for the redacted log; `message` is always our own copy.
 */
import type { AppError } from './result.js';

export const APP_ERROR_KINDS = [
  'offline',
  'provider-unavailable',
  'rate-limited',
  'not-found',
  'storage-full',
  'database',
  /** A write that may or may not have landed; redoing it could duplicate it. */
  'outcome-unknown',
  'unexpected',
] as const;

export type AppErrorKind = (typeof APP_ERROR_KINDS)[number];

/**
 * Why a network call failed, in words the UI can show. Derived only from typed
 * signals (a `network.*` code, a numeric status, `navigator.onLine`), never from
 * provider text, so a hostname or token can never reach user copy through it.
 */
const NETWORK_CAUSES = [
  'offline',
  'dns',
  'timeout',
  'refused',
  'reset',
  'tls',
  'rate-limited',
  'server',
  'blocked',
  'unknown',
] as const;

export type NetworkCause = (typeof NETWORK_CAUSES)[number];

export interface ClassifiedAppError extends AppError {
  readonly code: AppErrorKind;
  readonly retryable: boolean;
  /** Present only when a typed network signal identified a cause. */
  readonly networkCause?: NetworkCause;
  /** Present when the failure is a rate limit: who is limiting and for how long. */
  readonly rateLimit?: RateLimitInfo;
  /**
   * True when `message` is this module's English copy for `code`/`networkCause`
   * rather than a caller's fallback or a `UserFacingError` message, so a UI
   * layer can render its own translation keyed by those fields.
   */
  readonly defaultMessage: boolean;
}

/** Who is limiting requests: the shared gateway's own quota or the upstream source. */
export type RateLimitSource = 'gateway_quota' | 'upstream_mangadex' | 'source' | 'unknown';

export interface RateLimitInfo {
  readonly source: RateLimitSource;
  /** Gateway scope (`user_rate`, `user_daily`, `host_rate`, `endpoint_parked`, `budget`, `upstream`). */
  readonly scope?: string;
  readonly retryAfterMs?: number;
  readonly retryAfterSeconds?: number;
}

export interface ClassifyAppErrorContext {
  /** `navigator.onLine` at the failure; `false` makes a network failure `offline`. */
  readonly online?: boolean;
  /** Replaces the generic copy for an `unexpected` failure, e.g. "Could not save." */
  readonly fallbackMessage?: string;
}

/** A failure whose message we wrote for users, so it survives classification. */
export class UserFacingError extends Error {
  override readonly name = 'UserFacingError';
  readonly kind: AppErrorKind;

  constructor(message: string, options: { readonly kind?: AppErrorKind; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.kind = options.kind ?? 'unexpected';
  }
}

const MESSAGES: Readonly<Record<AppErrorKind, string>> = {
  offline: "You're offline. Reconnect and try again.",
  'provider-unavailable': "The source isn't responding. Try again in a moment.",
  'rate-limited': 'The source is limiting requests. Wait a moment and try again.',
  'not-found': "We couldn't find that.",
  'storage-full': 'This device is out of storage. Free some space and try again.',
  database: "The local library couldn't be read or saved. Try again.",
  'outcome-unknown':
    'The local library restarted, so this change may or may not have been saved. Check before doing it again.',
  unexpected: 'Something went wrong. Try again.',
};

/**
 * Per-cause copy. It says what the user can try, never the host, path, errno or
 * any provider text; `details` keeps the existing allowlisted diagnostics.
 */
const NETWORK_CAUSE_MESSAGES: Readonly<Record<NetworkCause, string>> = {
  offline: "You're offline. Reconnect and try again.",
  dns: "Can't reach the source. Your network or DNS may be blocking it.",
  timeout: 'The source took too long to respond.',
  refused: 'The connection was refused or dropped.',
  reset: 'The connection was refused or dropped.',
  tls: 'The secure connection failed.',
  'rate-limited': 'The source is limiting requests. Wait a moment and try again.',
  server: 'The source had a problem.',
  blocked: 'This network is blocking the source.',
  unknown: "The source isn't responding. Try again in a moment.",
};

/** The data host's `DATA_HOST_ERROR.crashed`; `@app/shared` cannot import `@app/db`. */
const DATA_HOST_CRASHED = 'data-host.crashed';

const MAX_CAUSE_DEPTH = 5;
const NETWORK_FAILURE = /failed to fetch|networkerror|network request failed|load failed/;
const QUOTA_FAILURE =
  /quota|sqlite_full|disk is full|disk full|enospc|no space left|insufficient storage/;
const RATE_LIMIT_FAILURE = /rate.?limit|too many requests/;
const PROVIDER_FAILURE = /provider|timed out|timeout|\bhttp \d{3}\b/;
const DATABASE_FAILURE = /sqlite|sql\.js|database|no such table|no such column|constraint failed/;

const classified = new WeakSet<object>();

interface FailureSignals {
  readonly names: readonly string[];
  readonly codes: readonly string[];
  /** Lowercased for matching. */
  readonly text: string;
  /** As thrown, for the log. */
  readonly rawText: string;
  readonly status: number | undefined;
  readonly providerId: string | undefined;
  readonly gatewayError: string | undefined;
  readonly detailSource: string | undefined;
  readonly detailScope: string | undefined;
  readonly retryAfterMs: number | undefined;
  readonly retryAfterSeconds: number | undefined;
}

function field(value: object, key: string): unknown {
  return (value as Record<string, unknown>)[key];
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Walks the cause chain, because callers rewrap provider failures in plain Errors. */
function readSignals(error: unknown): FailureSignals {
  const names: string[] = [];
  const codes: string[] = [];
  const text: string[] = [];
  let status: number | undefined;
  let providerId: string | undefined;
  let gatewayError: string | undefined;
  let detailSource: string | undefined;
  let detailScope: string | undefined;
  let retryAfterMs: number | undefined;
  let retryAfterSeconds: number | undefined;

  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== undefined; depth += 1) {
    if (typeof current === 'string') {
      text.push(current);
      break;
    }
    if (typeof current !== 'object' || current === null) break;

    const name = stringField(field(current, 'name'));
    if (name !== undefined) names.push(name);
    const code = stringField(field(current, 'code'));
    if (code !== undefined) codes.push(code.toLowerCase());
    const message = stringField(field(current, 'message'));
    // A caller that rewraps a typed failure sets the same message on the wrapper
    // and leaves it on the cause; keep one copy so the log reads `HTTP 403.`
    // rather than `HTTP 403. HTTP 403.`.
    if (message !== undefined && message !== text[text.length - 1]) text.push(message);
    const details = field(current, 'details');
    status ??=
      numberField(field(current, 'status')) ??
      (typeof details === 'object' && details !== null
        ? numberField(field(details, 'status'))
        : undefined);
    if (typeof details === 'object' && details !== null) {
      const transport = stringField(field(details, 'transport'));
      if (transport !== undefined) codes.push(transport.toLowerCase());
      gatewayError ??= stringField(field(details, 'gatewayError'));
      detailSource ??= stringField(field(details, 'source'));
      detailScope ??= stringField(field(details, 'scope'));
      retryAfterMs ??= numberField(field(details, 'retryAfterMs'));
      retryAfterSeconds ??= numberField(field(details, 'retryAfterSeconds'));
    }
    providerId ??= stringField(field(current, 'providerId'));
    current = field(current, 'cause');
  }

  const rawText = text.join(' ');
  return {
    names,
    codes,
    text: rawText.toLowerCase(),
    rawText,
    status,
    providerId,
    gatewayError,
    detailSource,
    detailScope,
    retryAfterMs,
    retryAfterSeconds,
  };
}

/** A gateway refusal body or typed error that names a gateway rate/budget limit. */
function isGatewayRateLimited(signals: FailureSignals): boolean {
  if (signals.gatewayError === 'rate_limited' || signals.gatewayError === 'budget_reached') {
    return true;
  }
  if (signals.detailSource === 'gateway_quota' || signals.detailSource === 'upstream_mangadex') {
    return true;
  }
  return signals.codes.includes('platform.gateway-refused') && signals.status === 429;
}

function rateLimitInfoOf(signals: FailureSignals): RateLimitInfo {
  const retryAfterMsFromSeconds =
    signals.retryAfterSeconds !== undefined ? signals.retryAfterSeconds * 1000 : undefined;
  const retryAfterMs =
    signals.retryAfterMs !== undefined
      ? signals.retryAfterMs
      : retryAfterMsFromSeconds !== undefined
        ? Math.round(retryAfterMsFromSeconds)
        : undefined;
  const retryAfterSeconds =
    signals.retryAfterSeconds !== undefined
      ? signals.retryAfterSeconds
      : retryAfterMs !== undefined
        ? Math.ceil(retryAfterMs / 1000)
        : undefined;
  let source: RateLimitSource;
  if (signals.detailSource === 'gateway_quota' || signals.detailSource === 'upstream_mangadex') {
    source = signals.detailSource;
  } else if (
    signals.gatewayError === 'rate_limited' ||
    signals.gatewayError === 'budget_reached' ||
    signals.codes.includes('platform.gateway-refused')
  ) {
    // A gateway rate limit without the newer source field is the gateway's own quota.
    source = 'gateway_quota';
  } else if (signals.status === 429 || signals.codes.includes('extensions.sdk.ratelimit.blocked')) {
    source = 'source';
  } else {
    source = 'unknown';
  }
  return {
    source,
    ...(signals.detailScope !== undefined ? { scope: signals.detailScope } : {}),
    ...(retryAfterMs !== undefined && retryAfterMs >= 0 ? { retryAfterMs } : {}),
    ...(retryAfterSeconds !== undefined && retryAfterSeconds >= 0 ? { retryAfterSeconds } : {}),
  };
}

/** The rate-limit classification of any failure, or undefined when it is not rate-limited. */
export function rateLimitFailureOf(error: unknown): RateLimitInfo | undefined {
  return classifyAppError(error).rateLimit;
}

/** An untyped `fetch` rejection: no response arrived, and the browser says nothing more. */
export function isFetchFailure(error: unknown): boolean {
  return NETWORK_FAILURE.test(readSignals(error).text);
}

function kindOf(signals: FailureSignals, online: boolean | undefined): AppErrorKind {
  const { names, codes, text, status } = signals;
  // First: its text names the database, and a retry here can duplicate a committed write.
  if (codes.includes(DATA_HOST_CRASHED)) return 'outcome-unknown';
  if (names.includes('QuotaExceededError') || QUOTA_FAILURE.test(text)) return 'storage-full';
  if (status === 429 || isGatewayRateLimited(signals) || RATE_LIMIT_FAILURE.test(text)) {
    return 'rate-limited';
  }
  if (status === 404 || codes.some((code) => code.endsWith('not_found'))) return 'not-found';
  // Main's typed transport failures: TLS, DNS, refused, reset, timeout, allowlist.
  if (codes.some((code) => code.startsWith('network.'))) {
    return online === false ? 'offline' : 'provider-unavailable';
  }
  if (NETWORK_FAILURE.test(text)) return online === false ? 'offline' : 'provider-unavailable';
  if (
    (status !== undefined && status >= 400) ||
    names.includes('TimeoutError') ||
    codes.some((code) => code.startsWith('extensions.')) ||
    PROVIDER_FAILURE.test(text)
  ) {
    return 'provider-unavailable';
  }
  if (codes.some((code) => code.startsWith('db.')) || DATABASE_FAILURE.test(text)) {
    return 'database';
  }
  return 'unexpected';
}

/** Classifies once: an already classified failure comes back untouched. */
export function classifyAppError(
  error: unknown,
  context: ClassifyAppErrorContext = {},
): ClassifiedAppError {
  if (typeof error === 'object' && error !== null && classified.has(error)) {
    return error as ClassifiedAppError;
  }

  const signals = readSignals(error);
  const isUserFacing = error instanceof UserFacingError;
  const kind = isUserFacing ? error.kind : kindOf(signals, context.online);
  const networkCause = networkCauseOf(signals, context.online, kind);
  const rateLimit = kind === 'rate-limited' ? rateLimitInfoOf(signals) : undefined;
  const fallback = kind === 'unexpected' ? context.fallbackMessage : undefined;
  const result: ClassifiedAppError = {
    code: kind,
    message: isUserFacing
      ? error.message
      : (fallback ??
        (networkCause === undefined ? MESSAGES[kind] : NETWORK_CAUSE_MESSAGES[networkCause])),
    cause: error,
    retryable: kind !== 'not-found' && kind !== 'outcome-unknown',
    defaultMessage: !isUserFacing && fallback === undefined,
    ...(networkCause !== undefined ? { networkCause } : {}),
    ...(rateLimit !== undefined ? { rateLimit } : {}),
    ...(signals.providerId !== undefined ? { providerId: signals.providerId } : {}),
  };
  classified.add(result);
  return result;
}

const CAUSE_LABELS: Readonly<Record<NetworkCause, string>> = {
  offline: 'offline',
  dns: 'dns',
  timeout: 'timeout',
  refused: 'refused',
  reset: 'connection reset',
  tls: 'tls',
  'rate-limited': 'rate limited',
  server: 'server error',
  blocked: 'blocked',
  unknown: 'unknown',
};

/**
 * A short phrase for a reachability badge's accessible name, e.g. "MangaDex
 * unreachable: network or DNS". Derived only from the classified cause.
 */
const CAUSE_PHRASES: Readonly<Record<NetworkCause, string>> = {
  offline: "you're offline",
  dns: 'network or DNS',
  timeout: 'the source timed out',
  refused: 'the connection was refused',
  reset: 'the connection was refused',
  tls: 'the secure connection failed',
  'rate-limited': 'the source is rate limiting requests',
  server: 'the source returned an error',
  blocked: 'the network is blocking it',
  unknown: 'the source did not respond',
};

/** English only; a surface with a message catalog maps `cause` to its own phrase. */
export function networkCausePhrase(cause: NetworkCause): string {
  return CAUSE_PHRASES[cause];
}

/** Localized labels/cause names for the redacted failure summary; defaults keep English. */
export interface FailureSummaryCopy {
  readonly causeLabel: string;
  readonly codeLabel: string;
  readonly statusLabel: string;
  readonly unknownCause: string;
  readonly causes: Readonly<Record<NetworkCause, string>>;
}

/**
 * A short line for a Copy details control: the cause, the classified code and a
 * status when the failure carried one. Built only from classified fields, so a
 * URL, token, errno or raw provider text cannot be copied through it.
 */
export function redactedFailureSummary(
  failure: ClassifiedAppError,
  copy?: FailureSummaryCopy,
): string {
  const causeName =
    failure.networkCause === undefined
      ? (copy?.unknownCause ?? 'unknown')
      : (copy?.causes[failure.networkCause] ?? CAUSE_LABELS[failure.networkCause]);
  const parts = [
    `${copy?.causeLabel ?? 'Cause'}: ${causeName}`,
    `${copy?.codeLabel ?? 'Code'}: ${failure.code}`,
  ];
  const { status } = readSignals(failure.cause);
  if (status !== undefined) parts.push(`${copy?.statusLabel ?? 'Status'}: ${status}`);
  return parts.join(' · ');
}

/** The typed transport codes main and the SDK map each socket/DNS/TLS/timeout failure to. */
const NETWORK_CODE_CAUSES: Readonly<Record<string, NetworkCause>> = {
  'network.dns-failed': 'dns',
  'network.timeout': 'timeout',
  'network.connect-refused': 'refused',
  'network.reset': 'reset',
  'network.tls': 'tls',
  'network.blocked-address': 'blocked',
  'network.blocked-url': 'blocked',
  'extensions.sdk.request.timeout': 'timeout',
  'extensions.recipe.rpc.timeout': 'timeout',
};

/**
 * A network cause needs a typed signal: a `network.*` code, a typed SDK/recipe timeout
 * code, a `TimeoutError`, a status from `details`, or an offline browser. Provider text
 * never decides it.
 */
function networkCauseOf(
  signals: FailureSignals,
  online: boolean | undefined,
  kind: AppErrorKind,
): NetworkCause | undefined {
  const { names, codes, status } = signals;
  const networkKind =
    kind === 'offline' || kind === 'provider-unavailable' || kind === 'rate-limited';
  // Only a failure the classifier already called network/provider-ish has a cause;
  // a 404 that arrived as `network.http-status` stays "not found", not "unknown".
  if (!networkKind) return undefined;
  // Offline wins: the request never had a chance to reach the host.
  if (online === false) return 'offline';
  const hasMappedCode = codes.some(
    (code) => code.startsWith('network.') || Object.hasOwn(NETWORK_CODE_CAUSES, code),
  );
  const isTimeoutName = names.includes('TimeoutError');
  // A generic provider failure without a typed signal gets no invented cause.
  if (!hasMappedCode && !isTimeoutName && status === undefined) return undefined;
  // The transport code is more specific than a status the provider attached.
  for (const code of codes) {
    const cause = NETWORK_CODE_CAUSES[code];
    if (cause !== undefined) return cause;
  }
  if (isTimeoutName) return 'timeout';
  if (isGatewayRateLimited(signals) || status === 429) return 'rate-limited';
  if (status === 403) return 'blocked';
  if (status !== undefined && status >= 500) return 'server';
  // A typed code we do not know, or `network.http-status` without a status.
  return 'unknown';
}

const CANCELLATION_CODES: ReadonlySet<string> = new Set([
  'extensions.recipe.rpc.cancelled',
  'extensions.sdk.request.aborted',
  'network.cancelled',
  'platform.cancelled',
]);

/** A cancel is not a failure: nobody should be told about it. */
export function isCancellationError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== undefined; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    const name = field(current, 'name');
    if (name === 'AbortError' || name === 'CancelledError') return true;
    const code = stringField(field(current, 'code'))?.toLowerCase();
    if (code !== undefined) {
      if (CANCELLATION_CODES.has(code)) return true;
      if (code === 'extensions.sdk.ratelimit.blocked') {
        const details = field(current, 'details');
        if (typeof details === 'object' && details !== null && field(details, 'aborted') === true) {
          return true;
        }
      }
    }
    const details = field(current, 'details');
    if (typeof details === 'object' && details !== null) {
      const transport = stringField(field(details, 'transport'))?.toLowerCase();
      if (transport !== undefined && CANCELLATION_CODES.has(transport)) return true;
    }
    current = field(current, 'cause');
  }
  return false;
}

/**
 * The message a failure may show, with the caller's copy as the fallback. By
 * default only a real `Error` is trusted; `acceptSerializedMessage` also reads a
 * thrown object's `message`, because IPC and provider adapters rethrow serialized
 * failures and the provider log has always preferred it.
 */
export interface ErrorMessageOptions {
  readonly acceptSerializedMessage?: boolean;
}

export function errorMessage(
  error: unknown,
  fallback: string,
  options: ErrorMessageOptions = {},
): string {
  if (typeof error === 'object' && error !== null) {
    if (options.acceptSerializedMessage !== true && !(error instanceof Error)) return fallback;
    const message = field(error, 'message');
    if (typeof message === 'string' && message.trim().length > 0) return message;
  }
  return fallback;
}

/** The internal text for the local log, which redacts it before keeping it. */
export function failureLogText(error: ClassifiedAppError): string {
  const { rawText } = readSignals(error.cause);
  return rawText.length > 0 ? rawText : error.message;
}
