import {
  createLazyFileRoute,
  Link,
  Outlet,
  useChildMatches,
  useNavigate,
} from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activeLocale, subscribeLocale } from '@/i18n/runtime';
import { useTheme } from '@/providers/theme-provider';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { readerSettingsQueryOptions } from '../queries/settings-query-options.js';
import { SettingsIndexPage, formatReaderSetting, localizeSettingsNav } from '@/features/settings';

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
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const readerQuery = useQuery({
    ...readerSettingsQueryOptions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });
  const readerMode = readerQuery.data?.settings.readingMode;
  const sections = localizeSettingsNav((descriptor) => i18n._(descriptor)).map((section) => ({
    ...section,
    items: section.items.map((item) => {
      if (item.to === '/theme') {
        const theme = themeSettings.themeId;
        return {
          ...item,
          value: themeSettings.dark
            ? t({ id: 'settings.nav.themeDark', message: `${theme}, dark` })
            : t({ id: 'settings.nav.themeLight', message: `${theme}, light` }),
        };
      }
      if (item.to === '/settings/app') {
        return { ...item, value: t({ id: 'settings.nav.locale', message: `Locale · ${locale}` }) };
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
              {t({ id: 'settings.all', message: `All settings` })}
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
