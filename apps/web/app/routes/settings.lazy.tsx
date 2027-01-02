import { createLazyFileRoute, Outlet, useChildMatches, useNavigate } from '@tanstack/react-router';
import { PageHeaderBackProvider } from '@app/design-system';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useLocaleOptions } from '@/i18n/options';
import { activeLocale, subscribeLocale } from '@/i18n/runtime';
import { useTheme } from '@/providers/theme-provider';
import { createAppPlatformAdapter } from '@/features/diagnostics/index.js';
import {
  fetchStorageSummary,
  formatStorageBytes,
  storageQueryKeys,
} from '@/features/storage/index.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { usePlatform } from '../providers/platform-provider.js';
import {
  getServerUpdateBridgeSnapshot,
  hasUpdateBridgeSnapshot,
  subscribeUpdateBridge,
} from '../lib/update-state-store.js';
import { readerSettingsQueryOptions } from '../queries/settings-query-options.js';
import { formatReaderSetting, localizeSettingsNav } from '@/features/settings';
import { SettingsIndexPage } from '@/features/settings/components/SettingsIndexPage.js';
import { getThemePreset, isThemePresetId } from '@/features/theme/presets.js';
import { resolveThemeAppearance } from '@/features/theme/resolve-theme.js';
import { loadSyncOverview, readSyncConfig, syncQueryKeys } from '@/features/sync';

export const Route = createLazyFileRoute('/settings')({
  component: SettingsRoute,
});

function SettingsRoute() {
  return (
    <LocaleScope>
      <LocalizedSettingsRoute />
    </LocaleScope>
  );
}

function LocalizedSettingsRoute() {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  // The matches on screen, not the URL: the URL moves when a navigation starts, and reading it
  // here swapped the hub for an empty outlet (a blank frame) until the next page committed.
  const childPathname = useChildMatches({
    select: (matches) => matches.at(-1)?.pathname,
  });
  const { settings: themeSettings } = useTheme();
  const locale = useSyncExternalStore(
    (callback) => {
      const offLocale = subscribeLocale(callback);
      window.addEventListener('languagechange', callback);
      return () => {
        offLocale();
        window.removeEventListener('languagechange', callback);
      };
    },
    activeLocale,
    () => 'en',
  );
  const language = useLocaleOptions(locale).find((option) => option.value === locale)?.label;
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const dbReady = dbStatus === 'ready' && db !== null;
  const { capabilities } = usePlatform();
  const adapter = useMemo(() => createAppPlatformAdapter(), []);
  const handleNavigate = useCallback((to: string) => void navigate({ to }), [navigate]);
  const allSettingsLabel = t({ id: 'settings.all', message: `All settings` });
  const backProviderValue = useMemo(
    () => ({
      label: allSettingsLabel,
      onClick: () => void navigate({ to: '/settings' }),
      className: '@settings-split/settings:hidden',
    }),
    [allSettingsLabel, navigate],
  );
  const readerQuery = useQuery({
    ...readerSettingsQueryOptions(db!),
    enabled: dbReady,
  });
  const storageQuery = useQuery({
    queryKey: storageQueryKeys.summary(),
    queryFn: () => fetchStorageSummary({ db: db!, adapter, capabilities }),
    enabled: dbReady,
  });
  const syncOverviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, readSyncConfig() !== null),
    enabled: dbReady,
  });
  const readerMode = readerQuery.data?.settings.readingMode;
  const storageSummary = storageQuery.data;
  const syncOverview = syncOverviewQuery.data;
  const desktop = useSyncExternalStore(
    subscribeUpdateBridge,
    hasUpdateBridgeSnapshot,
    getServerUpdateBridgeSnapshot,
  );
  const sections = localizeSettingsNav((descriptor) => i18n._(descriptor), { desktop }).map(
    (section) => ({
      ...section,
      items: section.items.map((item) => {
        if (item.to === '/profile' && syncOverview !== undefined) {
          return {
            ...item,
            value:
              syncOverview.email ?? t({ id: 'profile.accountAndSync', message: 'Account & sync' }),
          };
        }
        if (item.to === '/theme') {
          const theme = isThemePresetId(themeSettings.themeId)
            ? getThemePreset(themeSettings.themeId).name
            : themeSettings.themeId;
          return {
            ...item,
            value:
              resolveThemeAppearance(themeSettings) === 'dark'
                ? t({ id: 'settings.nav.themeDark', message: `${theme} · Dark` })
                : t({ id: 'settings.nav.themeLight', message: `${theme} · Light` }),
          };
        }
        if (item.to === '/settings/app') {
          return language === undefined ? item : { ...item, value: language };
        }
        if (item.to === '/settings/reader' && readerMode !== undefined) {
          return { ...item, value: formatReaderSetting('readingMode', readerMode) };
        }
        if (item.to === '/storage' && storageSummary !== undefined) {
          const size = formatStorageBytes(storageSummary.cacheTotalBytes);
          return {
            ...item,
            value: (
              i18n._ as unknown as (
                descriptor: MessageDescriptor,
                values: Record<string, unknown>,
              ) => string
            )(
              msg({
                id: 'settings.nav.storageSummary',
                comment:
                  'Settings hub Storage row: local storage used and titles whose chapters are ready offline.',
                message: '{size}, {count, plural, one {# offline title} other {# offline titles}}',
              }),
              { size, count: storageSummary.offline.readyTitles },
            ),
          };
        }
        return item;
      }),
    }),
  );

  if (childPathname !== undefined) {
    return (
      <SettingsIndexPage
        sections={sections}
        currentPath={childPathname}
        detail={
          <PageHeaderBackProvider value={backProviderValue}>
            <Outlet />
          </PageHeaderBackProvider>
        }
        onNavigate={handleNavigate}
      />
    );
  }

  return (
    <SettingsIndexPage sections={sections} currentPath="/settings" onNavigate={handleNavigate} />
  );
}
