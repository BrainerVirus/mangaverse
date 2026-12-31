import { lazy, Suspense, useEffect } from 'react';
import type { ReactNode } from 'react';
import { useMatches, useNavigate, useRouterState } from '@tanstack/react-router';
import { useGSAP } from '@gsap/react';
import { Toaster, useStateReducer } from '@app/design-system';
import {
  installCoverTravel,
  installIconPlay,
  registerGsapPlugins,
} from '@app/design-system/motion';
import type { PlatformCapabilities } from '@app/platform';
import { isExtensionInstallProtocolUrl, parseMangaverseInstallLink } from '@app/platform';
import { QueryProvider } from '../providers/query-provider.js';
import { LocalDbProvider } from '../providers/local-db-provider.js';
import { CoverCacheBridge } from '../providers/cover-cache-bridge.js';
import { DownloadsProvider } from '../features/downloads/downloads-provider.js';
import { PlatformProvider, usePlatform } from '../providers/platform-provider.js';
import { ThemeProvider } from '../providers/theme-provider.js';
import { ThemeSettingsBridge } from '../providers/theme-settings-bridge.js';
import { LocaleBridge } from '../i18n/LocaleBridge.js';
import { ShellAppearanceBridge } from '../providers/shell-appearance-bridge.js';
import { LocalDataPrefetch } from './LocalDataPrefetch.js';
import { OnboardingGate } from './OnboardingGate.js';
import { OnboardingWelcomeSurface } from './OnboardingWelcomeSurface.js';
import type { OnboardingCookie } from '../lib/onboarding-cookie.js';
import { useProviderFailureDetails } from '../lib/provider-failure-details.js';
import { AppLayout } from '../layouts/AppLayout.js';
import { useCommandPaletteStore } from '../stores/useCommandPaletteStore';
import { useShortcutsHelpStore } from '../stores/useShortcutsHelpStore';
import { useQuickLookStore } from '../stores/useQuickLookStore';
import { lazyExtra } from '../lib/lazy-extra.js';
import type { ShellNavigationTarget } from '../lib/shell-shortcuts.js';
import {
  createAppPlatformAdapter,
  hasDesktopBridge,
} from '../features/diagnostics/create-app-platform-adapter.js';
import { LandingPage } from '../features/landing/LandingPage.js';
import type { HotkeyPlatform } from '../lib/hotkeys/index.js';
import { ShellHotkeysProvider } from '../providers/shell-hotkeys-provider.js';
import { useShellHotkeys } from './shell/use-shell-hotkeys.js';

/**
 * The palette and the failure-details sheet are overlays nobody sees on first
 * paint. Their dialog/sheet engines (and the palette's local-command reads) load
 * on first use, keeping them out of the entry chunk that gates the page.
 */
const LazyCommandPalette = lazyExtra(() =>
  import('./shell/CommandPalette.js').then((module) => ({ default: module.CommandPalette })),
);
const LazyProviderFailureDetailsSheet = lazyExtra(() =>
  import('./ProviderFailureDetailsSheet.js').then((module) => ({
    default: module.ProviderFailureDetailsSheet,
  })),
);
const LazyInvitePage = lazy(() =>
  import('../features/invite-link/InvitePage.js').then((module) => ({
    default: module.InvitePage,
  })),
);
const LazyShellShortcutsDialog = lazyExtra(() =>
  import('./shell/ShellShortcutsDialog.js').then((module) => ({
    default: module.ShellShortcutsDialog,
  })),
);

function DeferredOverlays() {
  const paletteOpen = useCommandPaletteStore((state) => state.isOpen);
  const shortcutsHelpOpen = useShortcutsHelpStore((state) => state.isOpen);
  const failureDetails = useProviderFailureDetails();
  // Once shown, stay mounted so the exit animation can finish.
  const [paletteMounted, markPaletteMounted] = useStateReducer(
    (_mounted: boolean, next: true) => next,
    false,
  );
  const [shortcutsMounted, markShortcutsMounted] = useStateReducer(
    (_mounted: boolean, next: true) => next,
    false,
  );
  const [failureMounted, markFailureMounted] = useStateReducer(
    (_mounted: boolean, next: true) => next,
    false,
  );
  if (paletteOpen && !paletteMounted) markPaletteMounted(true);
  if (shortcutsHelpOpen && !shortcutsMounted) markShortcutsMounted(true);
  if (failureDetails !== null && !failureMounted) markFailureMounted(true);

  return (
    <>
      {paletteMounted ? (
        <Suspense fallback={null}>
          <LazyCommandPalette />
        </Suspense>
      ) : null}
      {shortcutsMounted ? (
        <Suspense fallback={null}>
          <LazyShellShortcutsDialog />
        </Suspense>
      ) : null}
      {failureMounted ? (
        <Suspense fallback={null}>
          <LazyProviderFailureDetailsSheet />
        </Suspense>
      ) : null}
    </>
  );
}

interface ShellProvidersProps {
  initialLocale?: string;
  children: ReactNode;
  detectFn?: (() => PlatformCapabilities) | undefined;
  /** Pinned hotkey platform for tests; production uses browser detection. */
  hotkeyPlatform?: HotkeyPlatform | undefined;
  /** Server-read routing hint; `null` means first visit or unreadable cookies. */
  initialOnboardingCookie?: OnboardingCookie | null;
}

