import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchExistingLibraryMangaIds } from '@/features/library';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import type { MangaId } from '@app/shared';
import {
  addRecentPaletteTarget,
  readPaletteRecentTargets,
  recordPaletteRecentTarget,
  titleTargetMangaIds,
  type RecentPaletteTarget,
} from './palette-recent-targets.js';

const paletteRecentTargetsQueryKey = ['palette', 'recent-targets'] as const;
const NO_RECENT_TARGETS: readonly RecentPaletteTarget[] = [];

export interface PaletteRecentTargetsState {
  readonly targets: readonly RecentPaletteTarget[];
  /** `undefined` while the membership read is pending; title targets wait rather than flash. */
  readonly existingTitleIds: ReadonlySet<MangaId> | undefined;
  readonly record: (target: RecentPaletteTarget) => void;
}

/**
 * Recently invoked palette targets, read from the device-only app setting when
 * the palette is open. Only the stored title ids are checked against the
 * library, so a removed title's target is skipped without reading the library.
 */
export function usePaletteRecentTargets(enabled: boolean): PaletteRecentTargetsState {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const queryClient = useQueryClient();
  const canQuery = enabled && dbStatus === 'ready' && db !== null;

  const targetsQuery = useQuery({
    queryKey: paletteRecentTargetsQueryKey,
    queryFn: () => readPaletteRecentTargets(db!),
    enabled: canQuery,
    // This hook is the only writer and updates the cache on every invocation;
    // refetching on each open would race a still-pending write and briefly drop
    // the newest target. A reload fetches the persisted row again.
    staleTime: 5 * 60 * 1000,
  });
  const targets = targetsQuery.data ?? NO_RECENT_TARGETS;
  const titleIds = titleTargetMangaIds(targets);

  const membershipQuery = useQuery({
    queryKey: [...paletteRecentTargetsQueryKey, 'membership', ...titleIds],
    queryFn: async () => new Set(await fetchExistingLibraryMangaIds(db!, titleIds)),
    enabled: canQuery && titleIds.length > 0,
  });

  const record = useCallback(
    (target: RecentPaletteTarget) => {
      if (!canQuery) return;
      const current =
        queryClient.getQueryData<readonly RecentPaletteTarget[]>(paletteRecentTargetsQueryKey) ??
        targets;
      queryClient.setQueryData(
        paletteRecentTargetsQueryKey,
        addRecentPaletteTarget(current, target),
      );
      void recordPaletteRecentTarget(db, target).then(
        (next) => {
          queryClient.setQueryData(paletteRecentTargetsQueryKey, next);
        },
        () => undefined,
      );
    },
    [canQuery, db, queryClient, targets],
  );

  const existingTitleIds = titleIds.length === 0 ? new Set<MangaId>() : membershipQuery.data;

  return { targets, existingTitleIds, record };
}
