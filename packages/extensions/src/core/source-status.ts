/**
 * Whether a source looks broken, from the calls the app already makes (provider
 * store spec 7.4). Kept in `app_settings` under an unmarked key, so it stays on
 * this device: nothing is synced, backed up or sent anywhere.
 */
import type { AppDrizzleDb } from '@app/db';
import { getAppSetting, upsertAppSetting } from '@app/db';
import { classifyAppError, isCancellationError, isFetchFailure } from '@app/shared';
import { z } from 'zod';

import type { ProviderOperation } from './extension-logs.js';

export const SOURCE_STATUS_SETTING_KEY = 'extensions.source.status' as const;

const BROKEN_MIN_FAILURES = 3;
const BROKEN_MIN_SPAN_MS = 10 * 60_000;
/** A healthy source writes its last success at most this often. */
const SUCCESS_WRITE_INTERVAL_MS = 60 * 60_000;
/** Past the failure count, a repeat inside this window changes nothing worth a write. */
const FAILURE_WRITE_INTERVAL_MS = 60_000;
/**
 * How close an answer must be to a failed connection to show the device was online.
 * Shorter than the broken span, so one lost connection can never fill that span.
 */
const CONNECTION_WINDOW_MS = 2 * 60_000;
/**
 * The least time between two counted failures where nothing answered. Longer than both
 * sides of the connection window, so one answer never proves two, and one outage adds
 * at most one at each end: below the three that mean broken.
 */
const NO_ANSWER_SPACING_MS = 5 * 60_000;

const timestamp = z.iso.datetime();
const sourceStatusSchema = z.object({
  /** Start of the current run of failures: "not responding since". */
  firstFailureAt: timestamp.optional(),
  lastFailureAt: timestamp.optional(),
  lastSuccessAt: timestamp.optional(),
  /** Failures in a row; saved repeats are coalesced once it reaches the threshold. */
  failureCount: z.int().min(0),
});
const storedSchema = z.object({
  formatVersion: z.literal(1),
  sources: z.record(z.string(), sourceStatusSchema),
});

export type SourceStatus = Readonly<z.infer<typeof sourceStatusSchema>>;
export type SourceStatuses = Readonly<Record<string, SourceStatus>>;

/** Three failures in a row, ten minutes from first to last, no success between. */
export function isSourceBroken(status: SourceStatus | undefined): boolean {
  if (status?.firstFailureAt === undefined || status.lastFailureAt === undefined) return false;
  return (
    status.failureCount >= BROKEN_MIN_FAILURES &&
    Date.parse(status.lastFailureAt) - Date.parse(status.firstFailureAt) >= BROKEN_MIN_SPAN_MS
  );
}

/** Every saved status by source id. A missing or damaged value reads as empty. */
export async function loadSourceStatuses(db: AppDrizzleDb): Promise<SourceStatuses> {
  const parsed = storedSchema.safeParse(await getAppSetting(db, SOURCE_STATUS_SETTING_KEY));
  return parsed.success ? parsed.data.sources : {};
}

/** Failures of the app, the gateway or the caller; they say nothing about the source. */
const IGNORED_CODES: ReadonlySet<string> = new Set([
  'extensions.sdk.request.aborted',
  'extensions.sdk.ratelimit.blocked',
  'extensions.recipe.limit.budget',
  'extensions.recipe.language.unsupported',
  'extensions.recipe.unsupported_version',
  'extensions.recipe.desktop_only',
  'extensions.source.paused',
  'extensions.source.catalog_expired',
  'extensions.recipe.operation.unsupported',
  'extensions.recipe.grant.denied',
  'extensions.recipe.rpc.cancelled',
  'extensions.recipe.rpc.stale',
  'extensions.recipe.rpc.timeout',
  'extensions.recipe.rpc.request_limit',
  'extensions.recipe.rpc.load_failed',
  'extensions.recipe.rpc.version_mismatch',
  'extensions.recipe.rpc.digest_mismatch',
  'extensions.recipe.rpc.worker_unavailable',
  'extensions.recipe.rpc.worker_crashed',
  'network.request-denied',
  'network.blocked-url',
  'network.blocked-address',
  'network.invalid-url',
  'provider.content.no_match',
]);
/** The app's transport and the gateway, and the process that owns the local database. */
const IGNORED_CODE_PREFIXES = ['platform.', 'data-host.'] as const;
const IGNORED_KINDS: ReadonlySet<string> = new Set([
  'offline',
  'rate-limited',
  'storage-full',
  'database',
  'outcome-unknown',
]);
/** A 404 here is one title or chapter that is gone, not the source. */
const SINGLE_ITEM_OPERATIONS: ReadonlySet<ProviderOperation> = new Set([
  'details',
  'chapters',
  'pages',
]);

