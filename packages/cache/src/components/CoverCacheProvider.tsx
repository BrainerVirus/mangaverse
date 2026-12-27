import { createContext, use, useEffect, useMemo, type ReactNode } from 'react';
import type { AppDrizzleDb } from '@app/db';
import type { PlatformAdapter } from '@app/platform';
import { DEFAULT_IMAGE_CACHE_LIMIT_BYTES } from '@app/shared';

import { requestCacheMaintenance } from '../cache-maintenance.js';
import { setCoverMemoryLowMemoryMode } from '../cover-memory-cache.js';
import type { PageLocatorRefreshHandler } from '../page-locator-refresh.js';

export interface CoverCacheContextValue {
  readonly db: AppDrizzleDb;
  readonly adapter: PlatformAdapter;
  readonly cacheLimitBytes: number;
  /**
   * Reader-session locator refresh handler. Absent outside a reader session
   * (for example during a background download), where expired remote locators
   * are never refreshed.
   */
  readonly refreshPageLocator?: PageLocatorRefreshHandler;
}

const CoverCacheContext = createContext<CoverCacheContextValue | null>(null);
const PageLocatorRefreshContext = createContext<PageLocatorRefreshHandler | null>(null);

/** Provides the current reader session's bounded locator refresh handler. */
export function PageLocatorRefreshProvider({
  refresh,
  children,
}: {
  readonly refresh: PageLocatorRefreshHandler | null;
  readonly children: ReactNode;
}) {
  return <PageLocatorRefreshContext value={refresh}>{children}</PageLocatorRefreshContext>;
}

export interface CoverCacheProviderProps {
  readonly db: AppDrizzleDb | null;
  readonly adapter: PlatformAdapter;
  readonly cacheLimitBytes?: number;
  /** Bounds the in-memory cover LRU cache tightly for constrained devices. */
  readonly lowMemoryMode?: boolean;
  readonly children: ReactNode;
}

export function CoverCacheProvider({
  db,
  adapter,
  cacheLimitBytes = DEFAULT_IMAGE_CACHE_LIMIT_BYTES,
  lowMemoryMode = false,
  children,
}: CoverCacheProviderProps) {
  const value = useMemo(
    () => (db !== null ? { db, adapter, cacheLimitBytes } : null),
    [adapter, cacheLimitBytes, db],
  );

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: cache eviction is a DB + blob-storage job with no event to hang it on; it must run once the cache exists
  useEffect(() => {
    setCoverMemoryLowMemoryMode(adapter, lowMemoryMode);
    if (value === null) {
      return;
    }
    requestCacheMaintenance({
      db: value.db,
      adapter: value.adapter,
      limitBytes: value.cacheLimitBytes,
    });
  }, [adapter, lowMemoryMode, value]);

  // Always render the same tree shape: switching between bare children and a
  // context wrapper changes the children's position, which makes React unmount
  // and remount the whole subtree (wiping in-progress input) every time `value`
  // flips. Readiness is exposed through the context value instead.
  return <CoverCacheContext value={value}>{children}</CoverCacheContext>;
}

export function useCoverCacheContext(): CoverCacheContextValue | null {
  const base = use(CoverCacheContext);
  const refreshPageLocator = use(PageLocatorRefreshContext);
  return useMemo(() => {
    if (base === null) return null;
    if (refreshPageLocator === null) return base;
    return { ...base, refreshPageLocator };
  }, [base, refreshPageLocator]);
}
