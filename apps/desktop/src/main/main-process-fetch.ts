import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

import { isBlockedIpAddress, isBlockedNetworkHost } from '@app/platform';
import type { NetworkFetchResult } from '@app/platform';
import { webTrafficHeaders } from '@app/shared';

export const MAX_REDIRECTS = 5;
/**
 * Cap one buffered body so a hostile host cannot exhaust main-process memory.
 * Redirect and error responses are aborted before their body is read, so only
 * one body is ever buffered: this per-response cap is also the aggregate cap.
 */
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
/** Bound one hop so a silent socket cannot leave the IPC handler pending forever. */
const HOP_TIMEOUT_MS = 30_000;
/** Bound validation plus the redirect chain; six hops alone could run 3 minutes. */
export const REQUEST_TIMEOUT_MS = 60_000;

export type NetworkFailureCode =
  | 'network.invalid-url'
  | 'network.blocked-url'
  | 'network.blocked-address'
  | 'network.dns-failed'
  | 'network.redirect-limit'
  | 'network.redirect-refused'
  | 'network.cookie-limit'
  | 'network.request-denied'
  | 'network.body-too-large'
  | 'network.timeout'
  | 'network.empty-body'
  | 'network.http-status'
  | 'network.tls'
  | 'network.connect-refused'
  | 'network.reset'
  | 'network.transport-error';

/** A refusal or limit breach, carrying enough detail for main's log and a typed IPC error. */
export class NetworkFetchError extends Error {
  readonly code: NetworkFailureCode;
  readonly url: string | undefined;
  readonly address: string | undefined;
  /** The Node `err.code` (`CERT_*`, `ECONNRESET`, …) so the log keeps the cause. */
  readonly errno: string | undefined;
  /** What the server answered, so a missing image is not asked for again and again. */
  readonly status: number | undefined;

  constructor(
    code: NetworkFailureCode,
    message: string,
    options: {
      readonly url?: string;
      readonly address?: string;
      readonly errno?: string;
      readonly status?: number;
    } = {},
  ) {
    super(message);
    this.name = 'NetworkFetchError';
    this.code = code;
    this.url = options.url;
    this.address = options.address;
    this.errno = options.errno;
    this.status = options.status;
  }
}

interface NetworkRefusalEvent {
  readonly code: NetworkFailureCode;
  readonly url?: string;
  readonly address?: string;
  /** The Node errno behind the failure, kept for the log; never a secret. */
  readonly errno?: string;
}

/** Node's TLS/certificate failures all reach us as one of these families. */
const TLS_ERROR_CODE =
  /^(?:ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_VERIFY_LEAF_SIGNATURE$|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|EPROTO$)/;

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Turn whatever a socket, DNS lookup or TLS handshake threw into a typed failure.
 * Preserving the Node `err.code` is the point: "TLS certificate expired", "host
 * not found" and "connection reset" used to collapse into one opaque message.
 */
function transportFailureFor(
  error: unknown,
  context: { readonly url?: string; readonly address?: string } = {},
): NetworkFetchError {
  if (error instanceof NetworkFetchError) return error;
  const errno = errorCode(error);
  const mapped = (code: NetworkFailureCode, message: string): NetworkFetchError =>
    new NetworkFetchError(code, message, {
      ...(context.url !== undefined ? { url: context.url } : {}),
      ...(context.address !== undefined ? { address: context.address } : {}),
      ...(errno !== undefined ? { errno } : {}),
    });

  if (errno === undefined) return mapped('network.transport-error', 'Network request failed.');
  if (TLS_ERROR_CODE.test(errno)) {
    return mapped('network.tls', 'Network TLS handshake or certificate check failed.');
  }
  switch (errno) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'EAI_NONAME':
    case 'EAI_FAIL':
    case 'EAI_NODATA':
      return mapped('network.dns-failed', 'Network host could not be resolved.');
    case 'ECONNREFUSED':
      return mapped('network.connect-refused', 'Network connection was refused.');
    case 'ECONNRESET':
    case 'ECONNABORTED':
    case 'EPIPE':
      return mapped('network.reset', 'Network connection was reset.');
    case 'ETIMEDOUT':
    case 'ESOCKETTIMEDOUT':
      return mapped('network.timeout', 'Network request timed out.');
    default:
      return mapped('network.transport-error', 'Network request failed.');
  }
}

/**
 * Map a raw socket, DNS or TLS error to a typed failure. The node hop already
 * does this; the connection probe also accepts an injected hop, so it maps a
 * raw rejection the same way instead of treating it as an unknown cause.
 */
