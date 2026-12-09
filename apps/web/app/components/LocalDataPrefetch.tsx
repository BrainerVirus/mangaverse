import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { localDataProbe } from '../lib/local-data-probe.js';
import { prefetchCoreLocalData } from '../queries/prefetch-core-local-data.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

/** Idle deadline: past the first page's LCP and hydration on a throttled phone. */
const PREFETCH_IDLE_TIMEOUT_MS = 5000;
/** Fallback when the browser has no idle scheduler. */
const PREFETCH_FALLBACK_DELAY_MS = 3000;

/** Warm library and search caches after the local database opens, on idle. */
export function LocalDataPrefetch() {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-prefetch: warming the caches is a fire-and-forget side effect gated on the DB opening; there is no event to hang it off and the queries already own the data once it lands.
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- ruling: web-effect-prefetch-cleanup: the returned cleanup cancels the probe promise and the idle callback or fallback timer it schedules; the callback is assigned asynchronously so the analyzer cannot see it.
  useEffect(() => {
    if (dbStatus !== 'ready' || db === null) {
      return;
    }

    let cancelled = false;
    let stop = (): void => {};

    // A fresh profile is heading to setup, which reads none of this. Warming
    // search would spend the bandwidth its first paint needs.
    void localDataProbe().then((hasLocalData) => {
      if (cancelled || !hasLocalData) return;

      const run = () => {
        if (!cancelled) void prefetchCoreLocalData(queryClient, db);
      };
      // The open route already fetches what it needs. Warming another route must
      // not compete with its first paint: the idle deadline is long enough that
      // the current page's LCP and hydration have finished on a slow phone.
      if (typeof requestIdleCallback === 'function') {
        const idle = requestIdleCallback(run, { timeout: PREFETCH_IDLE_TIMEOUT_MS });
        stop = () => cancelIdleCallback(idle);
        return;
      }

      const timer = setTimeout(run, PREFETCH_FALLBACK_DELAY_MS);
      stop = () => clearTimeout(timer);
    });

    return () => {
      cancelled = true;
      stop();
    };
  }, [db, dbStatus, queryClient]);

  return null;
}
