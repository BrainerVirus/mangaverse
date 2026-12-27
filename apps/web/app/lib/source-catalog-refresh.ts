import type { QueryClient } from '@tanstack/react-query';
import { extensionsQueryKeys } from '@app/extensions';
import {
  refreshSourceCatalog,
  type SourceCatalogRefreshOutcome,
} from '@app/extensions/core/catalog';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { searchQueryKeys } from '@/features/search';
import { fetchSourceCatalog, readSyncConfig } from '@/features/sync';
import { sourceCatalogQueryKey } from '@/queries/catalog-query-options';
import { currentAppChannel } from './app-channel.js';
import { flushLocalDb } from './local-db.js';
import { backoffDelayMs, webLocks } from './sync-scheduler-core.js';

const LOCK_NAME = 'mangaverse.source-catalog';

/** Automatic refreshes that got no usable catalogue, by database. In memory only. */
const failures = new WeakMap<object, { readonly count: number; readonly retryAt: number }>();

/**
 * "Actualizar": asks for the source catalogue however recent the saved one is. Never
 * rejects; whatever happens, the saved catalogue stays.
 */
export function refreshSourceCatalogNow(
  db: LocalDataHandle,
  queryClient: QueryClient,
): Promise<SourceCatalogRefreshOutcome> {
  return refresh(db, queryClient, { force: true, refreshToken: true });
}

/**
 * The automatic refresh, run after each sync pass: at start, on focus, on reconnect and
 * every few minutes. It asks the server only when the saved catalogue is six hours old, and
 * backs off after a failure so a server that refuses is not asked at every pass. `force`
 * skips both, for a sign-in. It never refreshes the session token: the pass just did.
 */
export async function refreshSourceCatalogInBackground(
  db: LocalDataHandle,
  queryClient: QueryClient,
  { force = false }: { readonly force?: boolean } = {},
): Promise<void> {
  if (!force && isBackingOff(db)) return;
  await refresh(db, queryClient, { force, refreshToken: false });
}

function isBackingOff(db: object): boolean {
  return Date.now() < (failures.get(db)?.retryAt ?? 0);
}

async function refresh(
  db: LocalDataHandle,
  queryClient: QueryClient,
  { force, refreshToken }: { readonly force: boolean; readonly refreshToken: boolean },
): Promise<SourceCatalogRefreshOutcome> {
  const config = readSyncConfig();
  if (config === null) return { kind: 'signed-out' };
  const channel = currentAppChannel();
  const run = async (): Promise<SourceCatalogRefreshOutcome> => {
    // Again inside the lock: the pass this one waited for may just have failed.
    if (!force && isBackingOff(db)) return { kind: 'fresh' };
    const outcome = await refreshSourceCatalog(db, {
      channel,
      force,
      fetchCatalog: (knownRevision) =>
        fetchSourceCatalog(db, config, { channel, knownRevision, refreshToken }),
    });
    // Inside the lock, so the next window reads what this one saved.
    if (savedSomething(outcome)) await flushLocalDb();
    noteOutcome(db, outcome);
    return outcome;
  };
  // One window at a time: the next one then finds a recent catalogue and asks nothing.
  // `run` never rejects, so a rejection is the lock's own and the refresh goes on without it.
  const outcome =
    (await webLocks()
      ?.request(LOCK_NAME, { mode: 'exclusive' }, run)
      .catch(() => undefined)) ?? (await run());
  if (outcome.kind === 'updated') await applyNewCatalog(db, queryClient);
  if (savedSomething(outcome)) {
    void queryClient.invalidateQueries({ queryKey: sourceCatalogQueryKey });
  }
  return outcome;
}

/**
 * A new catalogue may approve, pause or revoke installed sources. New calls already read it
 * from the database; this also rebuilds what each source may reach. Silent when it fails:
 * the next change or start does it again.
 */
async function applyNewCatalog(db: LocalDataHandle, queryClient: QueryClient): Promise<void> {
  await import('./provider-allowlist-sync.js')
    .then(({ syncProviderNetworkAllowlist }) => syncProviderNetworkAllowlist(db))
    .catch(() => undefined);
  void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
  void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
  // Stale only: nobody asked for a check now.
  void queryClient.invalidateQueries({
    queryKey: extensionsQueryKeys.updates(),
    refetchType: 'none',
  });
}

function savedSomething({ kind }: SourceCatalogRefreshOutcome): boolean {
  return kind === 'updated' || kind === 'unchanged' || kind === 'needs-app-update';
}

function noteOutcome(db: object, { kind }: SourceCatalogRefreshOutcome): void {
  if (kind === 'failed' || kind === 'refused' || kind === 'empty') {
    const count = (failures.get(db)?.count ?? 0) + 1;
    failures.set(db, { count, retryAt: Date.now() + backoffDelayMs(count) });
  } else {
    failures.delete(db);
  }
}