export function networkFailureFor(error: unknown): NetworkFetchError {
  return transportFailureFor(error);
}

/** Caller-controlled request shape; the hop still owns Host, framing and the address. */
export interface NetworkRequestInit {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /**
   * A probe only needs the status and headers: finish as soon as they arrive and
   * discard the body instead of buffering it. Defaults to reading it.
   */
  readonly readBody?: boolean;
  /**
   * Optional per-hop cookie state for a declared cookie capture chain. Each hop
   * reads matching cookies for its own URL and stores its Set-Cookie headers
   * against that hop's URL before the next hop, so a redirect cannot leak the
   * final host's cookies into an intermediate slot or forward a whole jar.
   */
  readonly cookieJar?: {
    readonly cookiesFor: (url: URL) => Promise<string | undefined>;
    readonly storeSetCookie: (
      url: URL,
      setCookie: string | readonly string[] | undefined,
    ) => Promise<void>;
  };
}

type HopCookieJar = NonNullable<NetworkRequestInit['cookieJar']>;

/** One pinned connection attempt: the address was validated immediately before use. */
export interface HopRequest extends NetworkRequestInit {
  readonly url: URL;
  readonly address: string;
  readonly family: 4 | 6;
  /** Absolute epoch millisecond deadline for this hop. */
  readonly deadline: number;
}

export type HopReply =
  | {
      readonly kind: 'response';
      readonly status: number;
      readonly headers: Readonly<Record<string, string | string[]>>;
      readonly body: Buffer;
      readonly finalUrl: string;
    }
  | {
      readonly kind: 'redirect';
      readonly location: string;
      readonly status: number;
      readonly headers?: Readonly<Record<string, string | string[]>>;
    };

export type RequestHop = (request: HopRequest) => Promise<HopReply>;

export interface NetworkTransportDeps {
  /** Resolves every address of a hostname so all of them can be checked before connecting. */
  readonly resolveHostAddresses: (hostname: string) => Promise<readonly string[]>;
  /** Injectable for tests; production uses Node's http/https with a pinned lookup. */
  readonly requestHop?: RequestHop;
  readonly log?: (event: NetworkRefusalEvent) => void;
}

export interface NetworkResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[]>>;
  readonly body: Buffer;
  readonly finalUrl: string;
}

/**
 * Resolve `work` by the absolute `deadline`, or `undefined` once it passes.
 * A lookup has no abort hook, so a hung one is abandoned; the attached rejection
 * handler keeps a late failure from becoming an unhandled rejection.
 */
export function settleByDeadline<T>(work: Promise<T>, deadline: number): Promise<T | undefined> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    void work.catch(() => undefined);
    return Promise.resolve(undefined);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), remaining);
  });
  return Promise.race([work.catch(() => undefined), expired]).finally(() => clearTimeout(timer));
}

/** Like `settleByDeadline`, but a failing `work` rejects instead of looking like a timeout. */
function raceDeadline<T>(work: Promise<T>, deadline: number): Promise<T | undefined> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    void work.catch(() => undefined);
    return Promise.resolve(undefined);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), remaining);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

function firstHeader(
  headers: Readonly<Record<string, string | string[]>>,
  name: string,
): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function normalizeHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) out[name.toLowerCase()] = value;
  }
  return out;
}

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

/** Parses an http(s) URL with no embedded credentials; anything else is refused. */
function parseHttpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username.length > 0 || url.password.length > 0) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

/**
 * Every resolved address must be public. A host that answers with one private
 * address is refused even if another answer looks public: the client could
 * otherwise pick the bad one.
 */
