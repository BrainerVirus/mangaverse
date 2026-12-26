import { useEffect } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider';
import { appSettingsQueryOptions } from '@/queries/settings-query-options';
import { followLocale, subscribeLocale } from './runtime.js';

/** Dynamic import keeps query-key modules out of the shell's initial entry chunk. */
function invalidateLanguageQueries(queryClient: QueryClient): void {
  void import('@/lib/provider-content-invalidation').then(
    ({ invalidateProviderContentQueries }) => {
      invalidateProviderContentQueries(queryClient);
    },
  );
}

export function LocaleBridge({ initial }: { initial: string }) {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const status = useLocalDbStatus();
  const { data } = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: db !== null && status === 'ready',
    select: (snapshot) => snapshot.settings.locale,
  });
  const selection = data ?? (status === 'error' ? 'system' : initial);
  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: mxkhqyae-d9a53274adb2: synchronize browser language events, document and cookie.
  useEffect(() => {
    const stopFollow = followLocale(selection);
    const stopNotify = subscribeLocale(() => invalidateLanguageQueries(queryClient));
    return () => {
      stopFollow();
      stopNotify();
    };
  }, [queryClient, selection]);
  return null;
}
