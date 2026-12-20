import {
  isPlainObject,
  isValidClearanceHelperUrl,
  normalizeClearanceHelperUrl,
  parseBoundedJson,
} from '@app/shared';

import type {
  ProviderClearanceSolver,
  ProviderClearanceSolveResult,
} from './provider-clearance-window.js';
import {
  clearanceCookieDomainAllowed,
  isValidClearanceUserAgent,
  type ClearanceCookie,
} from './provider-session-store.js';

export const CLEARANCE_HELPER_DEFAULT_TIMEOUT_MS = 180_000;
const CLEARANCE_HELPER_MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_HELPER_COOKIES = 128;

export interface ClearanceHelperSolverOptions {
  /** Validated helper base URL (empty disables it; controller selects the browser solver then). */
  readonly baseUrl: string;
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
}

function parseCookieExpiry(cookie: Readonly<Record<string, unknown>>): number | undefined {
  const expiresAt = cookie['expiresAt'];
  if (typeof expiresAt === 'number' && Number.isFinite(expiresAt)) return expiresAt;
  for (const key of ['expirationDate', 'expires', 'expiry']) {
    const raw = cookie[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    // FlareSolverr/Byparr solution cookies usually use epoch seconds; tolerate ms too.
    const milliseconds = raw < 1_000_000_000_000 ? raw * 1000 : raw;
    return milliseconds;
  }
  return undefined;
}

function mapHelperCookie(
  value: unknown,
  allowedDomains: readonly string[],
): ClearanceCookie | undefined {
  if (!isPlainObject(value)) return undefined;
  const name = value['name'];
  const cookieValue = value['value'];
  const rawDomain = value['domain'];
  if (
    typeof name !== 'string' ||
    typeof cookieValue !== 'string' ||
    typeof rawDomain !== 'string'
  ) {
    return undefined;
  }
  if (name.length === 0 || cookieValue.length === 0) return undefined;
  const domain = rawDomain.trim().toLowerCase().replace(/^\./, '');
  if (!clearanceCookieDomainAllowed(allowedDomains, domain)) return undefined;
  const rawPath = value['path'];
  const path = typeof rawPath === 'string' && rawPath.startsWith('/') ? rawPath : '/';
  const hostOnly =
    typeof value['hostOnly'] === 'boolean' ? value['hostOnly'] : !rawDomain.startsWith('.');
  const secure = typeof value['secure'] === 'boolean' ? value['secure'] : false;
  const expiresAt = parseCookieExpiry(value);
  return {
    name,
    value: cookieValue,
    domain,
    hostOnly,
    path,
    secure,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  };
}

function failure(reason: 'timeout' | 'failed'): ProviderClearanceSolveResult {
  return { ok: false, reason };
}

/**
 * Optional desktop-only helper solver for common FlareSolverr/Byparr-compatible HTTP
 * APIs. It sends only one bounded POST to `<base>/v1` with the original authorized URL
 * and timeout, validates the bounded response, filters cookies to the provider declared
 * domains and returns only safe typed failures (never the helper URL, response body or
 * any credentials). It never retries or loops; the caller's single solve cap applies.
 */
export function createClearanceHelperSolver(
  options: ClearanceHelperSolverOptions,
): ProviderClearanceSolver {
  if (!isValidClearanceHelperUrl(options.baseUrl)) {
    throw new Error('Invalid clearance helper URL.');
  }
  const baseUrl = normalizeClearanceHelperUrl(options.baseUrl);
  if (baseUrl === '') throw new Error('Invalid clearance helper URL.');
  const timeoutMs = options.timeoutMs ?? CLEARANCE_HELPER_DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? CLEARANCE_HELPER_MAX_RESPONSE_BYTES;
  const endpoint = `${baseUrl}/v1`;

  return {
    async solve(request) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve('timeout');
        }, timeoutMs);
      });
      const work = Promise.resolve()
        .then(() =>
          options.fetchImpl(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              cmd: 'request.get',
              url: request.url,
              maxTimeout: timeoutMs,
            }),
            signal: controller.signal,
          }),
        )
        .then(async (response) => {
          if (response.status < 200 || response.status >= 300) return failure('failed');
          const declaredLength = Number(response.headers.get('content-length') ?? Number.NaN);
          if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
            return failure('failed');
          }
          const text = await response.text();
          const parsed = parseBoundedJson(text, maxResponseBytes);
          if (!parsed.ok || !isPlainObject(parsed.value)) return failure('failed');
          const root = parsed.value;
          if (root['status'] !== 'ok') return failure('failed');
          const solution = root['solution'];
          if (!isPlainObject(solution)) return failure('failed');
          const rawCookies = solution['cookies'];
          if (!Array.isArray(rawCookies)) return failure('failed');
          const cookies: ClearanceCookie[] = [];
          for (const rawCookie of rawCookies.slice(0, MAX_HELPER_COOKIES)) {
            const mapped = mapHelperCookie(rawCookie, request.domains);
            if (mapped !== undefined) cookies.push(mapped);
          }
          if (cookies.length === 0) return failure('failed');
          const userAgent = solution['userAgent'];
          if (typeof userAgent !== 'string' || !isValidClearanceUserAgent(userAgent)) {
            return failure('failed');
          }
          return { ok: true, cookies, userAgent } satisfies ProviderClearanceSolveResult;
        })
        .catch(() => failure(controller.signal.aborted ? 'timeout' : 'failed'))
        .finally(() => {
          if (timer !== undefined) clearTimeout(timer);
        });
      return Promise.race([work, timedOut.then((reason) => failure(reason))]);
    },
  };
}
