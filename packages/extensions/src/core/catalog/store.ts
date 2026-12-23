/**
 * The device's saved source catalogue: refresh, verify, save and read back.
 *
 * Kept in `app_settings` under an unmarked key, so it stays on this device and out of
 * backups. Signing out keeps it, because installed sources need its approvals. What is
 * saved is never trusted: every load verifies the envelope again.
 */
import type { AppDrizzleDb, SourceCatalogAnswer } from '@app/db';
import { getAppSetting, upsertAppSetting } from '@app/db';
import type { AppResult } from '@app/shared';
import { ok } from '@app/shared';
import { z } from 'zod';

import { SOURCE_CATALOG_PUBLIC_KEYS, type SourceCatalogKeys } from './public-keys.js';
import { SOURCE_CATALOG_FORMAT_VERSION, type SourceCatalogChannel } from './schema.js';
import {
  readSourceCatalogFloor,
  verifySourceCatalog,
  type SourceCatalogFloor,
  type VerifiedSourceCatalog,
} from './verify.js';

export const SOURCE_CATALOG_SNAPSHOT_SETTING_KEY = 'extensions.catalog.snapshot' as const;

const REFRESH_AFTER_MS = 6 * 60 * 60_000;
const CRYPTO_UNSUPPORTED = 'extensions.catalog.crypto_unsupported';
const FORMAT_UNSUPPORTED = 'extensions.source_catalog.format_unsupported';

const timestamp = z.iso.datetime();
/** Each field stands alone, so damage to one does not lose the others. */
const entrySchema = z.object({
  envelope: z.string().optional().catch(undefined),
  /** When the server last said that this envelope is the newest. */
  fetchedAt: timestamp.optional().catch(undefined),
  /** Read through `readSourceCatalogFloor`. */
  floor: z.unknown().optional(),
  /** An authentic catalogue in a format this app version could not read. */
  newerFormat: z
    .object({ formatVersion: z.number().int(), seenAt: timestamp })
    .optional()
    .catch(undefined),
});
const storedSchema = z.object({
  channels: z.object({
    stable: entrySchema.optional().catch(undefined),
    nightly: entrySchema.optional().catch(undefined),
  }),
});

type StoredEntry = z.output<typeof entrySchema>;
type StoredChannels = z.output<typeof storedSchema>['channels'];

export interface SourceCatalogStoreOptions {
  /** The app's own channel. Each one has its own envelope and floor. */
  readonly channel: SourceCatalogChannel;
  /** Defaults to the shipped catalogue keys. */
  readonly keys?: SourceCatalogKeys;
  readonly now?: () => number;
  /** Injection seam for tests; defaults to globalThis.crypto.subtle. */
  readonly subtle?: SubtleCrypto | null;
}

export interface SourceCatalogSnapshot {
  readonly catalog: VerifiedSourceCatalog | null;
  /**
   * The saved catalogue once it has expired. It approves nothing any more, but what it
   * revoked, paused or left out still holds.
   */
  readonly expired: VerifiedSourceCatalog | null;
  /** When `catalog` was last known to be the newest one. */
  readonly fetchedAt: string | null;
  /** A newer catalogue exists that only a newer app can read. */
  readonly needsAppUpdate: boolean;
}

export interface SourceCatalogRefreshOptions extends SourceCatalogStoreOptions {
  /** Asks the server; gets the revision on this device, if there is a usable one. */
  readonly fetchCatalog: (knownRevision: number | undefined) => Promise<SourceCatalogAnswer>;
  /** Ask even when the saved catalogue is recent. */
  readonly force?: boolean;
}

/** Everything but `updated`, `unchanged` and `needs-app-update` leaves the storage alone. */
export type SourceCatalogRefreshOutcome =
  /** Checked less than six hours ago; no request was made. */
  | { readonly kind: 'fresh' }
  | { readonly kind: 'updated'; readonly revision: number }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'needs-app-update' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'signed-out' }
  /** The server answered with a catalogue this device does not accept. */
  | { readonly kind: 'refused'; readonly code: string }
  | { readonly kind: 'failed'; readonly code: string };

