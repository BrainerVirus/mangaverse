import { feedback } from './app-feedback.js';
import { readLocaleServer, readOnboardingCookieServer } from './onboarding-cookie-fn.js';
import {
  isRootHints,
  normalizeRootHints,
  readClientRootHints,
  type RootHints,
} from './root-hints.js';

/**
 * The root route's loader. The server (SSR, or the static shells' prerender) reads the request
 * cookies. In the browser the root loader only reruns on a same-location navigation or an
 * invalidation, and reads the cookies itself: the static shells have no `/_serverFn` endpoint,
 * and their SPA fallback answered that call with `index.html`, which reached `cookieLocale` as a
 * `Response` and took the whole app down on a second click on Discover.
 */
export async function loadRootHints(): Promise<RootHints> {
  const hints =
    typeof document === 'undefined'
      ? await Promise.all([readOnboardingCookieServer(), readLocaleServer()])
      : readClientRootHints(document.cookie);
  if (isRootHints(hints)) return hints;
  if (typeof document !== 'undefined') {
    feedback.log(
      new Error('The root routing hints were malformed; using first-visit hints.'),
      'route',
    );
  }
  return normalizeRootHints(hints);
}
