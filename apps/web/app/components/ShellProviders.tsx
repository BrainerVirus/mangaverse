import { lazy, Suspense, useEffect } from 'react';
import type { ReactNode } from 'react';
import { useMatches } from '@tanstack/react-router';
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
import { useLayoutStore } from '../stores/useLayoutStore.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { LandingPage } from '../features/landing/LandingPage.js';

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

function DeferredOverlays() {
  const paletteOpen = useCommandPaletteStore((state) => state.isOpen);
  const failureDetails = useProviderFailureDetails();
  // Once shown, stay mounted so the exit animation can finish.
  const [paletteMounted, markPaletteMounted] = useStateReducer(
    (_mounted: boolean, next: true) => next,
    false,
  );
  const [failureMounted, markFailureMounted] = useStateReducer(
    (_mounted: boolean, next: true) => next,
    false,
  );
  if (paletteOpen && !paletteMounted) markPaletteMounted(true);
  if (failureDetails !== null && !failureMounted) markFailureMounted(true);

  return (
    <>
      {paletteMounted ? (
        <Suspense fallback={null}>
          <LazyCommandPalette />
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
 * The global Cmd/Ctrl+K shortcut. It subscribes to nothing, so a palette toggle never re-renders
 * it or re-binds the listener; the handler reads the stores at the moment of the press.
 */
function KeyboardShortcuts() {
  const { runtime } = usePlatform();

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-window-keydown: a global Cmd/Ctrl+K shortcut is a window-level external-system subscription that must outlive any single input.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') {
        return;
      }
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
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [runtime]);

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
                <ShellRoutes initialOnboardingCookie={initialOnboardingCookie}>
                  {children}
                </ShellRoutes>
              </ThemeProvider>
            </PlatformProvider>
          </DownloadsProvider>
        </CoverCacheBridge>
      </LocalDbProvider>
    </QueryProvider>
  );
}