interface OpenedEntry {
  readonly entry: StoredEntry | undefined;
  readonly catalog: VerifiedSourceCatalog | null;
  readonly expired: VerifiedSourceCatalog | null;
  readonly floor: SourceCatalogFloor | null;
}

function parseChannels(stored: unknown): StoredChannels {
  const parsed = storedSchema.safeParse(stored);
  return parsed.success ? parsed.data.channels : {};
}

/**
 * The floor to verify against. A damaged one is rebuilt from the saved envelope, which was
 * accepted together with it. Only when that is unusable too does the device start over:
 * by then it holds as much as a new install, and refusing would lock it out for good.
 */
async function openFloor(
  entry: StoredEntry,
  options: SourceCatalogStoreOptions,
  keys: SourceCatalogKeys,
): Promise<AppResult<SourceCatalogFloor | null>> {
  const saved = readSourceCatalogFloor(entry.floor, options.channel, keys);
  if (saved.ok || entry.envelope === undefined) return ok(saved.ok ? saved.value : null);
  const rebuilt = await verifySourceCatalog(entry.envelope, {
    channel: options.channel,
    floor: null,
    keys,
    // An expired envelope still proves which revision was accepted.
    nowMs: 0,
    ...(options.subtle === undefined ? {} : { subtle: options.subtle }),
  });
  if (rebuilt.ok) return ok(rebuilt.value.floor);
  return rebuilt.error.code === CRYPTO_UNSUPPORTED ? rebuilt : ok(null);
}

/** Fails only when this runtime cannot verify signatures at all. */
async function openEntry(
  entry: StoredEntry | undefined,
  options: SourceCatalogStoreOptions,
  nowMs: number,
): Promise<AppResult<OpenedEntry>> {
  if (entry === undefined) return ok({ entry, catalog: null, expired: null, floor: null });
  const keys = options.keys ?? SOURCE_CATALOG_PUBLIC_KEYS;
  const floor = await openFloor(entry, options, keys);
  if (!floor.ok) return floor;
  const none = { entry, catalog: null, expired: null, floor: floor.value };
  const { envelope } = entry;
  if (envelope === undefined) return ok(none);
  const verifyAt = (at: number) =>
    verifySourceCatalog(envelope, {
      channel: options.channel,
      floor: floor.value,
      keys,
      nowMs: at,
      ...(options.subtle === undefined ? {} : { subtle: options.subtle }),
    });
  const verified = await verifyAt(nowMs);
  if (verified.ok) {
    return ok({ ...none, catalog: verified.value, floor: verified.value.floor });
  }
  if (verified.error.code === CRYPTO_UNSUPPORTED) return verified;
  const expiresAt = verified.error.details?.['expiresAt'];
  if (typeof expiresAt !== 'string') return ok(none);
  // As it stood just before it expired. It also has to pass the saved floor, so it replaces
  // one with a lower revision or an unknown key, and never one signed by the backup key.
  const expired = await verifyAt(Date.parse(expiresAt) - 1);
  return ok(expired.ok ? { ...none, expired: expired.value, floor: expired.value.floor } : none);
}

function isTooNew(entry: StoredEntry | undefined): boolean {
  return (entry?.newerFormat?.formatVersion ?? 0) > SOURCE_CATALOG_FORMAT_VERSION;
}

/** The saved catalogue, verified again. Makes no request. */
export async function loadSourceCatalog(
  db: AppDrizzleDb,
  options: SourceCatalogStoreOptions,
): Promise<SourceCatalogSnapshot> {
  return openSourceCatalog(await getAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY), options);
}

