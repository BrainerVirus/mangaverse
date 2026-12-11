import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  fetchOnboardingState,
  isOnboardingFinished,
  onboardingQueryKeys,
} from '@/features/onboarding/index.js';
import { safeInternalPath } from '@/features/landing/paths.js';
import { readSyncConfig } from '@/features/sync/config.js';
import { syncQueryKeys } from '@/features/sync/query-keys.js';
import { loadSyncOverview } from '@/features/sync/status.js';

import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { localDataProbe } from '../lib/local-data-probe.js';
import { writeOnboardingCookie, type OnboardingCookie } from '../lib/onboarding-cookie.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

/**
 * The static shell is prerendered once at build time for the Electron app, with the
 * `done` routing hint baked in. `MANGAVERSE_STATIC_SHELL` is only set for that build,
 * so this is false on the web server and in the browser; the preload bridge identifies
 * the Electron renderer once it runs.
 */
const STATIC_SHELL_PRERENDER =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.MANGAVERSE_STATIC_SHELL === '1';

/** The document-level bridge the Electron preload installs before the app boots. */
function isDesktopShell(): boolean {
  return STATIC_SHELL_PRERENDER || hasDesktopBridge();
}

/**
 * The router's own pending markup (`defaultPendingComponent` in router.tsx), standalone:
 * while the session is unknown a web app route paints this and never the route content,
 * so a signed-out visitor cannot see a heading, provider UI or tab bar with content.
 */
function LoadingSurface() {
  return (
    <output aria-label="Loading page" className="block min-h-full">
      <span className="sr-only">Loading…</span>
    </output>
  );
}

/** The `redirect` search param kept by the landing across a sign-in round trip. */
function redirectTargetOf(search: unknown): string | null {
  if (search === null || typeof search !== 'object') return null;
  return safeInternalPath((search as { redirect?: unknown }).redirect);
}

interface OnboardingGateProps {
  readonly children: ReactNode;
  /** Server-rendered first-visit welcome; replaces the route until the DB answers. */
  readonly fallback: ReactNode;
  /** Routing hint from the request cookie; `null` when absent or unreadable. */
  readonly initialCookie: OnboardingCookie | null;
  /** Standalone web entry at `/`, not used for desktop or any deep link. */
  readonly landing?: ReactNode;
}

