import { createServerFn } from '@tanstack/react-start';
import { getCookie } from '@tanstack/react-start/server';

import { ONBOARDING_COOKIE, type OnboardingCookie } from './onboarding-cookie.js';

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
