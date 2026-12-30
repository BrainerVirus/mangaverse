import {
  err,
  isProviderDomainPattern,
  ok,
  providerDomainsAllowHost,
  createAppError,
  type AppError,
  type AppResult,
  type ConnectionProbeResult,
} from '@app/shared';
import { detectWebCapabilities } from './capabilities.js';
import { deleteWebBlob, getWebBlob, listWebBlobKeys, putWebBlob } from './blob-storage-web.js';
import { firstConcreteHost, NEUTRAL_PROBE_HOST, PROBE_TIMEOUT_MS } from './network-probe.js';
import {
  fetchNetworkBytes,
  fetchWithCheckedRedirects,
  NETWORK_FETCH_TIMEOUT_MS,
  type CheckedRedirectOutcome,
} from './network-fetch.js';
import { fetchThroughGateway } from './gateway.js';
import { createGatewayPacer } from './gateway-pacer.js';
import {
  isStorageFullFailure,
  platformCancelled,
  platformGatewayRefused,
  platformInvalidUrl,
  platformIoFailed,
  platformPermissionDenied,
  platformStorageFull,
  platformUnsupported,
} from './errors.js';
import type {
  PlatformAdapter,
  PlatformCapabilities,
  PlatformDiagnosticsSnapshot,
  PlatformFileOpenOptions,
  PlatformFileSaveOptions,
  PlatformFileResult,
  PlatformInstallPromptState,
  PlatformNetworkFetchResult,
  PlatformProviderRequest,
  PlatformProviderResponse,
  PlatformStorageEstimate,
  ProviderNetworkRefusal,
  ProviderNetworkRegistration,
  WebGatewayConfig,
  WebPlatformEnvironment,
} from './types.js';
import { isSafeExternalUrl } from './url-protocol.js';

/**
 * The browser's provider allowlist: the same manifest domains main keeps on
 * desktop, held in this page. `syncProviderNetworkAllowlist` already sends the
 * installed providers here; web now enforces the snapshot on its own requests.
 * Module-level so every adapter instance (diagnostics, cache, provider runtime)
 * sees the last snapshot the app synced.
 */
const providerDomainsByProvider = new Map<string, readonly string[]>();
/** Providers whose registration names a reviewed gateway identity (S14). */
type GatewayIdentity = NonNullable<ProviderNetworkRegistration['gateway']>;
const gatewayByProvider = new Map<string, GatewayIdentity>();
/** Shared by every adapter instance: the gateway counts one account, not one adapter. */
const gatewayPacer = createGatewayPacer();

function requiresGateway(providerId: string): boolean {
  return gatewayByProvider.get(normalizeProviderId(providerId))?.required === true;
}

/** A gateway-eligible provider: the config plus its server-checked lookup keys. */
interface GatewayTarget {
  readonly config: WebGatewayConfig;
  readonly providerId: string;
  readonly version?: string;
  readonly digest?: string;
}

/** A gateway request's target with the session token it sends. */
interface GatewayAccess extends GatewayTarget {
  readonly accessToken: string;
}

/**
 * The token source may take a hint that the token it last answered was refused. The
 * session holder then looks again (and forces a refresh where it can) instead of
 * handing back the same value; a source declared `()` ignores the argument harmlessly.
 */
type GatewayTokenSource = (options?: {
  readonly refusedToken?: string;
}) => string | undefined | Promise<string | undefined>;

/**
 * The gateway refused the session token. It is a typed code the UI can branch on to
 * offer sign-in, distinct from a provider network failure, and it is never retried:
 * the request here already spent its one refresh.
 */
function gatewaySessionExpired(): AppError {
  return createAppError({
    code: 'platform.session-expired',
    message: 'Your sync session expired. Sign in again.',
    retryable: false,
  });
}

/**
 * One gateway request, with the 401 recovery (#504 round 2). A token the page still
 * believes valid can be refused because the session expired server-side or another tab
 * rotated it. Ask the token source once for a replacement of exactly that token and
 * retry once: success serves content, and a second 401 (or the same/no token) ends as
 * the typed session-expired failure, never another round.
 */
type GatewayAttempt =
  | { readonly kind: 'response'; readonly response: Response }
  | { readonly kind: 'expired' };

async function gatewayAttempt(
  access: GatewayAccess,
  input: {
    readonly targetUrl: string;
    readonly accessToken: string;
    readonly operation?: string;
    readonly method?: 'GET' | 'POST';
    readonly body?: string;
    readonly contentType?: string;
    readonly signal: AbortSignal;
  },
  fetchImpl: typeof fetch,
): Promise<GatewayAttempt> {
  const send = (accessToken: string) =>
    fetchThroughGateway(access.config, {
      targetUrl: input.targetUrl,
      providerId: access.providerId,
      ...(access.version !== undefined ? { version: access.version } : {}),
      ...(access.digest !== undefined ? { digest: access.digest } : {}),
      ...(input.operation !== undefined ? { operation: input.operation } : {}),
      ...(input.method !== undefined ? { method: input.method } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.contentType !== undefined ? { contentType: input.contentType } : {}),
      accessToken,
      fetchImpl,
      signal: input.signal,
    });
  const first = await send(input.accessToken);
  if (first.status !== 401) return { kind: 'response', response: first };
  if (first.body !== null) await first.body.cancel().catch(() => undefined);
  const source = access.config.getAccessToken as GatewayTokenSource;
  const replacement = await Promise.resolve()
    .then(() => source({ refusedToken: input.accessToken }))
    .catch(() => undefined);
  if (replacement === undefined || replacement.length === 0 || replacement === input.accessToken) {
    return { kind: 'expired' };
  }
  const second = await send(replacement);
  if (second.status !== 401) return { kind: 'response', response: second };
  if (second.body !== null) await second.body.cancel().catch(() => undefined);
  return { kind: 'expired' };
}

