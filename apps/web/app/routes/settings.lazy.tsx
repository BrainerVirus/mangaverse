import {
  createLazyFileRoute,
  Link,
  Outlet,
  useChildMatches,
  useNavigate,
} from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { activeLocale, subscribeLocale } from '@/i18n/runtime';
import { useTheme } from '@/providers/theme-provider';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { readerSettingsQueryOptions } from '../queries/settings-query-options.js';
import { SETTINGS_NAV_SECTIONS, SettingsIndexPage, formatReaderSetting } from '@/features/settings';

export const Route = createLazyFileRoute('/settings')({
  component: SettingsRoute,
});

function SettingsRoute() {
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
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const readerQuery = useQuery({
    ...readerSettingsQueryOptions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });
  const readerMode = readerQuery.data?.settings.readingMode;
  const sections = SETTINGS_NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.map((item) => {
      if (item.to === '/theme') {
        return {
          ...item,
          value: `${themeSettings.themeId}, ${themeSettings.dark ? 'dark' : 'light'}`,
        };
      }
      if (item.to === '/settings/app') {
        return { ...item, value: `Locale · ${locale}` };
      }
      if (item.to === '/settings/reader' && readerMode !== undefined) {
        return { ...item, value: formatReaderSetting('readingMode', readerMode) };
      }
      return item;
    }),
  }));

  if (childPathname !== undefined) {
    return (
      <SettingsIndexPage
        sections={sections}
        currentPath={childPathname}
        detail={
          <div className="flex min-w-0 flex-col gap-3">
            <Link
              to="/settings"
              className="w-fit text-sm text-foreground underline underline-offset-4 @settings-split/settings:hidden"
            >
              All settings
            </Link>
            <Outlet />
          </div>
        }
        onNavigate={(to) => void navigate({ to })}
      />
    );
  }

  return (
    <SettingsIndexPage
      sections={sections}
      currentPath="/settings"
      onNavigate={(to) => void navigate({ to })}
    />
  );
}