/** `network.*` failures that only happen once the site has answered. */
const ANSWERED_NETWORK_CODES: ReadonlySet<string> = new Set([
  'network.http-status',
  'network.redirect-refused',
  'network.redirect-limit',
  'network.cookie-limit',
  'network.body-too-large',
  'network.empty-body',
]);
/** `sdk.unknown` is what the request client makes of an untyped `fetch` rejection. */
const NO_ANSWER_CODES: ReadonlySet<string> = new Set([
  'extensions.sdk.request.timeout',
  'extensions.sdk.unknown',
  'extensions.recipe.limit.time',
]);

interface FailureSignals {
  readonly cancelled: boolean;
  /** Every code in the cause chain; a recipe keeps the transport's in `details.transport`. */
  readonly codes: readonly string[];
  readonly timedOut: boolean;
  /** The failure carries an HTTP status. */
  readonly status: boolean;
}

function readSignals(error: unknown): FailureSignals {
  const codes: string[] = [];
  let cancelled = false;
  let timedOut = false;
  let status = false;
  let current = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const layer = current as {
      readonly name?: unknown;
      readonly code?: unknown;
      readonly status?: unknown;
      readonly details?: { readonly transport?: unknown; readonly status?: unknown } | null;
      readonly cause?: unknown;
    };
    cancelled ||= isCancellationError(current);
    timedOut ||= layer.name === 'TimeoutError';
    status ||= typeof (layer.status ?? layer.details?.status) === 'number';
    for (const code of [layer.code, layer.details?.transport]) {
      if (typeof code === 'string') codes.push(code);
    }
    current = layer.cause;
  }
  return { cancelled, codes, timedOut, status };
}

/**
 * True when the error, or one it wraps, came from this side of the source. A source
 * that fails behind the gateway arrives as an HTTP status instead of `platform.*`.
 */
function isOwnFailure({ cancelled, codes }: FailureSignals): boolean {
  return (
    cancelled ||
    codes.some(
      (code) =>
        IGNORED_CODES.has(code) || IGNORED_CODE_PREFIXES.some((prefix) => code.startsWith(prefix)),
    )
  );
}

/** A status that came over the network; a `platform.*` refusal can be made on the device. */
function provesConnection({ codes, status }: FailureSignals): boolean {
  return status && !codes.some((code) => code.startsWith('platform.'));
}

/**
 * Nothing answered, which looks the same for a dead domain and for a device that is
 * "online" on a network without internet.
 */
function mayBeNoConnection(error: unknown, { codes, timedOut }: FailureSignals): boolean {
  return (
    timedOut ||
    isFetchFailure(error) ||
    codes.some(
      (code) =>
        NO_ANSWER_CODES.has(code) ||
        (code.startsWith('network.') && !ANSWERED_NETWORK_CODES.has(code)),
    )
  );
}

export interface SourceFailureInput {
  readonly providerId: string;
  readonly operation: ProviderOperation;
  readonly error: unknown;
  /** `navigator.onLine` at the failure. */
  readonly online?: boolean;
  readonly signal?: AbortSignal;
}

/**
 * Whether a failed call can be the source's fault. One where nothing answered also
 * needs a sign that the device was connected; see `recordSourceFailure`.
 */
export function countsAsSourceFailure(input: SourceFailureInput): boolean {
  if (input.online === false || input.signal?.aborted === true) return false;
  if (isOwnFailure(readSignals(input.error))) return false;
  const kind = classifyAppError(input.error).code;
  if (kind === 'not-found') return !SINGLE_ITEM_OPERATIONS.has(input.operation);
  return !IGNORED_KINDS.has(kind);
}

function afterFailure(previous: SourceStatus | undefined, now: number): SourceStatus | undefined {
  const at = new Date(now).toISOString();
  const first = previous?.firstFailureAt;
  // No open run, or the device clock moved back behind it.
  if (previous === undefined || first === undefined || now < Date.parse(first)) {
    return {
      ...(previous?.lastSuccessAt === undefined ? {} : { lastSuccessAt: previous.lastSuccessAt }),
      firstFailureAt: at,
      lastFailureAt: at,
      failureCount: 1,
    };
  }
  const next = { ...previous, lastFailureAt: at, failureCount: previous.failureCount + 1 };
  const repeats =
    previous.failureCount >= BROKEN_MIN_FAILURES &&
    isSourceBroken(previous) === isSourceBroken(next) &&
    now - Date.parse(previous.lastFailureAt ?? first) < FAILURE_WRITE_INTERVAL_MS;
  return repeats ? undefined : next;
}

/** A failure where nothing answered; one too close to the last counted failure adds nothing. */
function afterNoAnswer(previous: SourceStatus | undefined, now: number): SourceStatus | undefined {
  const last = previous?.lastFailureAt;
  if (last !== undefined && Math.abs(now - Date.parse(last)) < NO_ANSWER_SPACING_MS) {
    return undefined;
  }
  return afterFailure(previous, now);
}

function afterSuccess(previous: SourceStatus | undefined, now: number): SourceStatus | undefined {
  if (previous?.failureCount === 0 && previous.lastSuccessAt !== undefined) {
    const age = now - Date.parse(previous.lastSuccessAt);
    if (age >= 0 && age < SUCCESS_WRITE_INTERVAL_MS) return undefined;
  }
  return { failureCount: 0, lastSuccessAt: new Date(now).toISOString() };
}

