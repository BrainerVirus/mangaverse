import { createPageLocatorRefreshSession, type PageLocatorRefreshHandler } from '@app/cache';
import type { AppDrizzleDb } from '@app/db';

/**
 * Builds one reader session's bounded locator refresh handler. Each reader
 * route session owns a fresh handler (one re-resolve per stale page per open
 * chapter); the provider pages call is resolved lazily so the reader route
 * shell does not pull the provider query graph into its initial chunk.
 */
export function createReaderPageLocatorRefresh(db: AppDrizzleDb): PageLocatorRefreshHandler {
  return createPageLocatorRefreshSession(async (input) => {
    const { refreshProviderChapterPageLocator } =
      await import('../queries/provider-query-options.js');
    return refreshProviderChapterPageLocator(db, input);
  });
}
