import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider';
import { appSettingsQueryOptions } from '@/queries/settings-query-options';
import { followLocale } from './runtime.js';

export function LocaleBridge({ initial }: { initial: string }) {
  const db = useLocalDb();
  const status = useLocalDbStatus();
  const { data } = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: db !== null && status === 'ready',
    select: (snapshot) => snapshot.settings.locale,
  });
  const selection = data ?? (status === 'error' ? 'system' : initial);
  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: mxkhqyae-d9a53274adb2: synchronize browser language events, document and cookie.
  useEffect(() => followLocale(selection), [selection]);
  return null;
}