async function resolvePinnedAddress(
  url: URL,
  deps: NetworkTransportDeps,
  deadline: number,
): Promise<{ readonly address: string; readonly family: 4 | 6 }> {
  const hostname = hostnameOf(url);
  if (isBlockedNetworkHost(hostname)) {
    throw new NetworkFetchError('network.blocked-url', 'Network host is not public.', {
      url: url.toString(),
    });
  }

  const addresses = await raceDeadline(deps.resolveHostAddresses(hostname), deadline).catch(
    (error): never => {
      const errno = errorCode(error);
      throw new NetworkFetchError('network.dns-failed', 'DNS lookup failed.', {
        url: url.toString(),
        ...(errno !== undefined ? { errno } : {}),
      });
    },
  );
  if (addresses === undefined) {
    throw new NetworkFetchError('network.timeout', 'DNS lookup timed out.', {
      url: url.toString(),
    });
  }
  if (addresses.length === 0) {
    throw new NetworkFetchError('network.dns-failed', 'DNS lookup returned no address.', {
      url: url.toString(),
    });
  }

  for (const address of addresses) {
    const family = isIP(address);
    if (family === 0) {
      throw new NetworkFetchError('network.dns-failed', 'DNS lookup returned an invalid address.', {
        url: url.toString(),
      });
    }
    if (isBlockedIpAddress(address)) {
      throw new NetworkFetchError('network.blocked-address', 'Network address is not public.', {
        url: url.toString(),
        address,
      });
    }
  }

  const address = addresses[0]!;
  return { address, family: isIP(address) === 6 ? 6 : 4 };
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

type PinnedLookup = (
  hostname: string,
  options: { readonly all?: boolean },
  callback: LookupCallback,
) => void;

/**
 * A `lookup` that only ever answers the address the check approved, in both the
 * legacy (`address`, `family`) and `all: true` (`[{ address, family }]`) shapes.
 * The URL hostname is ignored, so a second DNS answer cannot move the socket.
 */
export function pinnedLookup(address: string, family: 4 | 6): PinnedLookup {
  return (_hostname, options, callback) => {
    if (options.all === true) {
      callback(null, [{ address, family }]);
      return;
    }
    callback(null, address, family);
  };
}

/**
 * One connection to a validated address. The URL's hostname stays in the
 * request (Host header, TLS SNI and certificate checks) while `lookup` returns
 * only the address checked a moment ago, so a second DNS answer cannot redirect
 * the socket. A fresh socket per hop (`agent: false`) keeps a pooled keep-alive
 * connection from outliving the address check.
 */
export const nodeRequestHop: RequestHop = (hop) =>
  new Promise<HopReply>((resolve, reject) => {
    const remaining = hop.deadline - Date.now();
    if (remaining <= 0) {
      reject(
        new NetworkFetchError('network.timeout', 'Network request timed out.', {
          url: hop.url.toString(),
        }),
      );
      return;
    }
    const hopTimeout = Math.min(HOP_TIMEOUT_MS, remaining);
    const isHttps = hop.url.protocol === 'https:';
    const hostname = hostnameOf(hop.url);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (reply: HopReply): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(reply);
    };
    const fail = (error: NetworkFetchError): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      reject(error);
    };

    const requestFn: typeof httpsRequest = isHttps
      ? httpsRequest
      : (httpRequest as unknown as typeof httpsRequest);
    const req = requestFn(
      hop.url,
      {
        method: hop.method ?? 'GET',
        headers: {
          // Standard web-browser headers so normal provider fetches do not trip crawler filters.
          ...webTrafficHeaders('any'),
          'accept-encoding': 'identity',
          ...hop.headers,
          // The hop owns these: the URL's host, and framing it computes itself.
          host: hop.url.host,
          ...(hop.body !== undefined
            ? { 'content-length': String(Buffer.byteLength(hop.body)) }
            : {}),
        },
        lookup: pinnedLookup(hop.address, hop.family) as never,
        family: hop.family,
        agent: false,
        ...(isHttps ? { servername: hostname } : {}),
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const headers = normalizeHeaders(response.headers);
        if (status >= 300 && status < 400) {
          const location = firstHeader(headers, 'location');
          response.resume();
          if (location === undefined) {
            finish({
              kind: 'response',
              status,
              headers,
              body: Buffer.alloc(0),
              finalUrl: hop.url.toString(),
            });
            return;
          }
          finish({ kind: 'redirect', location, status, headers });
          return;
        }

        if (hop.readBody === false || hop.method === 'HEAD') {
          // The probe only needs to know whether the host answered; a HEAD
          // response is headers-only. Drain and drop any body so a large page
          // cannot sit in main-process memory.
          response.resume();
          finish({
            kind: 'response',
            status,
            headers,
            body: Buffer.alloc(0),
            finalUrl: hop.url.toString(),
          });
          return;
        }

        const declared = Number(firstHeader(headers, 'content-length') ?? Number.NaN);
        if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
          req.destroy();
          fail(
            new NetworkFetchError('network.body-too-large', 'Network response is too large.', {
              url: hop.url.toString(),
            }),
          );
          return;
        }

        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          if (settled) return;
          bytes += chunk.byteLength;
          if (bytes > MAX_RESPONSE_BYTES) {
            req.destroy();
            fail(
              new NetworkFetchError('network.body-too-large', 'Network response is too large.', {
                url: hop.url.toString(),
              }),
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          finish({
            kind: 'response',
            status,
            headers,
            body: Buffer.concat(chunks, bytes),
            finalUrl: hop.url.toString(),
          });
        });
        response.on('error', (error) => {
          fail(
            transportFailureFor(error, {
              url: hop.url.toString(),
              address: hop.address,
            }),
          );
        });
        response.on('aborted', () => {
          fail(
            new NetworkFetchError('network.reset', 'Network response was aborted.', {
              url: hop.url.toString(),
              address: hop.address,
            }),
          );
        });
      },
    );

    timer = setTimeout(() => {
      req.destroy();
      fail(
        new NetworkFetchError('network.timeout', 'Network request timed out.', {
          url: hop.url.toString(),
        }),
      );
    }, hopTimeout);

    req.on('error', (error) => {
      fail(
        transportFailureFor(error, {
          url: hop.url.toString(),
          address: hop.address,
        }),
      );
    });
    req.end(hop.body);
  });

