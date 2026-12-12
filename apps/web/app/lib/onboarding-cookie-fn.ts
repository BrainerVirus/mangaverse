import { createServerFn } from '@tanstack/react-start';
import { getCookie } from '@tanstack/react-start/server';
import { cookieLocale, LOCALE_COOKIE } from '../i18n/locale.js';
import { ONBOARDING_COOKIE, type OnboardingCookie } from './onboarding-cookie.js';

export const readLocaleServer = createServerFn({ method: 'GET' }).handler(() => {
  if (process.env.MANGAVERSE_STATIC_SHELL === '1') return 'system';
  const value = getCookie(LOCALE_COOKIE);
  return value === undefined ? 'system' : cookieLocale(value);
});

/**
 * Reads the routing hint on the server. The Electron static shell has no request
 * at runtime and is prerendered once, so it must always render the app shell
 * rather than baking the onboarding welcome into its index HTML.
 */
export const readOnboardingCookieServer = createServerFn({ method: 'GET' }).handler(
  (): OnboardingCookie | null => {
    if (process.env.MANGAVERSE_STATIC_SHELL === '1') return 'done';
    const value = getCookie(ONBOARDING_COOKIE);
    return value === 'done' || value === 'setup' ? value : null;
  },
);
