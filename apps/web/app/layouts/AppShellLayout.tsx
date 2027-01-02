import { Suspense, useEffect, useMemo } from 'react';
import { useMatches, useNavigate } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import { useLayoutStore, detectDeviceLayout } from '../stores/useLayoutStore.js';
import { useSidebarToggleHotkey } from '../components/shell/use-sidebar-toggle-hotkey.js';
import { DesktopSidebar } from '../components/shell/DesktopSidebar.js';
import { TabletRail } from '../components/shell/TabletRail.js';
import { MobileBottomNav } from '../components/shell/MobileBottomNav.js';
import { RoutePreloader } from '../components/shell/RoutePreloader.js';
import { AnimatedRouteOutlet } from '../components/shell/AnimatedRouteOutlet.js';
import { AppNotices } from '../components/AppNotices.js';
import {
  AmbientBackdrop,
  PageHeaderAccessoryProvider,
  PageHeaderBackProvider,
} from '@app/design-system';
import {
  ConnectivityAnnouncer,
  ConnectivityChip,
} from '../components/connectivity/ConnectivityChip.js';
import { LocaleScope } from '../i18n/LocaleScope.js';
import { lazyExtra } from '../lib/lazy-extra.js';
import { useLocalDbStatus } from '../providers/local-db-provider.js';

// One stable element: the chip subscribes to connectivity itself, so the provider value never changes.
const CONNECTIVITY_CHIP = <ConnectivityChip />;

/** Standalone routes linked from Settings that live outside `/settings/*` and still need a Back control. */
const SETTINGS_SUBPAGE_PREFIXES = [
  '/profile',
  '/backup',
  '/storage',
  '/theme',
  '/advanced',
] as const;

function isSettingsSubpage(routeId: string | undefined): boolean {
  if (routeId === undefined) return false;
  return SETTINGS_SUBPAGE_PREFIXES.some(
    (prefix) => routeId === prefix || routeId.startsWith(`${prefix}/`),
  );
}

function LocalizedSettingsSubpageBackProvider({ children }: { children: React.ReactNode }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const inSettingsSubpage = useMatches({
    select: (matches) => isSettingsSubpage(matches.at(-1)?.routeId),
  });
  const allSettingsLabel = t({ id: 'settings.all', message: 'All settings' });
  const backValue = useMemo(
    () =>
      inSettingsSubpage
        ? {
            label: allSettingsLabel,
            onClick: () => void navigate({ to: '/settings' }),
          }
        : undefined,
    [allSettingsLabel, inSettingsSubpage, navigate],
  );
  return <PageHeaderBackProvider value={backValue}>{children}</PageHeaderBackProvider>;
}

function SettingsSubpageBackProvider({ children }: { children: React.ReactNode }) {
  return (
    <LocaleScope>
      <LocalizedSettingsSubpageBackProvider>{children}</LocalizedSettingsSubpageBackProvider>
    </LocaleScope>
  );
}

/**
 * The one-time Discover home-source sheet loads only after the local database
 * opens, keeping its sheet engine and Discover provider queries out of the
 * initial shell entry chunk.
 */
const LazyHomeSourcePromptHost = lazyExtra(() =>
  import('../components/HomeSourcePromptHost.js').then((module) => ({
    default: module.HomeSourcePromptHost,
  })),
);

const LazyDefaultCatalogShopsHost = lazyExtra(() =>
  import('../components/DefaultCatalogShopsHost.js').then((module) => ({
    default: module.DefaultCatalogShopsHost,
  })),
);

const LazyFirstSessionSyncHost = lazyExtra(() =>
  import('../features/sync/components/FirstSessionSyncScreen.js').then((module) => ({
    default: module.FirstSessionSyncHost,
  })),
);

const LazySyncSetupPromptHost = lazyExtra(() =>
  import('../features/sync/components/SyncSetupPromptHost.js').then((module) => ({
    default: module.SyncSetupPromptHost,
  })),
);

export function AppShellLayout({ children }: { children: React.ReactNode }) {
  const setDeviceLayout = useLayoutStore((s) => s.setDeviceLayout);
  const dbStatus = useLocalDbStatus();
  useSidebarToggleHotkey();

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-viewport: the device layout is detected from the browser's viewport on mount and on resize; window is an external system and the initial read must happen after hydration to match the server markup.
  useEffect(() => {
    setDeviceLayout(detectDeviceLayout());

    const handleResize = () => {
      setDeviceLayout(detectDeviceLayout());
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [setDeviceLayout]);

  return (
    <div
      data-app-shell
      className="fixed inset-0 flex h-dvh overflow-hidden overscroll-none max-tablet:flex-col"
    >
      <AmbientBackdrop />
      {/* The skip link and the title bar come before the shell, in AppLayout. */}
      {/* DESIGN.md §6: one of the rail, the compact tablet rail and the bottom bar shows per screen class. */}
      <DesktopSidebar />
      <TabletRail />
      {/* `min-w-0` keeps a wide child from widening the shell's flex row; the
          content column then scrolls instead of pushing the page sideways.
          `relative` keeps absolute descendants (e.g. hidden form inputs)
          from extending the window's scroll range on phones.
          This column, not the window, is the scroll container, so the router
          restores it on Back through `data-scroll-restoration-id`. The reader
          has its own layout and scroll, so it is never tagged. */}
      <main
        id="main-content"
        tabIndex={-1}
        data-app-nav-offset
        data-scroll-restoration-id="app-main"
        className="scroll-fade-overlay-y relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain outline-none"
      >
        <AppNotices />
        <PageHeaderAccessoryProvider value={CONNECTIVITY_CHIP}>
          <SettingsSubpageBackProvider>
            <AnimatedRouteOutlet>{children}</AnimatedRouteOutlet>
          </SettingsSubpageBackProvider>
        </PageHeaderAccessoryProvider>
      </main>
      <ConnectivityAnnouncer />
      <RoutePreloader />
      {dbStatus === 'ready' ? (
        // One boundary each: a part whose file is late must not hide the other.
        <>
          <Suspense fallback={null}>
            <LazyDefaultCatalogShopsHost />
          </Suspense>
          <Suspense fallback={null}>
            <LazyHomeSourcePromptHost />
          </Suspense>
          <Suspense fallback={null}>
            <LazyFirstSessionSyncHost />
          </Suspense>
          <Suspense fallback={null}>
            <LazySyncSetupPromptHost />
          </Suspense>
        </>
      ) : null}
      <MobileBottomNav />
    </div>
  );
}
