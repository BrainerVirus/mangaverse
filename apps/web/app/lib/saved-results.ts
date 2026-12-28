import type { Query, QueryFunctionContext, QueryKey } from '@tanstack/react-query';
import type { MangaIdentity } from '@app/shared';

import { accountGateRequired } from './account-gate.js';
import { answerDate, setAnswerDate } from './answer-date.js';
import { subscribeSyncSessionChanged } from './sync-session-signal.js';

/**
 * The last good Discover rails and search answers, kept on this device (#766).
 *
 * A reload shows them at once and refreshes behind them, so a source that refuses or is down
 * leaves the page as it was. A copy is usable for 24 hours, counted from when the source gave
 * the titles rather than from when they reached this device; past that, or when it cannot be
 * read, the query loads as if nothing had been saved.
 *
 * They live in their own IndexedDB database rather than in SQLite on purpose: they are a
 * disposable copy of public listings, so they must not enter backups, sync, or the change
 * broadcast that refetches local queries, and dropping them can never touch the library.
 *
 * Every operation resolves. Private mode, a full disk, a blocked database or a damaged row
 * only means the page loads from the source.
 */
export const SAVED_RESULTS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Raise when a saved shape changes; older rows are dropped, never migrated. */
const FORMAT_VERSION = 1;
const DB_NAME = 'mangaverse-saved-results';
const STORE_NAME = 'results';
/** Key-only index, so counting and evicting never loads a payload. */
const AGE_INDEX = 'kind-savedAt-size';
/** A stuck database must not hold a page back. */
const READ_TIMEOUT_MS = 1_000;

export type SavedResultsKind = 'discover' | 'search';

/** Separate allowances, so typing many searches cannot push out the Discover rails. */
export const SAVED_RESULTS_LIMITS: Readonly<
  Record<SavedResultsKind, { readonly entries: number; readonly chars: number }>
> = {
  discover: { entries: 120, chars: 8_000_000 },
  search: { entries: 30, chars: 2_000_000 },
};
/** One answer larger than this is not worth keeping. */
export const SAVED_RESULT_MAX_CHARS = 500_000;

interface SavedRow {
  readonly key: string;
  readonly kind: SavedResultsKind;
  readonly version: number;
  readonly savedAt: number;
  readonly size: number;
  readonly payload: string;
}

/** Bumped by every clear, so an answer requested before a sign-out is not saved after it. */
let generation = 0;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onerror = () => reject(request.error ?? new Error('Saved results did not open.'));
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE_NAME, { keyPath: 'key' });
      store.createIndex(AGE_INDEX, ['kind', 'savedAt', 'size']);
    };
    request.onsuccess = () => resolve(request.result);
  });
}

/** Runs one transaction and resolves with `read()` once it has committed. */
async function inTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => T,
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const read = run(tx.objectStore(STORE_NAME));
    tx.oncomplete = () => resolve(read());
    tx.onabort = () => reject(tx.error ?? new Error('Saved results transaction failed.'));
  }).finally(() => db.close());
}

/** Drops expired rows, then the oldest ones past the kind's allowance. */
function evict(store: IDBObjectStore, kind: SavedResultsKind, now: number): void {
  const limit = SAVED_RESULTS_LIMITS[kind];
  let entries = 0;
  let chars = 0;
  const range = IDBKeyRange.bound([kind], [kind, []]);
  const request = store.index(AGE_INDEX).openKeyCursor(range, 'prev');
  request.onsuccess = () => {
    const cursor = request.result;
    if (cursor === null) return;
    const [, savedAt, size] = cursor.key as [string, number, number];
    entries += 1;
    chars += size;
    if (!isUsableAge(savedAt, now) || entries > limit.entries || chars > limit.chars) {
      store.delete(cursor.primaryKey);
    }
    cursor.continue();
  };
}

/** A copy dated in the future means the clock moved; its real age is unknown. */
function isUsableAge(savedAt: number, now: number): boolean {
  return savedAt <= now && now - savedAt < SAVED_RESULTS_MAX_AGE_MS;
}

function parsePayload(payload: string): Promise<unknown> {
  return new Promise((resolve) => {
    resolve(JSON.parse(payload));
  });
}

async function readSaved<T>(
  key: string,
  isUsable: (data: unknown) => data is T,
): Promise<{ readonly data: T; readonly savedAt: number } | undefined> {
  const row = await inTransaction('readonly', (store) => {
    const request = store.get(key) as IDBRequest<Partial<SavedRow> | undefined>;
    return () => request.result;
  });
  if (row === undefined) return undefined;
  const { version, savedAt, payload } = row;
  if (
    version === FORMAT_VERSION &&
    typeof savedAt === 'number' &&
    typeof payload === 'string' &&
    isUsableAge(savedAt, Date.now())
  ) {
    const data = await parsePayload(payload).catch(() => undefined);
    if (isUsable(data)) return { data, savedAt };
  }
  await removeSaved(key);
  return undefined;
}

function removeSaved(key: string): Promise<void> {
  return inTransaction('readwrite', (store) => {
    store.delete(key);
    return () => undefined;
  });
}

/**
 * Keeps one answer under the date the source gave it. An answer already too old to show, or of
 * unknown age, is not kept, and never replaces a newer copy: the gateway's data centres can
 * hold different ones.
 */
