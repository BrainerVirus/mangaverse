/**
 * Whether a source looks broken, from the calls the app already makes (provider
 * store spec 7.4). Kept in `app_settings` under an unmarked key, so it stays on
 * this device: nothing is synced, backed up or sent anywhere.
 */
import type { AppDrizzleDb } from '@app/db';
import { getAppSetting, upsertAppSetting } from '@app/db';
import { classifyAppError, isCancellationError } from '@app/shared';
import { z } from 'zod';

import type { ProviderOperation } from './extension-logs.js';

export const SOURCE_STATUS_SETTING_KEY = 'extensions.source.status' as const;

const BROKEN_MIN_FAILURES = 3;
const BROKEN_MIN_SPAN_MS = 10 * 60_000;
/** A healthy source writes its last success at most this often. */
const SUCCESS_WRITE_INTERVAL_MS = 60 * 60_000;
/** Past the failure count, a repeat inside this window changes nothing worth a write. */
const FAILURE_WRITE_INTERVAL_MS = 60_000;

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

/**
 * True when the error, or one it wraps, came from this side of the source.
 * `platform.*` is the app's transport and the gateway: a source that fails behind
 * the gateway arrives as an HTTP status instead. A recipe keeps the transport's
 * code in `details.transport`.
 */
function isOwnFailure(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    if (isCancellationError(current)) return true;
    const { code, details, cause } = current as {
      readonly code?: unknown;
      readonly details?: { readonly transport?: unknown } | null;
      readonly cause?: unknown;
    };
    for (const value of [code, details?.transport]) {
      if (typeof value !== 'string') continue;
      if (value.startsWith('platform.') || IGNORED_CODES.has(value)) return true;
    }
    current = cause;
  }
  return false;
}

export interface SourceFailureInput {
  readonly providerId: string;
  readonly operation: ProviderOperation;
  readonly error: unknown;
  /** `navigator.onLine` at the failure. */
  readonly online?: boolean;
  readonly signal?: AbortSignal;
}

/** Whether a failed call is evidence that the source itself is not working. */
export function countsAsSourceFailure(input: SourceFailureInput): boolean {
  if (input.online === false || input.signal?.aborted === true) return false;
  if (isOwnFailure(input.error)) return false;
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

function updateStatus(
  db: AppDrizzleDb,
  providerId: string,
  change: (previous: SourceStatus | undefined) => SourceStatus | undefined,
): Promise<void> {
  return updateStatuses(db, (sources) => {
    const next = change(Object.hasOwn(sources, providerId) ? sources[providerId] : undefined);
    return next === undefined ? undefined : { ...sources, [providerId]: next };
  });
}

export async function recordSourceFailure(
  db: AppDrizzleDb,
  input: SourceFailureInput & { readonly now?: number },
): Promise<void> {
  if (!countsAsSourceFailure(input)) return;
  const now = input.now ?? Date.now();
  await updateStatus(db, input.providerId, (previous) => afterFailure(previous, now));
}

/** One success ends any run of failures. */
export function recordSourceSuccess(
  db: AppDrizzleDb,
  providerId: string,
  now: number = Date.now(),
): Promise<void> {
  return updateStatus(db, providerId, (previous) => afterSuccess(previous, now));
}

/** Uninstall forgets the source, so a later install starts clean. */
export function forgetSourceStatus(db: AppDrizzleDb, providerId: string): Promise<void> {
  return updateStatuses(db, (sources) => {
    if (!Object.hasOwn(sources, providerId)) return undefined;
    const { [providerId]: _forgotten, ...rest } = sources;
    return rest;
  });
}
