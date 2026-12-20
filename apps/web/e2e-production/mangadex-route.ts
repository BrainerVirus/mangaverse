import type { BrowserContext, Page, Request, Route } from '@playwright/test';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

function apiTarget(url: URL): URL | undefined {
  const target =
    url.hostname === 'gateway.e2e.test' && url.pathname === '/fetch'
      ? URL.parse(url.searchParams.get('url') ?? '')
      : url;
  return target?.origin === 'https://api.mangadex.org' ? target : undefined;
}

export function mangaDexRequest(request: Request): string | undefined {
  return request.method() === 'GET' ? apiTarget(new URL(request.url()))?.href : undefined;
}

const paths = {
  all: /^\//,
  search: /^\/manga$/,
  manga: /^\/manga(?:\/|$)/,
  detail: /^\/manga\//,
  feed: /^\/manga\/[^/]+\/feed$/,
  pages: /^\/at-home\//,
};

/** Match the provider URL, but keep Playwright's original request intact for fallback. */
export async function routeMangaDex(
  owner: Page | BrowserContext,
  endpoint: keyof typeof paths,
  respond: (route: Pick<Route, 'abort' | 'fallback' | 'fulfill'>, target: string) => Promise<void>,
) {
  const matches = (url: URL) => paths[endpoint].test(apiTarget(url)?.pathname ?? '');
  const handle = async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const target = mangaDexRequest(request);
    if (!target) return route.fallback();
    return respond(
      {
        abort: (code) => route.abort(code),
        fallback: (options) => route.fallback(options),
        fulfill: (options) =>
          route.fulfill({ ...options, headers: { ...cors, ...options?.headers } }),
      },
      target,
    );
  };
  await owner.route(matches, handle);
  return () => owner.unroute(matches, handle);
}