function normalizeProviderId(providerId: string): string {
  return providerId.trim().toLowerCase();
}

function normalizeProviderDomains(domains: readonly string[]): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const domain of domains) {
    const normalized = domain.trim().toLowerCase();
    if (!isProviderDomainPattern(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function providerHostOf(url: string): string | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
  if (parsed.username.length > 0 || parsed.password.length > 0) return undefined;
  return parsed.hostname.replace(/^\[|\]$/g, '');
}

/** The host to log for a refused redirect; the browser hides some targets entirely. */
function refusedHost(target: string | undefined): string {
  if (target === undefined) return '(opaque-redirect)';
  return providerHostOf(target) ?? '(invalid)';
}

function isProviderHostAllowed(providerId: string, url: string): boolean {
  const domains = providerDomainsByProvider.get(normalizeProviderId(providerId));
  if (domains === undefined || domains.length === 0) return false;
  const host = providerHostOf(url);
  return host !== undefined && providerDomainsAllowHost(domains, host);
}

function normalizeGatewayIdentity(
  value: ProviderNetworkRegistration['gateway'],
): GatewayIdentity | undefined {
  if (value === undefined) return undefined;
  const version =
    typeof value.version === 'string' &&
    value.version.trim().length > 0 &&
    value.version.length <= 64
      ? value.version.trim()
      : undefined;
  const digest =
    typeof value.digest === 'string' && /^[a-f0-9]{64}$/.test(value.digest.toLowerCase())
      ? value.digest.toLowerCase()
      : undefined;
  return {
    ...(value.required === true ? { required: true } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(digest !== undefined ? { digest } : {}),
  };
}

function replaceProviderDomains(providers: readonly ProviderNetworkRegistration[]): void {
  const next = new Map<string, readonly string[]>();
  const nextGateway = new Map<string, GatewayIdentity>();
  for (const registration of providers) {
    const providerId = normalizeProviderId(registration.providerId);
    next.set(providerId, normalizeProviderDomains(registration.domains));
    const identity = normalizeGatewayIdentity(registration.gateway);
    if (identity !== undefined) nextGateway.set(providerId, identity);
  }
  providerDomainsByProvider.clear();
  gatewayByProvider.clear();
  for (const [providerId, domains] of next) {
    providerDomainsByProvider.set(providerId, domains);
  }
  for (const [providerId, identity] of nextGateway) {
    gatewayByProvider.set(providerId, identity);
  }
}

/**
 * Refusals that are the gateway's own. `redirect_not_allowed` is left out: the site
 * moved to another domain, so it stays an HTTP 403 of the source.
 */
const GATEWAY_REFUSAL_ERRORS = new Set<string>([
  'plan_required',
  'plan_not_found',
  'plan_mismatch',
  'plan_verification_failed',
  'policy_unavailable',
  'route_disabled',
  'plan_denied',
  'not_available',
  'gateway_disabled',
  'gateway_unavailable',
  'limiter_unavailable',
  'budget_reached',
  'rate_limited',
  'not_invited',
  'session_revoked',
  'auth_unavailable',
  'not_configured',
]);

interface GatewayRefusalFields {
  readonly source?: string;
  readonly scope?: string;
  readonly host?: string;
  readonly endpoint?: string;
  readonly retryAfterMs?: number;
  readonly retryAfterSeconds?: number;
}

function boundedField(value: unknown, maxLength: number, allowSlash: boolean): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return undefined;
  // Diagnostics only: an endpoint or host never carries credentials or schemes.
  const forbidden = allowSlash ? /[\s@]/ : /[\s/@:]/;
  if (forbidden.test(trimmed)) return undefined;
  return trimmed;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** `Retry-After` as delta seconds or an HTTP date, in milliseconds, or undefined. */
function retryAfterHeaderMs(headers: Headers | undefined, nowMs = Date.now()): number | undefined {
  const raw = headers?.get('retry-after')?.trim();
  if (raw === undefined || raw.length === 0) return undefined;
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const dateMs = Date.parse(raw);
  if (Number.isNaN(dateMs)) return undefined;
  return Math.max(0, dateMs - nowMs);
}

function refusalFieldsFrom(
  parsed: Readonly<Record<string, unknown>>,
  headers: Headers | undefined,
): GatewayRefusalFields {
  const source = boundedField(parsed.source, 64, false);
  const scope = boundedField(parsed.scope, 64, false);
  const host = boundedField(parsed.host, 253, false);
  const endpoint = boundedField(parsed.endpoint, 128, true);
  const bodyMs = nonNegativeNumber(parsed.retryAfterMs);
  const bodySeconds = nonNegativeNumber(parsed.retryAfterSeconds);
  const headerMs = retryAfterHeaderMs(headers);
  const candidates = [
    ...(bodyMs !== undefined ? [bodyMs] : []),
    ...(bodySeconds !== undefined ? [bodySeconds * 1000] : []),
    ...(headerMs !== undefined ? [headerMs] : []),
  ];
  // Honor the longest horizon the response named; never resume earlier.
  const retryAfterMs = candidates.length > 0 ? Math.round(Math.max(...candidates)) : undefined;
  // Seconds follow the honored horizon so the copy and details never disagree.
  const retryAfterSeconds =
    retryAfterMs !== undefined
      ? Math.ceil(retryAfterMs / 1000)
      : bodySeconds !== undefined
        ? bodySeconds
        : undefined;
  return {
    ...(source !== undefined ? { source } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

function isSharedGatewayScope(scope: string | undefined): boolean {
  return (
    scope === 'host_rate' ||
    scope === 'endpoint_parked' ||
    scope === 'upstream' ||
    scope === 'budget'
  );
}

function gatewayRefusalMessage(error: string, fields: GatewayRefusalFields = {}): string {
  if (error === 'rate_limited' || error === 'budget_reached') {
    const seconds = fields.retryAfterSeconds;
    const wait = seconds !== undefined ? `Try again in ${seconds}s.` : 'Try again later.';
    if (fields.source === 'upstream_mangadex') {
      return `MangaDex is limiting requests. ${wait}`;
    }
    if (isSharedGatewayScope(fields.scope) || error === 'budget_reached') {
      return seconds !== undefined
        ? `The shared gateway is at its limit right now. ${wait}`
        : 'The shared gateway is busy or at its limit. Try again later.';
    }
    if (fields.scope === 'user_rate' || fields.scope === 'user_daily') {
      return `Your shared gateway allowance is used up. ${wait}`;
    }
    return `The shared gateway is busy or at its limit. ${wait}`;
  }
  if (
    error === 'gateway_unavailable' ||
    error === 'gateway_disabled' ||
    error === 'limiter_unavailable' ||
    error === 'policy_unavailable' ||
    error === 'auth_unavailable' ||
    error === 'not_configured'
  ) {
    return 'The source gateway is unavailable. Try again later.';
  }
  if (error === 'not_invited' || error === 'session_revoked') {
    return 'This account is not active for the gateway.';
  }
  return "This source isn't available on web right now.";
}

async function gatewayRefusalFromResponse(
  status: number,
  bodyText: string,
  headers?: Headers,
): Promise<AppError | undefined> {
  if (status < 400) return undefined;
  const parsed = await Promise.resolve()
    .then(() => JSON.parse(bodyText) as unknown)
    .catch(() => undefined);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const error = (parsed as { readonly error?: unknown }).error;
  if (typeof error !== 'string' || !GATEWAY_REFUSAL_ERRORS.has(error)) return undefined;
  const fields = refusalFieldsFrom(parsed as Readonly<Record<string, unknown>>, headers);
  return platformGatewayRefused(gatewayRefusalMessage(error, fields), {
    status,
    gatewayError: error,
    ...fields,
  });
}

function deriveWebEnvironment(): WebPlatformEnvironment {
  if (typeof globalThis.window === 'undefined' || typeof globalThis.document === 'undefined') {
    return {};
  }

  const w = globalThis.window;
  const doc = globalThis.document;

  return {
    getDocumentElement: () => doc.documentElement,
    requestFullscreen: (el: Element) => {
      const anyEl = el as HTMLElement & {
        requestFullscreen?: () => Promise<void>;
        webkitRequestFullscreen?: () => Promise<void>;
      };
      const fn = anyEl.requestFullscreen ?? anyEl.webkitRequestFullscreen;
      if (!fn) {
        return Promise.reject(new Error('requestFullscreen unsupported'));
      }
      return fn.call(anyEl);
    },
    exitFullscreen: () => {
      const anyDoc = doc as Document & {
        exitFullscreen?: () => Promise<void>;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const fn = anyDoc.exitFullscreen ?? anyDoc.webkitExitFullscreen;
      if (!fn) {
        return Promise.reject(new Error('exitFullscreen unsupported'));
      }
      return fn.call(anyDoc);
    },
    getFullscreenElement: () => doc.fullscreenElement,
    ...(globalThis.navigator?.clipboard
      ? {
          navigatorClipboard: {
            readText: () => globalThis.navigator!.clipboard!.readText(),
            writeText: (text: string) => globalThis.navigator!.clipboard!.writeText(text),
          },
        }
      : {}),
    windowOpen: (url: string) => {
      w.open(url, '_blank', 'noopener,noreferrer');
    },
    locationAssign: (url: string) => {
      w.location.assign(url);
    },
    createObjectUrl: (blob: Blob) => URL.createObjectURL(blob),
    revokeObjectUrl: (url: string) => URL.revokeObjectURL(url),
    createDownload: (filename: string, href: string) => {
      const a = doc.createElement('a');
      a.href = href;
      a.download = filename;
      a.rel = 'noopener';
      a.click();
    },
    ...(typeof globalThis.navigator === 'object' &&
    globalThis.navigator !== null &&
    'registerProtocolHandler' in globalThis.navigator
      ? {
          getRegisterProtocolHandler: () =>
            globalThis.navigator.registerProtocolHandler.bind(globalThis.navigator),
        }
      : {}),
    ...(typeof globalThis.localStorage !== 'undefined'
      ? {
          localStorage: {
            getItem: (key: string) => globalThis.localStorage.getItem(key),
            setItem: (key: string, value: string) => globalThis.localStorage.setItem(key, value),
            removeItem: (key: string) => globalThis.localStorage.removeItem(key),
          },
        }
      : {}),
    ...(typeof globalThis.navigator !== 'undefined' && 'storage' in globalThis.navigator
      ? {
          storageManager: {
            estimate: () =>
              (globalThis.navigator as Navigator & { storage: StorageManager }).storage.estimate(),
            persist: () =>
              (globalThis.navigator as Navigator & { storage: StorageManager }).storage.persist(),
            persisted: () =>
              (globalThis.navigator as Navigator & { storage: StorageManager }).storage.persisted(),
          },
        }
      : {}),
    ...(typeof globalThis.indexedDB !== 'undefined' ? { indexedDB: globalThis.indexedDB } : {}),
    ...(typeof globalThis.navigator !== 'undefined'
      ? { isOnline: () => globalThis.navigator.onLine }
      : {}),
  };
}

/**
 * Browser defaults, with an injected environment layered on top. Passing a partial
 * environment (for example only a refusal sink) must not erase storage, IndexedDB,
 * object URLs or the other derived browser dependencies.
 */
function resolveWebEnvironment(environment?: WebPlatformEnvironment): WebPlatformEnvironment {
  const derived = deriveWebEnvironment();
  return environment === undefined ? derived : { ...derived, ...environment };
}

export function createWebPlatformAdapter(environment?: WebPlatformEnvironment): PlatformAdapter {
  const env = resolveWebEnvironment(environment);
  const reportRefusal = (refusal: ProviderNetworkRefusal): void => {
    env.onProviderRequestRefused?.(refusal);
  };

  /**
   * The gateway config for one provider, or undefined when the provider is not
   * approved for the web or no gateway is configured. Synchronous and free: the
   * token is only asked for once a gateway request is actually about to be made.
   */
  const gatewayConfigFor = (providerId: string): GatewayTarget | undefined => {
    const config = env.gateway;
    if (config === undefined || config.url.trim().length === 0) return undefined;
    const normalized = normalizeProviderId(providerId);
    const identity = gatewayByProvider.get(normalized);
    if (identity === undefined) return undefined;
    return {
      config,
      providerId: normalized,
      ...(identity.version !== undefined ? { version: identity.version } : {}),
      ...(identity.digest !== undefined ? { digest: identity.digest } : {}),
    };
  };

  /**
   * The gateway with the session token, or undefined when the user is signed out or
   * the token source fails. The gateway re-checks approval, config and auth
   * server-side; this only avoids a doomed request.
   */
  const gatewayAccess = async (
    target: GatewayTarget | undefined,
  ): Promise<GatewayAccess | undefined> => {
    if (target === undefined) return undefined;
    const accessToken = await Promise.resolve()
      .then(() => target.config.getAccessToken())
      .catch(() => undefined);
    if (accessToken === undefined || accessToken.length === 0) return undefined;
    return { ...target, accessToken };
  };

  const sharedFetch =
    env.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));

  function isSignalAborted(signal: AbortSignal | undefined): boolean {
    return signal?.aborted === true;
  }

  function contentTypeHeaderOf(
    headers: Readonly<Record<string, string>> | undefined,
  ): string | undefined {
    if (headers === undefined) return undefined;
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === 'content-type' && value.trim().length > 0) {
        return value.trim();
      }
    }
    return undefined;
  }

  function providerRequestThroughGateway(
    input: PlatformProviderRequest,
    access: GatewayAccess,
  ): Promise<AppResult<PlatformProviderResponse>> {
    if (isSignalAborted(input.signal)) {
      return Promise.resolve(err(platformCancelled('The provider request was cancelled.')));
    }
    const controller = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => controller.abort();
    input.signal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, input.timeoutMs ?? 30_000);
    const contentType = input.method === 'POST' ? contentTypeHeaderOf(input.headers) : undefined;
    return gatewayAttempt(
      access,
      {
        targetUrl: input.url,
        accessToken: access.accessToken,
        ...(input.operation !== undefined ? { operation: input.operation } : {}),
        ...(input.method === 'POST' ? { method: 'POST' as const } : {}),
        ...(input.method === 'POST' && input.body !== undefined ? { body: input.body } : {}),
        ...(contentType !== undefined ? { contentType } : {}),
        signal: controller.signal,
      },
      sharedFetch,
    )
      .then(async (attempt): Promise<AppResult<PlatformProviderResponse>> => {
        if (attempt.kind === 'expired') return err(gatewaySessionExpired());
        const response = attempt.response;
        const bodyText = await response.text();
        const refusal = await gatewayRefusalFromResponse(
          response.status,
          bodyText,
          response.headers,
        );
        if (refusal !== undefined) return err(refusal);
        const headers: Record<string, string> = {};
        response.headers.forEach((value, name) => {
          headers[name.toLowerCase()] = value;
        });
        return ok({
          status: response.status,
          headers,
          bodyText,
          // The gateway follows redirects itself; the request URL is the target.
          finalUrl: input.url,
        });
      })
      .catch((error: unknown) => {
        if (isSignalAborted(input.signal)) {
          return err(platformCancelled('The provider request was cancelled.'));
        }
        if (timedOut) {
          return err(
            createAppError({
              code: 'network.timeout',
              message: 'Provider request timed out through the gateway.',
              retryable: true,
            }),
          );
        }
        if (error instanceof TypeError) {
          return err(
            createAppError({
              code: 'network.reset',
              message: 'Provider request failed through the gateway.',
              retryable: true,
              cause: error,
            }),
          );
        }
        return err(platformIoFailed('Provider request failed through the gateway.', error));
      })
      .finally(() => {
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', onCallerAbort);
      });
  }

  function fetchBytesThroughGateway(
    url: string,
    access: GatewayAccess,
    operation?: 'cover' | 'page',
  ): Promise<AppResult<PlatformNetworkFetchResult | undefined>> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, NETWORK_FETCH_TIMEOUT_MS);
    return gatewayAttempt(
      access,
      {
        targetUrl: url,
        accessToken: access.accessToken,
        ...(operation !== undefined ? { operation } : {}),
        signal: controller.signal,
      },
      sharedFetch,
    )
      .then(async (attempt): Promise<AppResult<PlatformNetworkFetchResult | undefined>> => {
        if (attempt.kind === 'expired') return err(gatewaySessionExpired());
        const response = attempt.response;
        if (!response.ok) {
          const bodyText = await response.text();
          const refusal = await gatewayRefusalFromResponse(
            response.status,
            bodyText,
            response.headers,
          );
          if (refusal !== undefined) return err(refusal);
          // A missing image says so, or it would be asked for again and again.
          const missing = response.status === 404 || response.status === 410;
          if (missing || response.status >= 500) {
            return err(
              createAppError({
                code: 'network.http-status',
                message: `Image request failed with HTTP ${response.status}.`,
                retryable: !missing,
                details: { status: response.status },
              }),
            );
          }
          return ok(undefined);
        }
        const data = await response.arrayBuffer();
        if (data.byteLength === 0) return ok(undefined);
        return ok({
          data,
          mimeType: response.headers.get('content-type') ?? 'application/octet-stream',
        });
      })
      .catch((error: unknown) => {
        if (timedOut) {
          return err(
            createAppError({
              code: 'network.timeout',
              message: 'Image request timed out through the gateway.',
              retryable: true,
            }),
          );
        }
        return err(
          createAppError({
            code: 'network.reset',
            message: 'Image request failed through the gateway.',
            retryable: true,
            cause: error,
          }),
        );
      })
      .finally(() => clearTimeout(timer));
  }

  const capabilitiesSnapshot = (): PlatformCapabilities => {
    const derivedProbe: WebPlatformEnvironment['capabilityProbe'] = {
      hasClipboardRead: Boolean(env.navigatorClipboard?.readText),
      hasClipboardWrite: Boolean(env.navigatorClipboard?.writeText),
      fullscreenEnabled: Boolean(env.requestFullscreen && env.exitFullscreen),
      hasRegisterProtocolHandler: Boolean(env.getRegisterProtocolHandler?.()),
      installPromptObservable: Boolean(
        env.getInstallPromptAvailable || env.subscribeBeforeInstallPrompt,
      ),
      isSecureContext: Boolean(globalThis.isSecureContext),
      hasLocalStorage: Boolean(env.localStorage),
      hasStorageEstimate: Boolean(env.storageManager?.estimate),
      hasStoragePersist: Boolean(env.storageManager?.persist),
      hasDownload: Boolean(env.createObjectUrl && env.revokeObjectUrl && env.createDownload),
    };
    return detectWebCapabilities({ ...derivedProbe, ...env.capabilityProbe });
  };

  let installPromptHandler: { prompt: () => Promise<void> } | null = null;
  env.subscribeBeforeInstallPrompt?.((event) => {
    installPromptHandler = event;
  });

  return {
    capabilities: async () => ok(capabilitiesSnapshot()),

    clipboard: {
      readText: async () => {
        if (!env.navigatorClipboard?.readText) {
          return err(platformUnsupported('Clipboard read is not available in this browser.'));
        }
        try {
          return ok(await env.navigatorClipboard.readText());
        } catch {
          return err(platformPermissionDenied('Clipboard read was denied.'));
        }
      },
      writeText: async (text: string) => {
        if (!env.navigatorClipboard?.writeText) {
          return err(platformUnsupported('Clipboard write is not available in this browser.'));
        }
        try {
          await env.navigatorClipboard.writeText(text);
          return ok(undefined);
        } catch {
          return err(platformPermissionDenied('Clipboard write was denied.'));
        }
      },
    },

    files: {
      openTextFile: async (_options: PlatformFileOpenOptions) =>
        err(
          platformUnsupported(
            'Native file open is not available in the browser. Provide a file input in the UI and read the file in app code.',
          ),
        ),
      saveTextFile: async (options: PlatformFileSaveOptions) => {
        if (!env.createObjectUrl || !env.revokeObjectUrl || !env.createDownload) {
          return err(
            platformUnsupported('File download APIs are not available in this environment.'),
          );
        }
        try {
          const blob = new Blob([options.content], { type: 'text/plain;charset=utf-8' });
          const href = env.createObjectUrl(blob);
          try {
            const name = options.suggestedName ?? 'download.txt';
            env.createDownload(name, href);
          } finally {
            env.revokeObjectUrl(href);
          }
          const result: PlatformFileResult = { content: options.content };
          return ok(result);
        } catch {
          return err(platformUnsupported('Could not start download.'));
        }
      },
    },

    fullscreen: {
      enter: async () => {
        const el = env.getDocumentElement?.() ?? null;
        if (!el || !env.requestFullscreen) {
          return err(platformUnsupported('Fullscreen is not available in this browser.'));
        }
        try {
          await env.requestFullscreen(el);
          return ok(undefined);
        } catch {
          return err(platformPermissionDenied('Fullscreen request was denied.'));
        }
      },
      exit: async () => {
        if (!env.exitFullscreen) {
          return err(platformUnsupported('Fullscreen exit is not available in this browser.'));
        }
        try {
          await env.exitFullscreen();
          return ok(undefined);
        } catch {
          return err(platformUnsupported('Could not exit fullscreen.'));
        }
      },
      isActive: async () => {
        const fs = env.getFullscreenElement?.() ?? null;
        return ok(Boolean(fs));
      },
    },

    protocol: {
      getPendingInstallUrl: async () => ok(null),
      canHandleInstallLinks: async () => ok(Boolean(env.getRegisterProtocolHandler?.())),
    },

    externalLinks: {
      open: async (url: string) => {
        if (!isSafeExternalUrl(url)) {
          return err(platformInvalidUrl('Only http and https URLs can be opened.'));
        }
        try {
          if (env.windowOpen) {
            env.windowOpen(url);
          } else if (env.locationAssign) {
            env.locationAssign(url);
          } else {
            return err(platformUnsupported('Cannot open external links in this environment.'));
          }
          return ok(undefined);
        } catch {
          return err(platformUnsupported('Could not open external link.'));
        }
      },
    },

    installPrompt: {
      getState: async (): Promise<AppResult<PlatformInstallPromptState>> => {
        if (!env.getInstallPromptAvailable && !env.subscribeBeforeInstallPrompt) {
          return ok({ kind: 'unsupported' });
        }
        if (env.getInstallPromptAvailable?.()) {
          return ok({ kind: 'available' });
        }
        if (installPromptHandler) {
          return ok({ kind: 'available' });
        }
        return ok({ kind: 'unsupported' });
      },
      prompt: async () => {
        if (!installPromptHandler?.prompt) {
          return err(platformUnsupported('Install prompt is not available.'));
        }
        try {
          await installPromptHandler.prompt();
          return ok(undefined);
        } catch {
          return err(platformUnsupported('Install prompt failed.'));
        }
      },
    },

    secureStorage: {
      get: async () => err(platformUnsupported('Secure storage is not available on web.')),
      set: async () => err(platformUnsupported('Secure storage is not available on web.')),
      delete: async () => err(platformUnsupported('Secure storage is not available on web.')),
    },

    diagnostics: {
      getSnapshot: async () => {
        const snapshot: PlatformDiagnosticsSnapshot = {};
        if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator.userAgent) {
          return ok({ ...snapshot, platform: globalThis.navigator.userAgent });
        }
        return ok(snapshot);
      },
    },

    localService: {
      getInfo: async () =>
        ok({
          running: false,
          host: null,
          port: null,
        }),
    },

    storage: {
      getItem: async (key: string) => {
        if (!env.localStorage) {
          return err(platformUnsupported('Browser storage is not available.'));
        }
        return ok(env.localStorage.getItem(key) ?? undefined);
      },
      setItem: async (key: string, value: string) => {
        if (!env.localStorage) {
          return err(platformUnsupported('Browser storage is not available.'));
        }
        env.localStorage.setItem(key, value);
        return ok(undefined);
      },
      deleteItem: async (key: string) => {
        if (!env.localStorage) {
          return err(platformUnsupported('Browser storage is not available.'));
        }
        env.localStorage.removeItem(key);
        return ok(undefined);
      },
      estimate: async (): Promise<AppResult<PlatformStorageEstimate>> => {
        if (!env.storageManager?.estimate) {
          return err(platformUnsupported('Storage estimate is not available.'));
        }
        const estimate = await env.storageManager.estimate();
        const persisted = env.storageManager.persisted
          ? await env.storageManager.persisted()
          : undefined;

        const quotaOpt = estimate.quota !== undefined ? { quota: estimate.quota } : {};
        const usageOpt = estimate.usage !== undefined ? { usage: estimate.usage } : {};
        const persistedOpt = persisted !== undefined ? { persisted } : {};

        return ok({ ...quotaOpt, ...usageOpt, ...persistedOpt });
      },
      persist: async () => {
        if (!env.storageManager?.persist) {
          return err(platformUnsupported('Persistent storage is not available.'));
        }
        return ok(await env.storageManager.persist());
      },
    },

    blobStorage: {
      put: async (key: string, data: ArrayBuffer, mimeType: string) => {
        try {
          await putWebBlob(key, data, mimeType, env.indexedDB);
          return ok(undefined);
        } catch (error) {
          return err(
            isStorageFullFailure(error)
              ? platformStorageFull('This device is out of storage.', error)
              : platformIoFailed('Could not store blob.', error),
          );
        }
      },
      get: async (key: string) => {
        try {
          const record = await getWebBlob(key, env.indexedDB);
          return ok(record);
        } catch {
          return err(platformUnsupported('Could not read blob.'));
        }
      },
      delete: async (key: string) => {
        try {
          await deleteWebBlob(key, env.indexedDB);
          return ok(undefined);
        } catch {
          return err(platformUnsupported('Could not delete blob.'));
        }
      },
      listKeys: async () => {
        try {
          return ok(await listWebBlobKeys(env.indexedDB));
        } catch {
          return err(platformUnsupported('Could not list blobs.'));
        }
      },
      createObjectUrl: async (data: ArrayBuffer, mimeType: string) => {
        if (!env.createObjectUrl) {
          return err(platformUnsupported('Object URLs are not available in this environment.'));
        }
        try {
          const blob = new Blob([data], { type: mimeType });
          return ok(env.createObjectUrl(blob));
        } catch {
          return err(platformUnsupported('Could not create object URL.'));
        }
      },
      revokeObjectUrl: async (url: string) => {
        if (!env.revokeObjectUrl) {
          return err(platformUnsupported('Object URLs are not available in this environment.'));
        }
        try {
          env.revokeObjectUrl(url);
          return ok(undefined);
        } catch {
          return err(platformUnsupported('Could not revoke object URL.'));
        }
      },
    },

    network: {
      fetchBytes: async (url: string, options) => {
        const providerId = options?.providerId;
        if (providerId !== undefined && !isProviderHostAllowed(providerId, url)) {
          reportRefusal({
            kind: 'image',
            providerId,
            host: providerHostOf(url) ?? '(invalid)',
            reason: 'undeclared-host',
          });
          return err(platformInvalidUrl('Provider may not reach this host.'));
        }

        const gateway = providerId === undefined ? undefined : gatewayConfigFor(providerId);
        if (
          gateway?.config.preferGateway === true ||
          (providerId !== undefined && requiresGateway(providerId))
        ) {
          if (!gateway)
            return err(platformGatewayRefused('This source requires a configured gateway.'));
          // Gateway-first is authoritative: a refusal or outage never falls
          // through to a direct browser fetch that would evade owner policy.
          const access = await gatewayAccess(gateway);
          if (access === undefined) {
            return err(
              platformGatewayRefused('Sign in to load this source.', {
                gatewayError: 'signed_out',
              }),
            );
          }
          return fetchBytesThroughGateway(url, access, options?.operation);
        }

        let refused: { readonly url: string | undefined } | undefined;
        const result = await fetchNetworkBytes(url, {
          ...(env.fetch !== undefined ? { fetchImpl: env.fetch } : {}),
          ...(providerId === undefined
            ? {}
            : { isUrlAllowed: (target: string) => isProviderHostAllowed(providerId, target) }),
          ...(options?.referer !== undefined ? { referrer: options.referer } : {}),
          onRefused: (target) => {
            refused = { url: target };
          },
        });
        if (refused !== undefined) {
          reportRefusal({
            kind: 'image',
            providerId: providerId ?? '',
            host: refusedHost(refused.url),
            reason: 'redirected-host',
          });
          // An opaque redirect cannot be checked in the page; the gateway sees
          // and validates it. A gateway refusal stays typed, never direct.
          if (refused.url === undefined && gateway !== undefined) {
            const access = await gatewayAccess(gateway);
            if (access !== undefined) {
              return fetchBytesThroughGateway(url, access, options?.operation);
            }
          }
          return err(platformInvalidUrl('Provider may not reach this host.'));
        }
        if (result === undefined && gateway !== undefined) {
          const access = await gatewayAccess(gateway);
          if (access !== undefined) {
            return fetchBytesThroughGateway(url, access, options?.operation);
          }
        }
        return ok(result);
      },
    },

    networkProbe: {
      probe: async ({ target }) => {
        if (env.isOnline?.() === false) {
          return ok<ConnectionProbeResult>({ outcome: 'offline', cause: 'offline' });
        }
        const neutral = target === 'neutral';
        const host = neutral
          ? NEUTRAL_PROBE_HOST
          : firstConcreteHost(providerDomainsByProvider.get(normalizeProviderId(target)));
        if (host === undefined) {
          return err(platformInvalidUrl('Only a registered provider can be probed.'));
        }
        const url = `https://${host}/`;
        if (!neutral && !isProviderHostAllowed(target, url)) {
          return err(platformInvalidUrl('Provider may not reach this host.'));
        }
        const fetchImpl = env.fetch ?? globalThis.fetch;
        if (typeof fetchImpl !== 'function') {
          return err(platformUnsupported('Connection checks are not available here.'));
        }
        // `no-cors` yields an opaque response, so a 403 or 429 is indistinguishable
        // from a 200: web can only tell "the host answered" from "it did not".
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
        const startedAt = Date.now();
        return fetchImpl(url, {
          method: 'GET',
          mode: 'no-cors',
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        })
          .then(
            () =>
              ok<ConnectionProbeResult>({
                outcome: 'reachable',
                latencyMs: Date.now() - startedAt,
              }),
            () =>
              ok<ConnectionProbeResult>(
                controller.signal.aborted
                  ? { outcome: 'unreachable', cause: 'timeout' }
                  : { outcome: 'unreachable', cause: 'unknown' },
              ),
          )
          .finally(() => clearTimeout(timer));
      },
    },

    providerNetwork: {
      // The browser has no main process. A provider whose registration names a
      // reviewed gateway identity goes through the gateway only (owner policy,
      // kill switches and quotas apply; a refusal never falls back to direct).
      // Other providers keep the page fetch under the manifest domain table.
      replaceProviders: async (providers: readonly ProviderNetworkRegistration[]) => {
        replaceProviderDomains(providers);
        return ok(undefined);
      },
      revokeProvider: async (providerId: string) => {
        const normalized = normalizeProviderId(providerId);
        providerDomainsByProvider.delete(normalized);
        gatewayByProvider.delete(normalized);
        return ok(undefined);
      },
      nextRevision: async () => ok(Date.now()),
      isAllowedHost: (providerId, url) => isProviderHostAllowed(providerId, url),
      request: async (input) => {
        // Web permits GET and gateway-reviewed POST (with an explicit operation);
        // HEAD/PUT/DELETE/PATCH, bodies on GET, and direct browser POST are always refused.
        const method = input.method ?? 'GET';
        if (
          (method !== 'GET' && method !== 'POST') ||
          (method === 'GET' && input.body !== undefined)
        ) {
          return err(
            platformGatewayRefused('This source only supports GET or reviewed POST on web.', {
              status: 405,
              gatewayError: 'method_not_allowed',
            }),
          );
        }
        if (!isProviderHostAllowed(input.providerId, input.url)) {
          reportRefusal({
            kind: 'api',
            providerId: input.providerId,
            host: providerHostOf(input.url) ?? '(invalid)',
            reason: 'undeclared-host',
          });
          return err(platformInvalidUrl('Provider may not reach this host.'));
        }
        const gateway = gatewayConfigFor(input.providerId);
        if (method === 'POST') {
          if (
            gateway === undefined ||
            input.operation === undefined ||
            input.operation.length === 0
          ) {
            return err(
              platformGatewayRefused('Reviewed POST operations require the web gateway.', {
                status: 405,
                gatewayError: 'method_not_allowed',
              }),
            );
          }
          const access = await gatewayAccess(gateway);
          if (access === undefined) {
            return err(
              platformGatewayRefused('Sign in to use this source.', {
                gatewayError: 'signed_out',
              }),
            );
          }
          return gatewayPacer.run(
            input.url,
            () => providerRequestThroughGateway(input, access),
            input.signal,
          );
        }
        if (requiresGateway(input.providerId) || gateway?.config.preferGateway === true) {
          if (!gateway)
            return err(platformGatewayRefused('This source requires a configured gateway.'));
          // MangaDex's edge refuses non-localhost browser origins, so the direct
          // JSON attempt can never succeed on web; skip it to halve upstream API
          // hits. A signed-out session or gateway refusal remains terminal and
          // never falls back to direct.
          const access = await gatewayAccess(gateway);
          if (access === undefined) {
            return err(
              platformGatewayRefused('Sign in to use this source.', {
                gatewayError: 'signed_out',
              }),
            );
          }
          return gatewayPacer.run(
            input.url,
            () => providerRequestThroughGateway(input, access),
            input.signal,
          );
        }

        if (isSignalAborted(input.signal)) {
          return err(platformCancelled('The provider request was cancelled.'));
        }
        const fetchImpl =
          env.fetch ??
          ((left: RequestInfo | URL, right?: RequestInit) => globalThis.fetch(left, right));
        const controller = new AbortController();
        const onCallerAbort = () => controller.abort();
        input.signal?.addEventListener('abort', onCallerAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 30_000);
        // Redirects are followed here, one hop at a time, so an undeclared
        // host is refused before it is ever contacted.
        const direct = await fetchWithCheckedRedirects(
          fetchImpl,
          input.url,
          {
            method: input.method ?? 'GET',
            ...(input.headers !== undefined ? { headers: input.headers } : {}),
            ...(input.body !== undefined ? { body: input.body } : {}),
            signal: controller.signal,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
          },
          (target) => isProviderHostAllowed(input.providerId, target),
        ).then(
          (outcome): { readonly ok: true; readonly outcome: CheckedRedirectOutcome } => ({
            ok: true,
            outcome,
          }),
          (error: unknown): { readonly ok: false; readonly error: unknown } => ({
            ok: false,
            error,
          }),
        );
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', onCallerAbort);
        if (!direct.ok) {
          if (isSignalAborted(input.signal)) {
            return err(platformCancelled('The provider request was cancelled.'));
          }
          // A CORS or network failure may retry through the gateway once, and
          // only with a session. A gateway refusal is returned typed; there is
          // never a second direct attempt after the gateway answered.
          const access = controller.signal.aborted ? undefined : await gatewayAccess(gateway);
          if (access !== undefined) return providerRequestThroughGateway(input, access);
          return err(platformIoFailed('Provider request failed.', direct.error));
        }
        const outcome = direct.outcome;
        if (outcome.kind === 'refused') {
          reportRefusal({
            kind: 'api',
            providerId: input.providerId,
            host: refusedHost(outcome.url),
            reason: 'redirected-host',
          });
          // An opaque redirect is the browser hiding a CORS redirect; the
          // gateway can see and validate it. A refusal is never retried direct.
          const access =
            outcome.url === undefined && gateway !== undefined
              ? await gatewayAccess(gateway)
              : undefined;
          if (access !== undefined) return providerRequestThroughGateway(input, access);
          return err(platformInvalidUrl('Provider may not reach this host.'));
        }
        const { response } = outcome;
        // A completed 403 is a real HTTP reply, not a CORS throw: MangaDex's edge
        // refuses non-localhost browser origins this way. An approved provider
        // with a session token may still reach the host through the gateway, so
        // retry once there and surface its result. A 401 is deliberately not
        // retried: every provider API here is unauthenticated.
        const access =
          gateway !== undefined && response.status === 403
            ? await gatewayAccess(gateway)
            : undefined;
        if (access !== undefined) {
          if (response.body !== null) await response.body.cancel().catch(() => undefined);
          return providerRequestThroughGateway(input, access);
        }
        const bodyText = await response.text();
        const headers: Record<string, string> = {};
        response.headers.forEach((value, name) => {
          headers[name.toLowerCase()] = value;
        });
        return ok({
          status: response.status,
          headers,
          bodyText,
          finalUrl: outcome.url,
        });
      },
    },
  };
}
