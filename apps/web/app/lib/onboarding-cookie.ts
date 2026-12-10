/**
 * The first-visit routing hint. The local database remains the source of truth;
 * this cookie only lets the server choose between the onboarding welcome and the
 * app shell for the very first paint, before any WASM/SQLite work can run.
 *
 * `done` = setup finished on this browser. `setup` = known to be incomplete.
 * Absent = unknown (first visit, private mode, or cookies blocked).
 */
export const ONBOARDING_COOKIE = 'mangaverse_onboarding';

export type OnboardingCookie = 'done' | 'setup';

/**
 * A failed write (private mode, blocked cookies) is not an error: the hint stays
 * absent, the next request server-renders onboarding, and the database decides
 * again after hydration.
 */
export function writeOnboardingCookie(value: OnboardingCookie): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${ONBOARDING_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}
