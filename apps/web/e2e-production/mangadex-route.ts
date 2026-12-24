import type { BrowserContext, Page, Request, Route } from '@playwright/test';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

/** The provider URL behind a gateway request, or the URL itself for a direct one. */
function providerTarget(url: URL): URL | null {
  return url.hostname === 'gateway.e2e.test' && url.pathname === '/fetch'
    ? URL.parse(url.searchParams.get('url') ?? '')
    : url;
}

function apiTarget(url: URL): URL | undefined {
  const target = providerTarget(url);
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
  statistics: /^\/statistics\/manga$/,
  news: /^\/chapter$/,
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

const imageHosts = {
  covers: /^uploads\.mangadex\.org$/,
  pages: /\.mangadex\.network$/,
};

/** Whether a request asks for MangaDex image bytes, directly or through the gateway. */
export function isMangaDexImage(url: URL, kind?: keyof typeof imageHosts): boolean {
  const host = providerTarget(url)?.hostname ?? '';
  return kind === undefined
    ? Object.values(imageHosts).some((pattern) => pattern.test(host))
    : imageHosts[kind].test(host);
}

/** Answers cover or page bytes on either transport; `target` is the provider's own URL. */
export async function routeMangaDexImages(
  owner: Page | BrowserContext,
  kind: keyof typeof imageHosts,
  respond: (route: Pick<Route, 'abort' | 'fallback' | 'fulfill'>, target: string) => Promise<void>,
) {
  const matches = (url: URL) => isMangaDexImage(url, kind);
  const handle = async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return respond(
      {
        abort: (code) => route.abort(code),
        fallback: (options) => route.fallback(options),
        fulfill: ({ contentType, ...options } = {}) =>
          route.fulfill({
            ...options,
            headers: {
              ...cors,
              ...(contentType === undefined ? {} : { 'content-type': contentType }),
              ...options.headers,
            },
          }),
      },
      providerTarget(new URL(request.url()))?.href ?? request.url(),
    );
  };
  await owner.route(matches, handle);
  return () => owner.unroute(matches, handle);
}

/** The fixture's one title is still running; the "Finished" wall asks for the ones that ended. */
export function answerList(body: string, target: string): string {
  const { searchParams } = new URL(target);
  const finished = searchParams.get('limit') === '100' || searchParams.has('status[]');
  return finished ? body.replaceAll(/"status":\s*"ongoing"/g, '"status":"completed"') : body;
}
