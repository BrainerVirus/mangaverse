import { useQuery } from '@tanstack/react-query';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { unseenReleaseCountQueryOptions } from './release-events-query-options.js';

/**
 * Unseen active release events for the Library nav badge. The query lives under
 * `libraryQueryKeys.all`, so an update check, a seen/dismiss mutation, a backup
 * restore or a local-db change invalidates it and updates every mounted nav.
 */
export function useUnseenReleaseCount(): number {
  const db = useLocalDb();
  const status = useLocalDbStatus();
  const ready = status === 'ready' && db !== null;
  const query = useQuery({
    ...unseenReleaseCountQueryOptions(db!),
    enabled: ready,
  });
  return ready ? (query.data ?? 0) : 0;
}
