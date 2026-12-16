import type { AppDrizzleDb } from '@app/db';
import { applyExplicitContentGate, loadProviderSettings } from '@app/extensions';
import { msg } from '@lingui/core/macro';
import { contentSelectionNoMatchError, UserFacingError } from '@app/shared';
import { i18n } from '@/i18n/runtime';
import type { MigrationSearchCandidate } from '@/features/migration/index.js';
import { migrationQueryKeys, searchMigrationTargets } from '@/features/migration/index.js';
import { queryOptions } from '@tanstack/react-query';

import { resolveInstalledProvider } from '../lib/provider-registry.js';
import { loadProviderCallSelection } from '../lib/provider-selection.js';
import { QUERY_GC_TIMES, QUERY_STALE_TIMES } from './query-timing.js';

/** Candidates shown per target title; enough to rank, few enough to scan. */
const TARGET_SEARCH_LIMIT = 12;

/**
 * Large libraries would otherwise issue one provider search per title at once.
 * Queries still run per row (and retry per row); only the provider calls queue.
 */
const TARGET_SEARCH_CONCURRENCY = 4;
let activeTargetSearches = 0;
const waitingTargetSearches: (() => void)[] = [];

async function withTargetSearchSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeTargetSearches >= TARGET_SEARCH_CONCURRENCY) {
    await new Promise<void>((resolve) => waitingTargetSearches.push(resolve));
  }
  activeTargetSearches += 1;
  try {
    return await task();
  } finally {
    activeTargetSearches -= 1;
    waitingTargetSearches.shift()?.();
  }
}

/**
 * Searches one installed provider for a title through its runtime contract.
 * Provider ids stay raw here so the migration selection can persist them.
 */
export async function searchProviderMangaTargets(
  db: AppDrizzleDb,
  providerId: string,
  query: string,
  signal?: AbortSignal,
  explicitContent = false,
): Promise<MigrationSearchCandidate[]> {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];

  const provider = await resolveInstalledProvider(db, providerId);
  if (provider === null) {
    throw new UserFacingError(
      i18n._(
        msg({
          id: 'migration.search.notInstalled',
          message: `${providerId} is not installed or enabled.`,
        }),
      ),
    );
  }
  const search = provider.search;
  if (search === undefined) {
    throw new UserFacingError(
      i18n._(
        msg({ id: 'migration.search.noSearch', message: `${providerId} does not support search.` }),
      ),
    );
  }
  const settings = applyExplicitContentGate(
    await loadProviderSettings(db, providerId),
    explicitContent,
  );
  const selection = await loadProviderCallSelection({
    db,
    manifestLanguages: provider.manifest.languages,
    settings,
  });
  if (selection.resolution.noMatch) {
    throw contentSelectionNoMatchError({
      providerId,
      available: selection.resolution.available,
    });
  }

  const result = await withTargetSearchSlot(() =>
    search(
      {
        manifest: provider.manifest,
        providerId,
        settings,
        contentSelection: selection.contentSelection,
        contentSelectionResolution: selection.resolution,
        ...(signal !== undefined ? { signal } : {}),
      },
      { query: trimmed, limit: TARGET_SEARCH_LIMIT },
    ),
  );

  return result.items.map((item) => ({
    providerMangaId: String(item.providerMangaId),
    title: item.title,
  }));
}

/**
 * One target search per library title. Failures resolve to an error outcome
 * so a broken provider only marks its own row.
 */
export function migrationTargetSearchQueryOptions(
  db: AppDrizzleDb,
  targetProviderId: string | null,
  query: string,
  enabled = true,
  explicitContent = false,
  selectionScopeKey = 'unresolved',
) {
  const providerId = targetProviderId;
  const trimmed = query.trim();

  return queryOptions({
    queryKey: migrationQueryKeys.targetSearch(
      providerId ?? 'none',
      trimmed,
      explicitContent,
      selectionScopeKey,
    ),
    queryFn: ({ signal }) => {
      if (providerId === null) {
        return searchMigrationTargets(trimmed, async () => {
          throw new UserFacingError(
            i18n._(
              msg({ id: 'migration.search.noTarget', message: 'Select a target provider first.' }),
            ),
          );
        });
      }
      return searchMigrationTargets(trimmed, (title) =>
        searchProviderMangaTargets(db, providerId, title, signal, explicitContent),
      );
    },
    enabled: enabled && providerId !== null && trimmed.length > 0,
    staleTime: QUERY_STALE_TIMES.search,
    gcTime: QUERY_GC_TIMES.search,
    meta: { providerNetwork: true },
  });
}