/** Verifies a value read from `SOURCE_CATALOG_SNAPSHOT_SETTING_KEY`. */
export async function openSourceCatalog(
  stored: unknown,
  options: SourceCatalogStoreOptions,
): Promise<SourceCatalogSnapshot> {
  const entry = parseChannels(stored)[options.channel];
  const opened = await openEntry(entry, options, (options.now ?? Date.now)());
  const catalog = opened.ok ? opened.value.catalog : null;
  return {
    catalog,
    expired: opened.ok ? opened.value.expired : null,
    fetchedAt: catalog === null ? null : (entry?.fetchedAt ?? null),
    needsAppUpdate: isTooNew(entry),
  };
}

function isDue({ entry, catalog }: OpenedEntry, nowMs: number): boolean {
  const checkedAt = isTooNew(entry)
    ? entry?.newerFormat?.seenAt
    : catalog === null || entry?.newerFormat !== undefined
      ? undefined
      : entry?.fetchedAt;
  if (checkedAt === undefined) return true;
  const age = nowMs - Date.parse(checkedAt);
  return age < 0 || age >= REFRESH_AFTER_MS;
}

const queues = new WeakMap<AppDrizzleDb, Promise<unknown>>();

/**
 * One read-fetch-verify-save at a time, so an older answer never replaces a newer one and
 * a second caller finds the first one's result. Several windows need a lock of their own.
 */
function withRefreshLock<T>(db: AppDrizzleDb, task: () => Promise<T>): Promise<T> {
  const next = (queues.get(db) ?? Promise.resolve()).then(task, task);
  queues.set(db, next);
  return next;
}

/** Fetches the catalogue when it is due and saves it once verified. Never rejects. */
export function refreshSourceCatalog(
  db: AppDrizzleDb,
  options: SourceCatalogRefreshOptions,
): Promise<SourceCatalogRefreshOutcome> {
  return withRefreshLock(db, () => refreshLocked(db, options)).catch(() => ({
    kind: 'failed',
    code: 'extensions.source_catalog.refresh_failed',
  }));
}

async function refreshLocked(
  db: AppDrizzleDb,
  options: SourceCatalogRefreshOptions,
): Promise<SourceCatalogRefreshOutcome> {
  const now = options.now ?? Date.now;
  const { channel } = options;
  const channels = parseChannels(await getAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY));
  const opened = await openEntry(channels[channel], options, now());
  if (!opened.ok) return { kind: 'failed', code: opened.error.code };
  const { entry, catalog, floor } = opened.value;
  if (options.force !== true && !isDue(opened.value, now())) return { kind: 'fresh' };

  const save = (next: StoredEntry) =>
    upsertAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY, {
      channels: { ...channels, [channel]: next },
    });
  const answer = await options.fetchCatalog(catalog?.revision);
  const at = new Date(now()).toISOString();
  switch (answer.kind) {
    case 'empty':
    case 'signed-out':
      return { kind: answer.kind };
    case 'failed':
      return { kind: 'failed', code: 'extensions.source_catalog.fetch_failed' };
    case 'unchanged':
      if (catalog === null || answer.revision !== catalog.revision) {
        return { kind: 'failed', code: 'extensions.source_catalog.answer_invalid' };
      }
      await save({ envelope: entry?.envelope, fetchedAt: at, floor });
      return { kind: 'unchanged' };
    case 'current':
      break;
  }

  const verified = await verifySourceCatalog(answer.envelope, {
    channel,
    floor,
    ...(options.keys === undefined ? {} : { keys: options.keys }),
    nowMs: now(),
    ...(options.subtle === undefined ? {} : { subtle: options.subtle }),
  });
  if (verified.ok) {
    await save({ envelope: answer.envelope, fetchedAt: at, floor: verified.value.floor });
    return { kind: 'updated', revision: verified.value.revision };
  }
  const { code, details } = verified.error;
  if (code !== FORMAT_UNSUPPORTED) return { kind: 'refused', code };
  await save({
    ...entry,
    floor,
    newerFormat: { formatVersion: Number(details?.['formatVersion']), seenAt: at },
  });
  return { kind: 'needs-app-update' };
}
