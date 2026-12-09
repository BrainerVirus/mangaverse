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
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

export function OnboardingGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();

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

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-redirect: redirecting is a router side effect that may only fire after the onboarding query resolves; rendering nothing would flash the wrong route, and navigating during render is not allowed.
  useEffect(() => {
    if (location.pathname.startsWith('/onboarding')) {
      return;
    }

    // Once the database answers, it is authoritative: finishing setup inside
    // this session must not be undone by the one-time fresh-profile probe.
    if (dbStatus === 'ready' && onboardingQuery.data !== undefined) {
      if (isOnboardingFinished(onboardingQuery.data)) return;
      void navigate({ to: '/onboarding', replace: true });
      return;
    }

    // No stored snapshot: setup cannot have been completed on this browser.
    if (localDataQuery.data === false) {
      void navigate({ to: '/onboarding', replace: true });
    }
  }, [dbStatus, localDataQuery.data, location.pathname, navigate, onboardingQuery.data]);

  return children;
}