export function OnboardingGate({
  children,
  fallback,
  initialCookie,
  landing,
}: OnboardingGateProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const isLandingRoute = landing !== undefined;
  // The URL can point at onboarding while its lazy route loads and the shell
  // still presents the index match. Keep landing until that match leaves;
  // opening the gate sooner paints the index's app content between the two.
  const isOnboardingRoute = !isLandingRoute && location.pathname.startsWith('/onboarding');

  // The account gate is a web rule: Electron keeps its account-free app. A build
  // without sync configured has no sign-in path at all, so gating it would only
  // brick the app; such builds keep the previous local-only onboarding routing.
  const syncConfigured = readSyncConfig() !== null;
  const accountGate = !isDesktopShell() && syncConfigured;

  const onboardingQuery = useQuery({
    queryKey: onboardingQueryKeys.state(),
    queryFn: () => fetchOnboardingState(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  // A browser that has never stored a snapshot is certainly signed out: it can be
  // sent to the landing before the SQLite worker and its WASM binary answer. Once
  // anything is stored, only the database can say whether a session exists.
  const localDataQuery = useQuery({
    queryKey: ['local-data-probe'],
    queryFn: localDataProbe,
    staleTime: Infinity,
    retry: false,
  });

  const dbAnswered = dbStatus === 'ready' && onboardingQuery.data !== undefined;
  const dbFinished = dbAnswered && isOnboardingFinished(onboardingQuery.data);
  const sessionQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, syncConfigured),
    enabled:
      dbStatus === 'ready' && db !== null && (accountGate || (isLandingRoute && !dbFinished)),
  });
  const sessionAnswered = sessionQuery.data !== undefined;
  const signedIn = sessionQuery.data?.signedIn === true;
  const redirectTarget = redirectTargetOf(location.search);

  // Before the database answers, the cookie decides the first paint. After it
  // answers, the database is authoritative and a mismatch is corrected in place.
  const offerLanding = isLandingRoute && sessionQuery.data?.signedIn !== true;
  const showWelcome = !isOnboardingRoute && (dbAnswered ? !dbFinished : initialCookie !== 'done');

  // Where the probe redirect below sent us away from, if anywhere. The probe
  // can read "fresh" while the database turns out finished (Electron's native
  // file, a browser that cannot enumerate OPFS/IndexedDB); when the database
  // answers finished, a probe-caused detour is undone instead of stranding an
  // onboarded user in setup. An intentional onboarding visit (replay from
  // Settings) has no entry here and is never bounced out.
  const probeRedirectFromRef = useRef<string | null>(null);

  // Once the database has answered finished this session, a later unfinished
  // answer can only be a stale refetch racing the skip/finish flush (WebKit
  // fallback under load): the row it read predates the durable write. The
  // latch keeps the gate from bouncing a just-finished user back into setup;
  // a reload re-reads the durable row either way.
  const dbFinishedSeenRef = useRef(false);

  // Leaving `/` for the app once the session resolves is a one-time departure;
  // a later return to `/` is a normal app visit, not another sign-in hand-off.
  const leftLandingRef = useRef(false);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-redirect: redirecting and recording the routing hint are router/storage side effects that may only fire after the onboarding/session queries resolve; navigating during render is not allowed.
  useEffect(() => {
    if (accountGate) {
      const blocked =
        dbStatus === 'error' || (sessionAnswered ? !signedIn : localDataQuery.data === false);
      if (blocked) {
        // The landing is already on screen; sending the visitor to `/` from `/`
        // would only loop, and a stale match must not overwrite the preserved path
        // with `/` while the index route of a just-issued redirect is still loading.
        // Any other route hands its path over so sign-in can return them to it.
        if (!isLandingRoute && location.pathname !== '/') {
          void navigate({
            to: '/',
            search: { signIn: true, redirect: location.pathname },
            replace: true,
          });
        }
        return;
      }
      if (!signedIn) return;

      // Signed in: `/` has no app of its own, so hand the visitor to where they
      // were headed, to setup when it is unfinished, or to the library.
      if (isLandingRoute) {
        if (!dbAnswered || leftLandingRef.current) return;
        const destination = redirectTarget ?? (dbFinished ? '/library' : '/onboarding');
        if (destination === location.pathname) return;
        leftLandingRef.current = true;
        void navigate({ to: destination, replace: true });
        return;
      }

      if (!dbAnswered) return;
      writeOnboardingCookie(dbFinished || dbFinishedSeenRef.current ? 'done' : 'setup');
      if (dbFinished) {
        dbFinishedSeenRef.current = true;
        return;
      }
      if (dbFinishedSeenRef.current) return;
      if (isOnboardingRoute) return;
      void navigate({ to: '/onboarding', replace: true });
      return;
    }

    // Desktop and unconfigured builds: unchanged onboarding routing.
    if (dbStatus === 'ready' && onboardingQuery.data !== undefined) {
      const finished = isOnboardingFinished(onboardingQuery.data);
      writeOnboardingCookie(finished || dbFinishedSeenRef.current ? 'done' : 'setup');
      if (finished) {
        dbFinishedSeenRef.current = true;
        const probeRedirectFrom = probeRedirectFromRef.current;
        probeRedirectFromRef.current = null;
        if (probeRedirectFrom !== null && isOnboardingRoute) {
          void navigate({ to: probeRedirectFrom, replace: true });
        }
        return;
      }
      if (dbFinishedSeenRef.current) return;
      if (isOnboardingRoute) return;
      if (offerLanding) return;
      void navigate({ to: '/onboarding', replace: true });
      return;
    }

    // No stored snapshot: setup cannot have been completed on this browser.
    // Never once the database has answered finished this session.
    if (
      !isLandingRoute &&
      !dbFinishedSeenRef.current &&
      !isOnboardingRoute &&
      localDataQuery.data === false
    ) {
      probeRedirectFromRef.current = location.pathname;
      writeOnboardingCookie('setup');
      void navigate({ to: '/onboarding', replace: true });
    }
  }, [
    accountGate,
    dbAnswered,
    dbFinished,
    dbStatus,
    isLandingRoute,
    isOnboardingRoute,
    localDataQuery.data,
    location.pathname,
    navigate,
    offerLanding,
    onboardingQuery.data,
    redirectTarget,
    sessionAnswered,
    signedIn,
  ]);

  if (accountGate) {
    // Signed-in visitors get the app; everyone else gets the landing (the entry) or
    // the bare loading surface (a deep link, until the redirect to the landing runs).
    return signedIn ? <>{children}</> : landing !== undefined ? <>{landing}</> : <LoadingSurface />;
  }

  return showWelcome ? (offerLanding ? landing : fallback) : children;
}
