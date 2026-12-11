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
import {
  isStorageFullFailure,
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
/** Providers the owner approved to run on the web; only these may use the gateway. */
const approvedForWebProviders = new Set<string>();

/** A gateway request's config with the session token it sends. */
interface GatewayAccess {
  readonly config: WebGatewayConfig;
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
  config: WebGatewayConfig,
  input: { readonly targetUrl: string; readonly accessToken: string; readonly init?: RequestInit },
  fetchImpl: typeof fetch,
): Promise<GatewayAttempt> {
  const send = (accessToken: string) =>
    fetchThroughGateway(config, {
      targetUrl: input.targetUrl,
      accessToken,
      fetchImpl,
      ...(input.init === undefined ? {} : { init: input.init }),
    });
  const first = await send(input.accessToken);
  if (first.status !== 401) return { kind: 'response', response: first };
  if (first.body !== null) await first.body.cancel().catch(() => undefined);
  const source = config.getAccessToken as GatewayTokenSource;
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

function replaceProviderDomains(providers: readonly ProviderNetworkRegistration[]): void {
  const next = new Map<string, readonly string[]>();
  const approved = new Set<string>();
  for (const registration of providers) {
    const providerId = normalizeProviderId(registration.providerId);
    next.set(providerId, normalizeProviderDomains(registration.domains));
    if (registration.approvedForWeb === true) approved.add(providerId);
  }
  providerDomainsByProvider.clear();
  for (const [providerId, domains] of next) {
    providerDomainsByProvider.set(providerId, domains);
  }
  approvedForWebProviders.clear();
  for (const providerId of approved) approvedForWebProviders.add(providerId);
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
  const gatewayConfigFor = (providerId: string): WebGatewayConfig | undefined => {
    const config = env.gateway;
    if (config === undefined || config.url.trim().length === 0) return undefined;
    if (!approvedForWebProviders.has(normalizeProviderId(providerId))) return undefined;
    return config;
  };

  /**
   * The gateway with the session token, or undefined when the user is signed out or
   * the token source fails. The gateway re-checks approval, config and auth
   * server-side; this only avoids a doomed request.
   */
  const gatewayAccess = async (
    config: WebGatewayConfig | undefined,
  ): Promise<GatewayAccess | undefined> => {
    if (config === undefined) return undefined;
    const accessToken = await Promise.resolve()
      .then(() => config.getAccessToken())
      .catch(() => undefined);
    if (accessToken === undefined || accessToken.length === 0) return undefined;
    return { config, accessToken };
  };

  const sharedFetch =
    env.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));

  function providerRequestThroughGateway(
    input: PlatformProviderRequest,
    access: GatewayAccess,
  ): Promise<AppResult<PlatformProviderResponse>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 30_000);
    return gatewayAttempt(
      access.config,
      {
        targetUrl: input.url,
        accessToken: access.accessToken,
        init: { signal: controller.signal },
      },
      sharedFetch,
    )
      .then(async (attempt): Promise<AppResult<PlatformProviderResponse>> => {
        if (attempt.kind === 'expired') return err(gatewaySessionExpired());
        const response = attempt.response;
        const bodyText = await response.text();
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
      .catch((error: unknown) =>
        err(platformIoFailed('Provider request failed through the gateway.', error)),
      )
      .finally(() => clearTimeout(timer));
  }

  function fetchBytesThroughGateway(
    url: string,
    access: GatewayAccess,
  ): Promise<PlatformNetworkFetchResult | undefined> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NETWORK_FETCH_TIMEOUT_MS);
    return gatewayAttempt(
      access.config,
      { targetUrl: url, accessToken: access.accessToken, init: { signal: controller.signal } },
      sharedFetch,
    )
      .then(async (attempt): Promise<PlatformNetworkFetchResult | undefined> => {
        // An image request has no error surface: an expired session means "no bytes",
        // and the cover stays on whatever the direct path produced.
        if (attempt.kind === 'expired') return undefined;
        const response = attempt.response;
        if (!response.ok) return undefined;
        const data = await response.arrayBuffer();
        if (data.byteLength === 0) return undefined;
        return {
          data,
          mimeType: response.headers.get('content-type') ?? 'application/octet-stream',
        };
      })
      .catch(() => undefined)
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
        if (gateway?.preferGateway === true) {
          const access = await gatewayAccess(gateway);
          const viaGateway =
            access === undefined ? undefined : await fetchBytesThroughGateway(url, access);
          if (viaGateway !== undefined) return ok(viaGateway);
        }

        let refused: { readonly url: string | undefined } | undefined;
        const result = await fetchNetworkBytes(url, {
          ...(env.fetch !== undefined ? { fetchImpl: env.fetch } : {}),
          ...(providerId === undefined
            ? {}
            : { isUrlAllowed: (target: string) => isProviderHostAllowed(providerId, target) }),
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
          // A redirect the browser hides cannot be checked, but the gateway sees
          // and validates it: an approved recipe may still load through there.
          const access = refused.url === undefined ? await gatewayAccess(gateway) : undefined;
          if (access !== undefined) return ok(await fetchBytesThroughGateway(url, access));
          return err(platformInvalidUrl('Provider may not reach this host.'));
        }
        if (result === undefined) {
          // A CORS or network failure looks the same as "no bytes"; only an
          // approved recipe with a session token may fall back to the gateway.
          const access = await gatewayAccess(gateway);
          if (access !== undefined) return ok(await fetchBytesThroughGateway(url, access));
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
      // The browser has no main process: the page's own fetch is the transport,
      // but the manifest domain table still gates every provider request. An
      // owner-approved recipe with a session token may retry through the gateway
      // when the direct CORS request cannot work (spec W4).
      replaceProviders: async (providers: readonly ProviderNetworkRegistration[]) => {
        replaceProviderDomains(providers);
        return ok(undefined);
      },
      revokeProvider: async (providerId: string) => {
        providerDomainsByProvider.delete(normalizeProviderId(providerId));
        approvedForWebProviders.delete(normalizeProviderId(providerId));
        return ok(undefined);
      },
      nextRevision: async () => ok(Date.now()),
      isAllowedHost: (providerId, url) => isProviderHostAllowed(providerId, url),
      request: async (input) => {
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
        if (gateway?.preferGateway === true) {
          const access = await gatewayAccess(gateway);
          const viaGateway =
            access === undefined ? undefined : await providerRequestThroughGateway(input, access);
          if (viaGateway?.ok === true) return viaGateway;
        }
        const fetchImpl =
          env.fetch ??
          ((left: RequestInfo | URL, right?: RequestInit) => globalThis.fetch(left, right));
        const controller = new AbortController();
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
        if (!direct.ok) {
          // A CORS or network failure rejects; only an approved recipe may retry
          // through the gateway, and only while the user holds a token. A direct
          // timeout is not retried: it already spent the caller's budget.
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
          // An opaque redirect (url undefined) is the browser hiding a CORS
          // redirect; the gateway can see and validate it.
          const access = outcome.url === undefined ? await gatewayAccess(gateway) : undefined;
          if (access !== undefined) return providerRequestThroughGateway(input, access);
          return err(platformInvalidUrl('Provider may not reach this host.'));
        }
        const { response } = outcome;
        // A completed 403 is a real HTTP reply, not a CORS throw: MangaDex's edge
        // refuses non-localhost browser origins this way. An approved provider
        // with a session token may still reach the host through the gateway, so
        // retry once there and surface its result. A 401 is deliberately not
        // retried: every provider API here is unauthenticated, so a 401 is not a
        // cross-origin refusal the gateway can cure. `preferGateway` already made
        // its one gateway attempt above; do not spend a second.
        const access =
          gateway !== undefined && gateway.preferGateway !== true && response.status === 403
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
