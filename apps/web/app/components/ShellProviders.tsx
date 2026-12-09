import { lazy, Suspense, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Toaster, useStateReducer } from '@app/design-system';
import type { PlatformCapabilities } from '@app/platform';
import { QueryProvider } from '../providers/query-provider.js';
import { LocalDbProvider } from '../providers/local-db-provider.js';
import { CoverCacheBridge } from '../providers/cover-cache-bridge.js';
import { DownloadsProvider } from '../features/downloads/index.js';
import { PlatformProvider } from '../providers/platform-provider.js';
import { ThemeProvider } from '../providers/theme-provider.js';
import { ThemeSettingsBridge } from '../providers/theme-settings-bridge.js';
import { ShellAppearanceBridge } from '../providers/shell-appearance-bridge.js';
import { LocalDataPrefetch } from './LocalDataPrefetch.js';
import { OnboardingGate } from './OnboardingGate.js';
import { OnboardingWelcomeSurface } from './OnboardingWelcomeSurface.js';
import type { OnboardingCookie } from '../lib/onboarding-cookie.js';
import { useProviderFailureDetails } from '../lib/provider-failure-details.js';
import { AppLayout } from '../layouts/AppLayout.js';
import { useCommandPaletteStore } from '../stores/useCommandPaletteStore';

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
  children: ReactNode;
  detectFn?: (() => PlatformCapabilities) | undefined;
  /** Server-read routing hint; `null` means first visit or unreadable cookies. */
  initialOnboardingCookie?: OnboardingCookie | null;
}

function KeyboardShortcuts() {
  const isOpen = useCommandPaletteStore((s) => s.isOpen);
  const open = useCommandPaletteStore((s) => s.open);
  const close = useCommandPaletteStore((s) => s.close);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-window-keydown: a global Cmd/Ctrl+K shortcut is a window-level external-system subscription that must outlive any single input.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') {
        return;
      }

      e.preventDefault();
      if (isOpen) {
        close();
      } else {
        open();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, open, close]);

  return null;
}

export function ShellProviders({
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
                <LocalDataPrefetch />
                <KeyboardShortcuts />
                <DeferredOverlays />
                <Toaster />
                <OnboardingGate
                  initialCookie={initialOnboardingCookie}
                  fallback={
                    <AppLayout>
                      <OnboardingWelcomeSurface />
                    </AppLayout>
                  }
                >
                  <AppLayout>{children}</AppLayout>
                </OnboardingGate>
              </ThemeProvider>
            </PlatformProvider>
          </DownloadsProvider>
        </CoverCacheBridge>
      </LocalDbProvider>
    </QueryProvider>
  );
}
