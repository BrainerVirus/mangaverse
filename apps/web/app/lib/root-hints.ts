import { cookieLocale, LOCALE_COOKIE } from '../i18n/locale.js';
import { ONBOARDING_COOKIE, type OnboardingCookie } from './onboarding-cookie.js';

/**
 * The root route's first-paint hints: the onboarding routing cookie and the locale
 * selection. Only hints: the local database decides both once it answers.
 */
export type RootHints = readonly [onboarding: OnboardingCookie | null, locale: string];

export const DEFAULT_ROOT_HINTS: RootHints = [null, 'system'];

function readCookie(cookies: string, name: string): string | undefined {
  for (const part of cookies.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    // Both values are written unencoded (`done`/`setup`, a BCP 47 tag), so no decoding.
    return part.slice(separator + 1).trim();
  }
  return undefined;
}

export function parseOnboardingCookie(value: unknown): OnboardingCookie | null {
  return value === 'done' || value === 'setup' ? value : null;
}

/**
 * The browser's own read of the same cookies the server functions read. Both cookies are
 * written by `document.cookie`, so the client sees exactly what a request would carry.
 *
 * A client-side root reload (a same-location navigation, `router.invalidate()`) must never
 * call the `/_serverFn` endpoints: the static shells (Electron and the served web artifact)
 * have no server behind them, and their SPA fallback answers that call with `index.html`.
 */
export function readClientRootHints(cookies: string): RootHints {
  const locale = readCookie(cookies, LOCALE_COOKIE);
  return [
    parseOnboardingCookie(readCookie(cookies, ONBOARDING_COOKIE)),
    locale === undefined ? 'system' : cookieLocale(locale),
  ];
}

/** True when the loader produced the shape the root document renders from. */
export function isRootHints(value: unknown): value is RootHints {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    (value[0] === null || parseOnboardingCookie(value[0]) !== null) &&
    typeof value[1] === 'string'
  );
}

/** Any malformed loader result falls back to the hints a first visit would carry. */
export function normalizeRootHints(value: unknown): RootHints {
  return isRootHints(value) ? value : DEFAULT_ROOT_HINTS;
}
