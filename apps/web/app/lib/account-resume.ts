import { safeInternalPath } from '@/features/landing/paths.js';

/**
 * Where a session that ended mid-use was headed, kept for the account it belonged to.
 *
 * Spec §S6: an expired or refused session must not lose the reading surface, and the
 * route it hands back after re-authentication must be account-scoped — never another
 * account's private path, never an external target. The value lives in `sessionStorage`
 * only: it is page-scoped, dies with the tab, and never enters the URL, history or the
 * shared database. The reader's chapter and page come from the local progress
 * checkpoint; this module stores only the route.
 */
const STORAGE_KEY = 'mangaverse.account-resume.v1';

export type AccountResumeTarget =
  | { readonly kind: 'match'; readonly path: string }
  | { readonly kind: 'other-account' }
  | { readonly kind: 'none' };

/**
 * Records the route for `accountId`. Only a same-origin pathname survives, so a stored
 * value can never become an external redirect or carry a private query string.
 */
export function rememberAccountResumeTarget(
  accountId: string,
  pathname: string,
  store: Storage = globalThis.sessionStorage,
): void {
  const path = safeInternalPath(pathname);
  if (accountId.length === 0 || accountId.includes('\n') || path === null) return;
  store.setItem(STORAGE_KEY, `${accountId}\n${path}`);
}

/**
 * Reads and consumes the stored route. A value recorded for another account is
 * reported and discarded: the caller must not fall back to that account's route.
 * Every call consumes, so a successful hand-off cannot replay.
 */
export function takeAccountResumeTarget(
  accountId: string,
  store: Storage = globalThis.sessionStorage,
): AccountResumeTarget {
  const stored = store.getItem(STORAGE_KEY);
  if (stored === null) return { kind: 'none' };
  store.removeItem(STORAGE_KEY);
  const separator = stored.indexOf('\n');
  if (separator < 1) return { kind: 'none' };
  if (stored.slice(0, separator) !== accountId) return { kind: 'other-account' };
  const path = safeInternalPath(stored.slice(separator + 1));
  return path === null ? { kind: 'none' } : { kind: 'match', path };
}
