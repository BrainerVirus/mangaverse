import { useEffect } from 'react';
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

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-redirect: redirecting and recording the routing hint are router/storage side effects that may only fire after the onboarding query resolves; navigating during render is not allowed.
  useEffect(() => {
    if (dbStatus === 'ready' && onboardingQuery.data !== undefined) {
      const finished = isOnboardingFinished(onboardingQuery.data);
      writeOnboardingCookie(finished ? 'done' : 'setup');
      if (isOnboardingRoute || finished) return;
      void navigate({ to: '/onboarding', replace: true });
      return;
    }

    // No stored snapshot: setup cannot have been completed on this browser.
    if (!isOnboardingRoute && localDataQuery.data === false) {
      writeOnboardingCookie('setup');
      void navigate({ to: '/onboarding', replace: true });
    }
  }, [dbStatus, isOnboardingRoute, localDataQuery.data, navigate, onboardingQuery.data]);

  return showWelcome ? fallback : children;
}
