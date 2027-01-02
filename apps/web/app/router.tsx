import { useLingui } from '@lingui/react/macro';
import { createRouter } from '@tanstack/react-router';
import { installCoverTravel, withCoverTravel } from '@app/design-system/motion';
import type { PlatformCapabilities } from '@app/platform';
import { routeTree } from './routeTree.gen';
import { NotFoundPage, RouteErrorPage } from './components/StatusPages.js';
import { feedback } from './lib/app-feedback.js';
import { LocaleScope } from './i18n/LocaleScope.js';

interface RouterContext {
  platformDetectFn?: () => PlatformCapabilities;
}

/**
 * What stands in for a route whose chunk is still loading. Which page is coming is not known
 * here (the Electron shell prerenders this one markup for every URL), so it paints no content
 * placeholder: a card grid would claim a library for every route and be replaced wholesale.
 * The shell around it stays, and the page renders its own header and placeholders once loaded.
 */
function RoutePending() {
  return (
    <LocaleScope>
      <LocalizedRoutePending />
    </LocaleScope>
  );
}

function LocalizedRoutePending() {
  const { t } = useLingui();
  return (
    <output
      aria-label={t({ id: 'status.loadingPage', message: 'Loading page' })}
      className="block min-h-full"
    >
      <span className="sr-only">{t({ id: 'library.paginator.loading', message: 'Loading…' })}</span>
    </output>
  );
}

export function getRouter(options: { platformDetectFn?: () => PlatformCapabilities } = {}) {
  // Register before `createRouter` attaches TanStack History's `popstate` listener: on `window`
  // (`AT_TARGET`), listeners run in registration order regardless of capture, so ours must run
  // first to see `PopStateEvent.hasUAVisualTransition` before `startViewTransition` fires.
  installCoverTravel();
  const router = createRouter({
    routeTree,
    context: {
      platformDetectFn: options.platformDetectFn,
    } as RouterContext,
    defaultPreload: 'intent',
    defaultPreloadDelay: 30,
    // Keep the default 1000ms pending threshold so a slow phone navigating off a scrolled list
    // does not swap in the empty pending shell and clamp `<main>.scrollTop` to 0 before leaving.
    defaultPendingMinMs: 0,
    defaultPendingComponent: RoutePending,
    defaultErrorComponent: RouteErrorPage,
    defaultOnCatch: (error) => feedback.log(error, 'route'),
    defaultNotFoundComponent: NotFoundPage,
    scrollRestoration: true,
    // The window never scrolls: `<main>` in the shell does. Tagging it restores
    // the list position on Back, and this selector resets it on a fresh route.
    scrollToTopSelectors: ['[data-scroll-restoration-id="app-main"]'],
  });
  // The router puts every page on screen through this method. Its own version would move the whole
  // page; here only a cover both pages show travels (DESIGN.md §5).
  router.startViewTransition = (commit) => {
    const from = router.stores.resolvedLocation.get()?.pathname;
    const to = router.latestLocation.pathname;
    if (from === undefined) return commit();
    const title = /^\/manga\/([^/]+)$/.exec(to)?.[1];
    return withCoverTravel(commit, {
      from,
      to,
      title: title === undefined ? null : decodeURIComponent(title),
      toReader: to.startsWith('/reader/'),
    });
  };
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
    context: RouterContext;
  }
}