function ShellHotkeyBindings({
  runtime,
  pathname,
  navigate,
}: {
  readonly runtime: ReturnType<typeof usePlatform>['runtime'];
  readonly pathname: string;
  readonly navigate: (to: ShellNavigationTarget) => void;
}) {
  useShellHotkeys({ runtime, pathname, navigate });
  return null;
}

/**
 * The global shell shortcuts: Cmd/Ctrl+K for the palette, then `/` search, `G` then
 * L/D/S navigation, and `?` shortcut help, registered through TanStack Hotkeys.
 * The hook reads the stores at the moment of the press, so opening the palette
 * never re-binds it; the keyed bindings only re-register on a route or runtime change.
 */
function KeyboardShortcuts() {
  const { runtime } = usePlatform();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();

  return (
    <ShellHotkeyBindings
      key={`${runtime}:${pathname}`}
      runtime={runtime}
      pathname={pathname}
      navigate={(to) => {
        if (to === '/library') void navigate({ to: '/library' });
        else if (to === '/discover') void navigate({ to: '/discover' });
        else if (to === '/settings') void navigate({ to: '/settings' });
        else void navigate({ to: '/search' });
      }}
    />
  );
}

/**
 * Registers the GSAP plugins once at shell boot. Idempotent: the motion helpers call it too, so a
 * lazy chunk landing first is harmless. `useGSAP` never runs during SSR.
 */
function MotionBoot() {
  useGSAP(() => {
    registerGsapPlugins();
    const uninstallIcons = installIconPlay();
    const uninstallCoverTravel = installCoverTravel();
    return () => {
      uninstallCoverTravel();
      uninstallIcons();
    };
  }, []);
  return null;
}

/**
 * Quick Look is a grid-context preview: leaving the route (detail, reader or another
 * surface) closes it, so Back never reopens a stale pane.
 */
function QuickLookRouteReset() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-quicklook-route-reset: the close must follow committed router location changes, which only exist after commit; a render-time store write during another component's render is not allowed.
  useEffect(() => {
    if (typeof pathname !== 'string') return;
    useQuickLookStore.getState().close();
  }, [pathname]);
  return null;
}

function ProtocolInstallHandoff() {
  const navigate = useNavigate();
  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-protocol-install: Electron delivers cold and warm protocol events outside React.
  useEffect(() => {
    if (!hasDesktopBridge()) return undefined;
    const { protocol } = createAppPlatformAdapter();
    async function consume() {
      const pending = await protocol.getPendingInstallUrl();
      if (!pending.ok || !pending.value) return;
      const raw = pending.value;
      if (!isExtensionInstallProtocolUrl(raw)) {
        await navigate({ to: '/providers/add', search: { recipe: raw } });
        return;
      }
      const link = parseMangaverseInstallLink(raw);
      if (link.ok) await navigate({ to: '/providers/add', search: link.value });
    }
    function drain() {
      void consume();
    }
    window.addEventListener('mangaverse:install-pending', drain);
    drain();
    return () => window.removeEventListener('mangaverse:install-pending', drain);
  }, [navigate]);
  return null;
}

function ShellLayout({
  children,
  onboarding = false,
}: {
  readonly children: ReactNode;
  readonly onboarding?: boolean;
}) {
  return (
    <>
      <MotionBoot />
      {!onboarding && <ProtocolInstallHandoff />}
      <KeyboardShortcuts />
      <QuickLookRouteReset />
      <DeferredOverlays />
      <AppLayout onboarding={onboarding}>{children}</AppLayout>
    </>
  );
}

/** The public web pages, drawn without the app shell. */
const WEB_ENTRIES: Readonly<Record<string, ReactNode>> = {
  '/': <LandingPage />,
  '/invite': (
    <Suspense fallback={null}>
      <LazyInvitePage />
    </Suspense>
  ),
};

function ShellRoutes({
  children,
  initialOnboardingCookie,
}: {
  readonly children: ReactNode;
  readonly initialOnboardingCookie: OnboardingCookie | null;
}) {
  const entry = useMatches({ select: (matches) => WEB_ENTRIES[matches.at(-1)?.routeId ?? ''] });
  const { runtime } = usePlatform();
  const isWeb = runtime !== 'electron' && !hasDesktopBridge();

  return (
    <OnboardingGate
      landing={isWeb ? entry : undefined}
      initialCookie={initialOnboardingCookie}
      fallback={
        <ShellLayout onboarding>
          <OnboardingWelcomeSurface />
        </ShellLayout>
      }
    >
      <ShellLayout>{children}</ShellLayout>
    </OnboardingGate>
  );
}

export function ShellProviders({
  initialLocale = 'system',
  children,
  detectFn,
  hotkeyPlatform,
  initialOnboardingCookie = null,
}: ShellProvidersProps) {
  return (
    <QueryProvider>
      <LocalDbProvider>
        <CoverCacheBridge>
          <DownloadsProvider>
            <PlatformProvider detectFn={detectFn}>
              <ThemeProvider>
                <ShellAppearanceBridge />
                <ThemeSettingsBridge />
                <LocaleBridge initial={initialLocale} />
                <LocalDataPrefetch />
                <Toaster />
                <ShellHotkeysProvider platform={hotkeyPlatform}>
                  <ShellRoutes initialOnboardingCookie={initialOnboardingCookie}>
                    {children}
                  </ShellRoutes>
                </ShellHotkeysProvider>
              </ThemeProvider>
            </PlatformProvider>
          </DownloadsProvider>
        </CoverCacheBridge>
      </LocalDbProvider>
    </QueryProvider>
  );
}
