import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { HotkeysProvider, type HotkeyPlatform } from '../lib/hotkeys/index.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { useLocalDb, useLocalDbStatus } from './local-db-provider.js';

/**
 * Mounts the app hotkeys provider with the persisted WCAG 2.1.4 preference.
 * The settings query is the same cache entry the App settings route updates
 * optimistically, so toggling the switch suspends or resumes character-key
 * shortcuts live without a reload. TanStack's provider holds the value in a
 * layout effect internally; no app effect is needed.
 */
export function ShellHotkeysProvider({
  children,
  platform,
}: {
  readonly children: ReactNode;
  readonly platform?: HotkeyPlatform | undefined;
}) {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const { data } = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  return (
    <HotkeysProvider
      platform={platform}
      suspendCharacterKeys={data?.settings.suspendCharacterShortcuts ?? false}
    >
      {children}
    </HotkeysProvider>
  );
}