const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);
const CONTEXT_HEADERS = new Set(['referer', 'origin']);

/**
 * Context headers are stripped on every redirect before reauthorization; a
 * credential header is kept only on a same-origin redirect. A cross-origin
 * redirect never carries state to the new authority.
 */
function headersForRedirect(
  headers: Readonly<Record<string, string>>,
  sameOrigin: boolean,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => {
      const lower = name.toLowerCase();
      if (CONTEXT_HEADERS.has(lower)) return false;
      if (!sameOrigin && CREDENTIAL_HEADERS.has(lower)) return false;
      return true;
    }),
  );
}

function redirectTarget(location: string, base: URL): URL | undefined {
  try {
    return parseHttpUrl(new URL(location, base).toString());
  } catch {
    return undefined;
  }
}

async function headersForHop(
  headers: Readonly<Record<string, string>> | undefined,
  target: URL,
  jar: HopCookieJar | undefined,
): Promise<Readonly<Record<string, string>> | undefined> {
  if (jar === undefined) return headers;
  const jarCookies = await jar.cookiesFor(target);
  if (jarCookies === undefined) return headers;
  if (headers === undefined) return { cookie: jarCookies };
  let cookieKey: string | undefined;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'cookie') {
      cookieKey = key;
      break;
    }
  }
  if (cookieKey === undefined) return { ...headers, cookie: jarCookies };
  const existing = headers[cookieKey] ?? '';
  return {
    ...headers,
    [cookieKey]: existing.length > 0 ? `${jarCookies}; ${existing}` : jarCookies,
  };
}

async function captureHopSetCookie(
  jar: HopCookieJar | undefined,
  hopUrl: URL,
  headers: Readonly<Record<string, string | string[]>> | undefined,
): Promise<void> {
  if (jar === undefined || headers === undefined) return;
  let setCookie: string | readonly string[] | undefined;
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === 'set-cookie') {
      setCookie = value;
      break;
    }
  }
  if (setCookie === undefined) return;
  await jar.storeSetCookie(hopUrl, setCookie);
}

/**
 * Fetch one resource under a caller-supplied URL policy. `isAllowedUrl` runs
 * before every hop, including each redirect target, so a public URL cannot
 * bounce the fetch to a host the caller did not allow. Every hop also resolves
 * and validates the address it connects to.
 */