async function writeSaved(
  key: string,
  kind: SavedResultsKind,
  data: unknown,
  savedAt: number,
): Promise<void> {
  const now = Date.now();
  if (!isUsableAge(savedAt, now)) return;
  const payload = JSON.stringify(data);
  // The older copy goes too: it would otherwise outlive the answer that replaced it.
  if (payload.length > SAVED_RESULT_MAX_CHARS) return removeSaved(key);
  const row: SavedRow = {
    key,
    kind,
    version: FORMAT_VERSION,
    savedAt,
    size: payload.length,
    payload,
  };
  return inTransaction('readwrite', (store) => {
    const held = store.get(key) as IDBRequest<Partial<SavedRow> | undefined>;
    held.onsuccess = () => {
      const heldAt = held.result?.savedAt;
      if (typeof heldAt === 'number' && heldAt > savedAt && isUsableAge(heldAt, now)) return;
      store.put(row);
      evict(store, kind, now);
    };
    return () => undefined;
  });
}

/** Forgets saved results: all of them, or one kind. */
export async function clearSavedResults(kind?: SavedResultsKind): Promise<void> {
  generation += 1;
  await inTransaction('readwrite', (store) => {
    if (kind === undefined) {
      store.clear();
    } else {
      const range = IDBKeyRange.bound([kind], [kind, []]);
      const request = store.index(AGE_INDEX).openKeyCursor(range);
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor === null) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
    }
    return () => undefined;
  }).catch(() => undefined);
}

/**
 * Drops what expired while the app was closed. Where the account opens the providers (the
 * website), every session change also forgets everything: sign-in, sign-out or expiry, in this
 * tab or another. On desktop results belong to the device, like the library, and a sync pass
 * with no account reports "signed out" on every start.
 */
export function startSavedResults(): () => void {
  void inTransaction('readwrite', (store) => {
    const now = Date.now();
    evict(store, 'discover', now);
    evict(store, 'search', now);
    return () => undefined;
  }).catch(() => undefined);
  return accountGateRequired()
    ? subscribeSyncSessionChanged(() => void clearSavedResults())
    : () => undefined;
}

function timeout(ms: number): Promise<undefined> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(undefined), ms);
  });
}

interface SavedResultsOptions<T> {
  readonly kind: SavedResultsKind;
  /** Checks a stored value before a page renders it; the row may be damaged. */
  readonly isUsable: (data: unknown) => data is T;
  /** The part worth keeping, or `undefined` to keep nothing (an empty answer). */
  readonly select: (data: T) => T | undefined;
  /** The array the provider call dated (`answer-date.ts`). */
  readonly resultsOf: (data: T) => object | undefined;
}

/**
 * A TanStack Query persister: the first load of an empty query answers from the saved copy
 * when there is one, dated when it was fetched, and then refreshes if that date is stale. A
 * failed refresh leaves the shown titles in place. Every answer is saved under its own date, so
 * the same titles are never made to look newer: not by a repeated stale answer, and not by
 * loading a section's next page.
 */
export function savedResults<T>({ kind, isUsable, select, resultsOf }: SavedResultsOptions<T>) {
  return async <TKey extends QueryKey>(
    queryFn: (context: QueryFunctionContext<TKey>) => T | Promise<T>,
    context: QueryFunctionContext<TKey>,
    query: Query,
  ): Promise<T> => {
    const startedIn = generation;
    if (query.state.data === undefined) {
      const saved = await Promise.race([
        readSaved(query.queryHash, isUsable).catch(() => undefined),
        timeout(READ_TIMEOUT_MS),
      ]);
      if (saved !== undefined && startedIn === generation) {
        const results = resultsOf(saved.data);
        if (results !== undefined) setAnswerDate(results, saved.savedAt);
        // After Query stores this answer as if it were new, give it its real age.
        setTimeout(() => {
          if (query.state.data !== saved.data) return;
          query.setState({ dataUpdatedAt: saved.savedAt });
          // With no page mounted yet, mounting one makes the same check.
          if (query.getObserversCount() > 0 && query.isStale()) {
            void query.fetch().catch(() => undefined);
          }
        }, 0);
        return saved.data;
      }
    }
    const data = await queryFn(context);
    if (startedIn === generation) {
      const kept = select(data);
      const results = kept === undefined ? undefined : resultsOf(kept);
      // Query may have copied the array and lost its date; the call that fetched it already saved it.
      const savedAt = results === undefined ? undefined : answerDate(results);
      if (kept === undefined) {
        void removeSaved(query.queryHash).catch(() => undefined);
      } else if (savedAt !== undefined) {
        void writeSaved(query.queryHash, kind, kept, savedAt).catch(() => undefined);
      }
    }
    return data;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The fields every card reads without a guard. */
export function isMangaIdentityList(value: unknown): value is readonly MangaIdentity[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        isRecord(item) &&
        typeof item['id'] === 'string' &&
        typeof item['canonicalTitle'] === 'string' &&
        ['alternativeTitles', 'authors', 'artists', 'tags', 'providerMappings'].every((field) =>
          Array.isArray(item[field]),
        ),
    )
  );
}

/** A Discover answer: titles, and whether the source has more. */
export function isResultsPage(
  value: unknown,
): value is { readonly results: readonly MangaIdentity[]; readonly hasMore: boolean } {
  return (
    isRecord(value) &&
    typeof value['hasMore'] === 'boolean' &&
    isMangaIdentityList(value['results'])
  );
}
