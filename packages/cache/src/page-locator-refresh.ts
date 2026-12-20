import type { AppResult } from '@app/shared';
import { createAppError, err } from '@app/shared';

export interface PageLocatorRefreshInput {
  readonly providerId: string;
  readonly mangaId: string;
  readonly chapterId: string;
  readonly pageIndex: number;
  /** The stale locator URL that was found expired; diagnostics/single-flight only. */
  readonly staleUrl: string;
}

export interface RefreshedPageLocator {
  readonly url: string;
  /** Host-derived Referer beside the URL, when the pages operation opts in. */
  readonly referer?: string;
  readonly locatorExpiresAt?: string;
}

export type PageLocatorRefreshResolver = (
  input: PageLocatorRefreshInput,
) => Promise<AppResult<RefreshedPageLocator>>;

/** Reader-session-scoped refresh handler passed to page lookups. */
export type PageLocatorRefreshHandler = PageLocatorRefreshResolver;

/**
 * One bounded re-resolve per stale page per reader session. The returned
 * handler is single-flight per stable page identity: concurrent callers (the
 * mounted page, prefetch, decode-ahead) share one in-flight promise, and a
 * settled success or failure is remembered so a remount or retry cannot loop
 * the provider pages operation for the same page in the same session.
 */
export function createPageLocatorRefreshSession(
  resolver: PageLocatorRefreshResolver,
): PageLocatorRefreshHandler {
  const attempts = new Map<string, Promise<AppResult<RefreshedPageLocator>>>();
  return (input) => {
    const key = [input.providerId, input.mangaId, input.chapterId, String(input.pageIndex)].join(
      '\u0000',
    );
    const existing = attempts.get(key);
    if (existing !== undefined) return existing;
    const promise = Promise.resolve()
      .then(() => resolver(input))
      .catch((error: unknown) =>
        err<RefreshedPageLocator>(
          createAppError({
            code: 'page.locator.refresh_failed',
            message: 'The page link could not be renewed.',
            cause: error,
          }),
        ),
      );
    attempts.set(key, promise);
    return promise;
  };
}
