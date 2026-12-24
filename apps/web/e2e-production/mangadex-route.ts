import type { BrowserContext, Page, Request, Route } from '@playwright/test';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

function isGatewayFetch(url: URL): boolean {
  return url.hostname === 'gateway.e2e.test' && url.pathname === '/fetch';
}

/** The provider URL a gateway request names in its body, or '' for any other request. */
export function gatewayTarget(request: Request): string {
  return isGatewayFetch(new URL(request.url()))
    ? (new URLSearchParams(request.postData() ?? '').get('url') ?? '')
    : '';
}

/** The provider URL behind a gateway request, or the URL itself for a direct one. */
function providerTarget(request: Request): URL | null {
  const url = new URL(request.url());
  return isGatewayFetch(url) ? URL.parse(gatewayTarget(request)) : url;
}

function isApi(url: URL | null): url is URL {
  return url?.origin === 'https://api.mangadex.org';
}

export function mangaDexRequest(request: Request): string | undefined {
  const target = request.method() === 'OPTIONS' ? null : providerTarget(request);
  return isApi(target) ? target.href : undefined;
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
  const isWanted = (url: URL) => isApi(url) && paths[endpoint].test(url.pathname);
  // A gateway URL does not say what it is for, so the handler looks inside.
  const matches = (url: URL) => isGatewayFetch(url) || isWanted(url);
  const handle = async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const target = mangaDexRequest(request);
    if (!target || !isWanted(new URL(target))) return route.fallback();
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

/** Whether a URL is MangaDex's own address for image bytes. */
export function isMangaDexImageUrl(url: URL | null, kind?: keyof typeof imageHosts): boolean {
  const host = url?.hostname ?? '';
  return kind === undefined
    ? Object.values(imageHosts).some((pattern) => pattern.test(host))
    : imageHosts[kind].test(host);
}

/** Whether a request asks for MangaDex image bytes, directly or through the gateway. */
export function isMangaDexImage(request: Request, kind?: keyof typeof imageHosts): boolean {
  return isMangaDexImageUrl(providerTarget(request), kind);
}

/** Answers cover or page bytes on either transport; `target` is the provider's own URL. */
export async function routeMangaDexImages(
  owner: Page | BrowserContext,
  kind: keyof typeof imageHosts,
  respond: (route: Pick<Route, 'abort' | 'fallback' | 'fulfill'>, target: string) => Promise<void>,
) {
  const matches = (url: URL) => isGatewayFetch(url) || isMangaDexImageUrl(url, kind);
  const handle = async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (!isMangaDexImage(request, kind)) return route.fallback();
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
      providerTarget(request)?.href ?? request.url(),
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
