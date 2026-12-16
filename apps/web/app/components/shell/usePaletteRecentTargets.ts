import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import {
  addRecentPaletteTarget,
  readPaletteRecentTargets,
  recordPaletteRecentTarget,
  type RecentPaletteTarget,
} from './palette-recent-targets.js';

const paletteRecentTargetsQueryKey = ['palette', 'recent-targets'] as const;
const NO_RECENT_TARGETS: readonly RecentPaletteTarget[] = [];

export interface PaletteRecentTargetsState {
  readonly targets: readonly RecentPaletteTarget[];
  readonly record: (target: RecentPaletteTarget) => void;
}

/**
 * Recently invoked palette target ids, read from the device-only app setting
 * when the palette is open. Labels are resolved live from the active commands
 * and current library data when the palette renders the Recent group.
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

  return { targets, record };
}
