import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  fetchOnboardingState,
  isOnboardingFinished,
  onboardingQueryKeys,
} from '@/features/onboarding/index.js';
import { readSyncConfig } from '@/features/sync/config.js';
import { syncQueryKeys } from '@/features/sync/query-keys.js';
import { loadSyncOverview } from '@/features/sync/status.js';

import { localDataProbe } from '../lib/local-data-probe.js';
import { writeOnboardingCookie, type OnboardingCookie } from '../lib/onboarding-cookie.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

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

  const onboardingQuery = useQuery({
    queryKey: onboardingQueryKeys.state(),
    queryFn: () => fetchOnboardingState(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  // A browser that has never stored a snapshot is certainly a fresh profile; it
  // can open setup without waiting for the SQLite worker and its WASM binary.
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
    queryFn: () => loadSyncOverview(db, readSyncConfig() !== null),
    enabled: isLandingRoute && dbStatus === 'ready' && db !== null && !dbFinished,
  });
  const offerLanding = isLandingRoute && sessionQuery.data?.signedIn !== true;
  // Before the database answers, the cookie decides the first paint. After it
  // answers, the database is authoritative and a mismatch is corrected in place.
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

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-redirect: redirecting and recording the routing hint are router/storage side effects that may only fire after the onboarding query resolves; navigating during render is not allowed.
  useEffect(() => {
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
    dbStatus,
    isLandingRoute,
    isOnboardingRoute,
    localDataQuery.data,
    location.pathname,
    navigate,
    onboardingQuery.data,
    offerLanding,
  ]);

  return showWelcome ? (offerLanding ? landing : fallback) : children;
}
