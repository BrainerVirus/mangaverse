import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  fetchOnboardingState,
  isOnboardingFinished,
  onboardingQueryKeys,
} from '@/features/onboarding/index.js';

import { localDataProbe } from '../lib/local-data-probe.js';
import { writeOnboardingCookie, type OnboardingCookie } from '../lib/onboarding-cookie.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

interface OnboardingGateProps {
  readonly children: ReactNode;
  /** Server-rendered first-visit welcome; replaces the route until the DB answers. */
  readonly fallback: ReactNode;
  /** Routing hint from the request cookie; `null` when absent or unreadable. */
  readonly initialCookie: OnboardingCookie | null;
}

export function OnboardingGate({ children, fallback, initialCookie }: OnboardingGateProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const isOnboardingRoute = location.pathname.startsWith('/onboarding');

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

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-redirect: redirecting and recording the routing hint are router/storage side effects that may only fire after the onboarding query resolves; navigating during render is not allowed.
  useEffect(() => {
    if (dbStatus === 'ready' && onboardingQuery.data !== undefined) {
      const finished = isOnboardingFinished(onboardingQuery.data);
      writeOnboardingCookie(finished ? 'done' : 'setup');
      if (finished) {
        const probeRedirectFrom = probeRedirectFromRef.current;
        probeRedirectFromRef.current = null;
        if (probeRedirectFrom !== null && isOnboardingRoute) {
          void navigate({ to: probeRedirectFrom, replace: true });
        }
        return;
      }
      if (isOnboardingRoute) return;
      void navigate({ to: '/onboarding', replace: true });
      return;
    }

    // No stored snapshot: setup cannot have been completed on this browser.
    if (!isOnboardingRoute && localDataQuery.data === false) {
      probeRedirectFromRef.current = location.pathname;
      writeOnboardingCookie('setup');
      void navigate({ to: '/onboarding', replace: true });
    }
  }, [
    dbStatus,
    isOnboardingRoute,
    localDataQuery.data,
    location.pathname,
    navigate,
    onboardingQuery.data,
  ]);

  return showWelcome ? fallback : children;
}