export async function fetchNetworkResponse(
  url: string,
  isAllowedUrl: (url: string) => Promise<boolean>,
  deps: NetworkTransportDeps,
  deadline = Date.now() + REQUEST_TIMEOUT_MS,
  init: NetworkRequestInit = {},
): Promise<NetworkResponse> {
  let method = init.method ?? 'GET';
  let body = init.body;
  let headers = init.headers;
  let target = parseHttpUrl(url);
  if (target === undefined) {
    throw new NetworkFetchError('network.invalid-url', 'Network target is not an http(s) URL.', {
      url,
    });
  }
  const hop = deps.requestHop ?? nodeRequestHop;

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const allowed = await settleByDeadline(isAllowedUrl(target.toString()), deadline);
    if (allowed !== true) {
      throw new NetworkFetchError('network.blocked-url', 'Network target is not allowed.', {
        url: target.toString(),
      });
    }
    const pinned = await resolvePinnedAddress(target, deps, deadline);
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new NetworkFetchError('network.timeout', 'Network request timed out.', {
        url: target.toString(),
      });
    }

    const hopHeaders = await headersForHop(headers, target, init.cookieJar);
    const reply = await raceDeadline(
      hop({
        url: target,
        address: pinned.address,
        family: pinned.family,
        deadline: Math.min(deadline, Date.now() + Math.min(HOP_TIMEOUT_MS, remaining)),
        ...(hopHeaders !== undefined ? { headers: hopHeaders } : {}),
        method,
        ...(body !== undefined ? { body } : {}),
        ...(init.readBody !== undefined
          ? { readBody: init.readBody }
          : method === 'HEAD'
            ? { readBody: false }
            : {}),
      }),
      deadline,
    );
    if (reply === undefined) {
      throw new NetworkFetchError('network.timeout', 'Network request timed out.', {
        url: target.toString(),
      });
    }

    if (reply.kind === 'response') {
      if (reply.body.byteLength > MAX_RESPONSE_BYTES) {
        throw new NetworkFetchError('network.body-too-large', 'Network response is too large.', {
          url: reply.finalUrl,
        });
      }
      await captureHopSetCookie(init.cookieJar, target, reply.headers);
      return {
        status: reply.status,
        headers: reply.headers,
        body: reply.body,
        finalUrl: reply.finalUrl,
      };
    }

    // A non-idempotent POST is never automatically replayed or downgraded on a
    // redirect: 301/302/303/307/308 all stop before a second hop. GET and HEAD
    // keep their own method (HEAD is never turned into GET) and carry no body.
    if (method === 'POST') {
      throw new NetworkFetchError(
        'network.redirect-refused',
        'POST redirects are refused; non-idempotent requests are not replayed.',
        { url: target.toString() },
      );
    }
    if (redirects === MAX_REDIRECTS) {
      throw new NetworkFetchError('network.redirect-limit', 'Too many redirects.', {
        url: target.toString(),
      });
    }
    const next = redirectTarget(reply.location, target);
    if (next === undefined) {
      throw new NetworkFetchError('network.invalid-url', 'Redirect target is not an http(s) URL.', {
        url: target.toString(),
      });
    }
    // A redirect may not drop TLS: whatever the first hop sent over HTTPS would
    // otherwise travel in clear text, and an allowed host could be spoofed on the wire.
    if (target.protocol === 'https:' && next.protocol === 'http:') {
      throw new NetworkFetchError('network.blocked-url', 'Redirect downgrades HTTPS to HTTP.', {
        url: next.toString(),
      });
    }
    // Capture the redirect hop's cookies against that hop's URL before the next
    // hop builds its Cookie header from the updated jar. Refused POST redirects
    // return above without reaching this capture, so they cannot mutate state.
    await captureHopSetCookie(init.cookieJar, target, reply.headers);
    if (headers !== undefined) {
      headers = headersForRedirect(headers, next.origin === target.origin);
    }
    if (method === 'HEAD') {
      body = undefined;
    } else if (reply.status === 303 || (reply.status !== 307 && reply.status !== 308)) {
      method = 'GET';
      body = undefined;
    }
    target = next;
  }

  throw new NetworkFetchError('network.redirect-limit', 'Too many redirects.', { url });
}

/** A 2xx response with a non-empty body; the shape the page and cover caches need. */
export async function fetchMainProcessBytes(
  url: string,
  isAllowedUrl: (url: string) => Promise<boolean>,
  deps: NetworkTransportDeps,
  deadline = Date.now() + REQUEST_TIMEOUT_MS,
  init: Pick<NetworkRequestInit, 'headers'> = {},
): Promise<NetworkFetchResult> {
  const response = await fetchNetworkResponse(url, isAllowedUrl, deps, deadline, init);
  if (response.status < 200 || response.status >= 300) {
    throw new NetworkFetchError(
      'network.http-status',
      `Network response was HTTP ${response.status}.`,
      {
        url: response.finalUrl,
        status: response.status,
      },
    );
  }
  if (response.body.byteLength === 0) {
    throw new NetworkFetchError('network.empty-body', 'Network response had no body.', {
      url: response.finalUrl,
    });
  }
  const data = response.body;
  return {
    data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
    mimeType: firstHeader(response.headers, 'content-type') ?? 'application/octet-stream',
  };
}

/** Runs a transport call and reports every refusal to main's log, then rethrows. */
export async function withRefusalLog<T>(
  deps: NetworkTransportDeps,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof NetworkFetchError) {
      deps.log?.({
        code: error.code,
        ...(error.url !== undefined ? { url: error.url } : {}),
        ...(error.address !== undefined ? { address: error.address } : {}),
        ...(error.errno !== undefined ? { errno: error.errno } : {}),
      });
    }
    throw error;
  }
}
