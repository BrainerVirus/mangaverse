import { lazy, Suspense, useEffect } from 'react';
import type { ReactNode } from 'react';
import { useMatches, useNavigate, useRouterState } from '@tanstack/react-router';
import { useGSAP } from '@gsap/react';
import { Toaster, useStateReducer } from '@app/design-system';
import { registerGsapPlugins } from '@app/design-system/motion';
import type { PlatformCapabilities } from '@app/platform';
import { QueryProvider } from '../providers/query-provider.js';
import { LocalDbProvider } from '../providers/local-db-provider.js';
import { CoverCacheBridge } from '../providers/cover-cache-bridge.js';
import { DownloadsProvider } from '../features/downloads/index.js';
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
import {
  createShellShortcutHandler,
  isModalDialogOpen,
  isShellShortcutEventBlocked,
} from '../lib/shell-shortcuts.js';
import { useLayoutStore } from '../stores/useLayoutStore.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { LandingPage } from '../features/landing/LandingPage.js';
import { HotkeysProvider } from '../lib/hotkeys/index.js';

/**
 * The palette and the failure-details sheet are overlays nobody sees on first
 * paint. Their dialog/sheet engines (and the palette's local-command reads) load
 * on first use, keeping them out of the entry chunk that gates the page.
 */
const LazyCommandPalette = lazy(() =>
  import('./shell/CommandPalette.js').then((module) => ({ default: module.CommandPalette })),
);
const LazyProviderFailureDetailsSheet = lazy(() =>
  import('./ProviderFailureDetailsSheet.js').then((module) => ({
    default: module.ProviderFailureDetailsSheet,
  })),
);
const LazyShellShortcutsDialog = lazy(() =>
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
  /** Server-read routing hint; `null` means first visit or unreadable cookies. */
  initialOnboardingCookie?: OnboardingCookie | null;
}

/**
 * The global shell shortcuts: Cmd/Ctrl+K for the palette, then `/` search, `G` then
 * L/D/S navigation, and `?` shortcut help through the pure shell handler. The
 * listener reads the stores at the moment of the press, so opening the palette
 * never re-binds it; it only re-binds on a route or runtime change.
 */
function KeyboardShortcuts() {
  const { runtime } = usePlatform();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-window-keydown: a global Cmd/Ctrl+K and shell sequence shortcuts are a window-level external-system subscription that must outlive any single input.
  useEffect(() => {
    const shortcuts = createShellShortcutHandler({
      navigate: (to) => {
        if (to === '/library') void navigate({ to: '/library' });
        else if (to === '/discover') void navigate({ to: '/discover' });
        else if (to === '/settings') void navigate({ to: '/settings' });
        else void navigate({ to: '/search' });
      },
      focusSearch: () => {
        const input = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
        if (input === null) return false;
        input.focus();
        return true;
      },
      openShortcutsHelp: () => useShortcutsHelpStore.getState().open(),
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isShellShortcutEventBlocked(e)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        // The palette only exists where `CommandPalette` draws it (the tablet and desktop layouts or the
        // Electron app). Elsewhere the press must not arm a hidden `isOpen` that pops the
        // palette later, when the window widens, nor swallow the key from a focused field.
        const paletteShown =
          runtime === 'electron' || useLayoutStore.getState().deviceLayout !== 'mobile';
        const palette = useCommandPaletteStore.getState();
        if (!paletteShown && !palette.isOpen) return;

        e.preventDefault();
        if (palette.isOpen) {
          palette.close();
        } else {
          palette.open();
        }
        return;
      }
      const modalOpen = useLayoutStore.getState().navSheetOpen || isModalDialogOpen();
      shortcuts.handleKeyDown(e, {
        pathname,
        paletteOpen: useCommandPaletteStore.getState().isOpen,
        modalOpen,
        target: e.target,
      });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [runtime, pathname, navigate]);

  return null;
}

/**
 * Registers the GSAP plugins once at shell boot (M0 guidance; W3.2 lands the call for the
 * cover morph, m7). Idempotent: the motion helpers call it too, so a lazy chunk landing
 * first is harmless. `useGSAP` never runs during SSR.
 */
function MotionBoot() {
  useGSAP(() => {
    registerGsapPlugins();
  }, []);
  return null;
}

function ShellLayout({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <MotionBoot />
      <KeyboardShortcuts />
      <DeferredOverlays />
      <AppLayout>{children}</AppLayout>
    </>
  );
}

function ShellRoutes({
  children,
  initialOnboardingCookie,
}: {
  readonly children: ReactNode;
  readonly initialOnboardingCookie: OnboardingCookie | null;
}) {
  const isIndex = useMatches({ select: (matches) => matches.at(-1)?.routeId === '/' });
  const { runtime } = usePlatform();
  const showWebEntry = isIndex && runtime !== 'electron' && !hasDesktopBridge();

  return (
    <OnboardingGate
      landing={showWebEntry ? <LandingPage /> : undefined}
      initialCookie={initialOnboardingCookie}
      fallback={
        <ShellLayout>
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
                <HotkeysProvider>
                  <ShellRoutes initialOnboardingCookie={initialOnboardingCookie}>
                    {children}
                  </ShellRoutes>
                </HotkeysProvider>
              </ThemeProvider>
            </PlatformProvider>
          </DownloadsProvider>
        </CoverCacheBridge>
      </LocalDbProvider>
    </QueryProvider>
  );
}