const queues = new WeakMap<AppDrizzleDb, Promise<unknown>>();

/**
 * One read-change-write at a time: every source shares one stored value, so two
 * overlapping writers would drop each other's outcome. `undefined` skips the write.
 */
function updateStatuses(
  db: AppDrizzleDb,
  change: (sources: SourceStatuses) => SourceStatuses | undefined,
): Promise<void> {
  const task = async (): Promise<void> => {
    const sources = change(await loadSourceStatuses(db));
    if (sources === undefined) return;
    await upsertAppSetting(db, SOURCE_STATUS_SETTING_KEY, { formatVersion: 1, sources });
  };
  const next = (queues.get(db) ?? Promise.resolve()).then(task, task);
  queues.set(db, next);
  return next;
}

type StatusChange = (previous: SourceStatus | undefined) => SourceStatus | undefined;

function updateEach(
  db: AppDrizzleDb,
  changes: readonly (readonly [providerId: string, change: StatusChange])[],
): Promise<void> {
  return updateStatuses(db, (sources) => {
    let result = sources;
    for (const [id, change] of changes) {
      const next = change(Object.hasOwn(result, id) ? result[id] : undefined);
      if (next !== undefined) result = { ...result, [id]: next };
    }
    return result === sources ? undefined : result;
  });
}

interface Connection {
  /** The last time anything answered. */
  answeredAt: number | undefined;
  /** Each source's newest failure still without a sign that the device was connected. */
  readonly waiting: Map<string, number>;
}

/** In memory only: after a restart the next answer proves the connection again. */
const connections = new WeakMap<AppDrizzleDb, Connection>();

function connectionOf(db: AppDrizzleDb): Connection {
  const known = connections.get(db);
  if (known !== undefined) return known;
  const created: Connection = { answeredAt: undefined, waiting: new Map() };
  connections.set(db, created);
  return created;
}

function isNear(a: number, b: number): boolean {
  return Math.abs(a - b) <= CONNECTION_WINDOW_MS;
}

/** Notes an answer and returns the waiting failures it proves; the rest are dropped. */
function takeProvenFailures(
  db: AppDrizzleDb,
  now: number,
): readonly (readonly [string, StatusChange])[] {
  const connection = connectionOf(db);
  connection.answeredAt = now;
  const proven = [...connection.waiting]
    .filter(([, failedAt]) => isNear(failedAt, now))
    .map(
      ([id, failedAt]) =>
        [id, (previous?: SourceStatus) => afterNoAnswer(previous, failedAt)] as const,
    );
  connection.waiting.clear();
  return proven;
}

/**
 * Counts a failure that is the source's fault. When nothing answered, it counts only
 * next to an answer from any source, just before or just after: without one the
 * device may have no internet, and every source would look broken. It must also come at
 * least five minutes after the source's last counted failure, so retries around one
 * outage do not add up. A device with no other answers never marks a dead domain.
 */
export async function recordSourceFailure(
  db: AppDrizzleDb,
  input: SourceFailureInput & { readonly now?: number },
): Promise<void> {
  if (input.online === false || input.signal?.aborted === true) return;
  const now = input.now ?? Date.now();
  const signals = readSignals(input.error);
  const proven = provesConnection(signals) ? takeProvenFailures(db, now) : [];
  const counts = countsAsSourceFailure(input);
  const noAnswer = mayBeNoConnection(input.error, signals);
  if (counts && noAnswer) {
    const { answeredAt, waiting } = connectionOf(db);
    if (answeredAt === undefined || !isNear(answeredAt, now)) {
      waiting.set(input.providerId, now);
      return;
    }
  }
  const own: readonly (readonly [string, StatusChange])[] = counts
    ? [[input.providerId, (previous) => (noAnswer ? afterNoAnswer : afterFailure)(previous, now)]]
    : [];
  if (proven.length + own.length > 0) await updateEach(db, [...proven, ...own]);
}

/** One success ends any run of failures. */
export function recordSourceSuccess(
  db: AppDrizzleDb,
  providerId: string,
  now: number = Date.now(),
): Promise<void> {
  return updateEach(db, [
    ...takeProvenFailures(db, now),
    [providerId, (previous) => afterSuccess(previous, now)],
  ]);
}

/**
 * Something answered, but not the source itself: the gateway's old copy. It proves
 * the device is connected and says nothing else about the source.
 */
export async function recordConnection(db: AppDrizzleDb, now: number = Date.now()): Promise<void> {
  const proven = takeProvenFailures(db, now);
  if (proven.length > 0) await updateEach(db, proven);
}

/** Uninstall forgets the source, so a later install starts clean. */
export function forgetSourceStatus(db: AppDrizzleDb, providerId: string): Promise<void> {
  connectionOf(db).waiting.delete(providerId);
  return updateStatuses(db, (sources) => {
    if (!Object.hasOwn(sources, providerId)) return undefined;
    const { [providerId]: _forgotten, ...rest } = sources;
    return rest;
  });
}
