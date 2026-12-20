import {
  detectProviderClearanceChallenge,
  err,
  imageGateError,
  ok,
  type AppResult,
} from '@app/shared';
import type { IpcMain, IpcMainInvokeEvent, WebFrameMain } from 'electron';
import {
  isStorageFullFailure,
  PLATFORM_IPC,
  platformInvalidUrl,
  providerPartitionName,
  platformStorageFull,
  platformUnexpected,
  platformIpcRequestSchema,
  type PlatformIpcRequest,
  type PlatformProviderResponse,
} from '@app/platform';
import {
  fetchMainProcessBytes,
  fetchNetworkResponse,
  NetworkFetchError,
  REQUEST_TIMEOUT_MS,
  withRefusalLog,
  type NetworkTransportDeps,
} from './main-process-fetch.js';
import type { PageStore } from './page-store.js';
import { pageImageGate } from './page-store.js';
import type { ProviderAllowlist } from './provider-allowlist.js';
import { networkErrorToAppError, toIpcAppResult } from './platform-ipc.js';
import { probeNetworkTarget } from './network-probe.js';
import {
  createMemoryProviderSessionStore,
  setCookieHeaderOverLimit,
  type ProviderSessionStore,
} from './provider-session-store.js';
import { NOOP_PROVIDER_PARTITIONS, type ProviderPartitionManager } from './provider-partitions.js';
import { authorizePageReferer, authorizeProviderRequest } from './provider-transport-policy.js';
import type { ProviderClearanceSolver } from './provider-clearance-window.js';

export const PROVIDER_NETWORK_CHANNELS = [
  PLATFORM_IPC.PROVIDER_NETWORK_REPLACE,
  PLATFORM_IPC.PROVIDER_NETWORK_REVOKE,
  PLATFORM_IPC.PROVIDER_NETWORK_NEXT_REVISION,
  PLATFORM_IPC.PROVIDER_NETWORK_REQUEST,
  PLATFORM_IPC.PROVIDER_NETWORK_STORE,
  PLATFORM_IPC.PROVIDER_NETWORK_STORE_USER_INITIATED,
  PLATFORM_IPC.NETWORK_PROBE,
] as const;

/**
 * Most Set-Cookie headers one request chain (followed redirect hops plus the
 * final response) may offer before the chain is refused typed. Together with
 * the per-cookie size bounds and the slot's stored-cookie cap this keeps a
 * redirect loop from growing the jar or work without bound.
 */
const MAX_COOKIES_PER_CHAIN = 16;

/** Response headers a provider client may see; everything else stays in main. */
const PROVIDER_RESPONSE_HEADERS = new Set([
  'content-type',
  'content-length',
  'etag',
  'last-modified',
  'cache-control',
  'retry-after',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'x-ratelimit-retry-after',
]);

function filterProviderResponseHeaders(
  headers: Readonly<Record<string, string | string[]>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!PROVIDER_RESPONSE_HEADERS.has(name)) continue;
    out[name] = Array.isArray(value) ? (value[0] ?? '') : value;
  }
  return out;
}

type ProviderNetworkChannel = (typeof PROVIDER_NETWORK_CHANNELS)[number];

type ArgsOf<C extends ProviderNetworkChannel> = Extract<PlatformIpcRequest, { channel: C }>['args'];

export interface ProviderNetworkIpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle'>;
  readonly allowlist: ProviderAllowlist;
  readonly isTrustedFrame: (frame: WebFrameMain | null) => frame is WebFrameMain;
  readonly networkTransport: NetworkTransportDeps;
  readonly pageStore: PageStore;
  /** `net.isOnline()`, so a connection check on a known-offline device never dials out. */
  readonly isOnline: () => boolean;
  /** Host-only isolated cookie/token slots; defaults to a memory-only store. */
  readonly sessions?: ProviderSessionStore;
  /** Electron session partitions per install; defaults to a no-op manager. */
  readonly partitions?: ProviderPartitionManager;
  /** Truthful host-owned User-Agent for declared context headers. */
  readonly userAgent?: string;
  /** Main-owned clearance solver; absent means a detected challenge fails typed. */
  readonly clearanceSolver?: ProviderClearanceSolver;
}

/**
 * The renderer's only way to change main's provider allowlist. Each call is
 * validated against the shared schema and authorized by its sender frame, so a
 * frame that is not the app's own cannot widen a provider's reach. Disable and
 * uninstall revoke the provider directly; an empty registration denies every host.
 */
export function registerProviderNetworkIpc(deps: ProviderNetworkIpcDeps): void {
  const sessions = deps.sessions ?? createMemoryProviderSessionStore();
  const partitions = deps.partitions ?? NOOP_PROVIDER_PARTITIONS;
  const userAgent = deps.userAgent ?? 'MangaVerse/0.0.3';

  function handle<C extends ProviderNetworkChannel>(
    channel: C,
    handler: (args: ArgsOf<C>) => AppResult<unknown> | Promise<AppResult<unknown>>,
  ): void {
    deps.ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...rawArgs: unknown[]) => {
      if (!deps.isTrustedFrame(event.senderFrame)) {
        return toIpcAppResult(
          err(platformInvalidUrl('This frame may not change the provider network allowlist.')),
        );
      }
      const parsed = platformIpcRequestSchema.safeParse({ channel, args: rawArgs });
      if (!parsed.success) {
        return toIpcAppResult(err(platformInvalidUrl('IPC request payload is invalid.')));
      }
      return Promise.resolve()
        .then(() => handler(parsed.data.args as ArgsOf<C>))
        .then(toIpcAppResult, (e: unknown) =>
          toIpcAppResult(
            err(
              isStorageFullFailure(e)
                ? platformStorageFull('This device is out of storage.', e)
                : platformUnexpected('Provider network call failed.', e),
            ),
          ),
        );
    });
  }

  // Main is authoritative: the renderer sends its complete enabled-provider table
  // and main makes that the whole map, dropping ids the snapshot omits. A revision
  // orders overlapping syncs so an older, slower snapshot can never re-register a
  // provider that a newer one disabled. A revoke raises a fence that every later
  // snapshot must exceed, so a replace taken at the same revision as (or before)
  // a revoke cannot restore access.
  let lastRevision = -1;
  let revokedThrough = -1;
  handle(PLATFORM_IPC.PROVIDER_NETWORK_REPLACE, async ([snapshot]) => {
    // Equal is accepted only above the revoke fence: after a renderer reload the
    // revision clock may land on the same millisecond, but never above a revoke.
    if (snapshot.revision <= revokedThrough || snapshot.revision < lastRevision) {
      // Never report success for a snapshot main refused: the caller would think
      // the provider is enabled while main keeps it denied.
      return err(platformUnexpected('The provider network snapshot is stale; retry the sync.'));
    }
    const previous = deps.allowlist.entries();
    deps.allowlist.replaceAll(snapshot.providers);
    lastRevision = snapshot.revision;
    const current = deps.allowlist.entries();
    const currentById = new Map(current.map((entry) => [entry.providerId, entry]));
    const cleared: Promise<void>[] = [];
    for (const entry of previous) {
      const next = currentById.get(entry.providerId);
      if (next !== undefined && next.digest === entry.digest) continue;
      const oldPartition = providerPartitionName(entry.providerId, entry.digest);
      partitions.clear(oldPartition);
      cleared.push(sessions.clearPartition(oldPartition));
    }
    for (const entry of current) {
      partitions.ensure(providerPartitionName(entry.providerId, entry.digest));
    }
    await Promise.all(cleared);
    return ok(undefined);
  });

  // A revoke is never stale: removing access is always safe, so it applies even
  // when its revision is older. It also raises the fence to the newest revision
  // seen, so a snapshot taken at the same or an older revision — including one
  // still in flight when the revoke arrives — cannot restore access. Re-enabling
  // must use a strictly newer revision.
  handle(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, async ([request]) => {
    const previous = deps.allowlist.registrationFor(request.providerId);
    deps.allowlist.revoke(request.providerId);
    revokedThrough = Math.max(revokedThrough, lastRevision, request.revision);
    lastRevision = Math.max(lastRevision, revokedThrough);
    if (previous !== undefined) {
      const partition = providerPartitionName(previous.providerId, previous.digest);
      partitions.clear(partition);
      await sessions.clearPartition(partition);
    }
    return ok(undefined);
  });

  // Main assigns the revision so a renderer reload (or a backward clock) cannot
  // reuse a revision already fenced by a revoke.
  let revisionClock = Date.now();
  handle(PLATFORM_IPC.PROVIDER_NETWORK_NEXT_REVISION, () => {
    revisionClock = Math.max(revisionClock + 1, Date.now());
    return ok(revisionClock);
  });

  // A connection check names a target, never a URL: `'neutral'` or a provider
  // id main resolves through the same allowlist a provider request uses.
  handle(PLATFORM_IPC.NETWORK_PROBE, async ([request]) =>
    probeNetworkTarget(request.target, {
      allowlist: deps.allowlist,
      transport: deps.networkTransport,
      isOnline: deps.isOnline,
    }),
  );

  handle(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, async ([request]) => {
    const timeoutMs = Math.min(request.timeoutMs ?? REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS);
    return withRefusalLog(deps.networkTransport, async () => {
      const entry = deps.allowlist.registrationFor(request.providerId);
      if (entry === undefined) {
        throw new NetworkFetchError('network.blocked-url', 'Provider may not reach this host.', {
          url: request.url,
        });
      }
      // The provider id selects the allowlist, and the same check runs before
      // every redirect hop inside the transport.
      if (!deps.allowlist.allowsUrl(request.providerId, request.url)) {
        throw new NetworkFetchError('network.blocked-url', 'Provider may not reach this host.', {
          url: request.url,
        });
      }
      const partition = providerPartitionName(entry.providerId, entry.digest);
      if (entry.digest !== undefined) partitions.ensure(partition);
      const clearance = entry.clearance;
      // A previously solved clearance session supplies the captured browser UA.
      const clearanceUserAgent =
        clearance !== undefined ? await sessions.clearanceUserAgent(partition) : undefined;
      const authorized = authorizeProviderRequest(entry, request, {
        userAgent: clearanceUserAgent ?? userAgent,
      });
      if (!authorized.ok) {
        throw new NetworkFetchError('network.request-denied', authorized.error.message, {
          url: request.url,
        });
      }
      const headers: Record<string, string> = { ...authorized.value.headers };
      if (clearanceUserAgent !== undefined) headers['user-agent'] = clearanceUserAgent;
      const state = authorized.value.state;
      if (state !== undefined) {
        if (state.token !== undefined && state.token.header === 'cookie') {
          const token = await sessions.getToken(partition, state.token.slot);
          if (token !== undefined) headers['cookie'] = token;
        }
        if (state.token !== undefined && state.token.header === 'authorization') {
          const token = await sessions.getToken(partition, state.token.slot);
          if (token !== undefined) {
            headers['authorization'] = state.token.scheme === 'bearer' ? `Bearer ${token}` : token;
          }
        }
      }
      const captureCookies = state?.cookies !== undefined;
      const readCookies = captureCookies || clearance !== undefined;
      const fetchAttempt = async (deadline: number) => {
        let capturedCookieHeaders = 0;
        const cookieJar = readCookies
          ? {
              cookiesFor: (url: URL) => sessions.cookiesFor(partition, url),
              storeSetCookie: async (
                url: URL,
                setCookie: string | readonly string[] | undefined,
              ): Promise<void> => {
                // Clearance-only providers never capture arbitrary response cookies.
                if (!captureCookies || setCookie === undefined) return;
                const list = typeof setCookie === 'string' ? [setCookie] : [...setCookie];
                if (list.length === 0) return;
                if (
                  capturedCookieHeaders + list.length > MAX_COOKIES_PER_CHAIN ||
                  list.some(setCookieHeaderOverLimit)
                ) {
                  throw new NetworkFetchError(
                    'network.cookie-limit',
                    'Provider response exceeded the cookie capture limit.',
                    { url: url.toString() },
                  );
                }
                capturedCookieHeaders += list.length;
                await sessions.storeSetCookie(partition, url, list);
              },
            }
          : undefined;
        return fetchNetworkResponse(
          authorized.value.url.toString(),
          async (url) => deps.allowlist.allowsUrl(entry.providerId, url),
          deps.networkTransport,
          deadline,
          {
            method: authorized.value.method,
            headers: { ...headers },
            ...(authorized.value.body !== undefined ? { body: authorized.value.body } : {}),
            ...(cookieJar !== undefined ? { cookieJar } : {}),
          },
        );
      };
      const clearanceChallenge = (response: Awaited<ReturnType<typeof fetchNetworkResponse>>) => {
        if (clearance === undefined || response.status === 429) return false;
        const bodyText = `${new TextDecoder().decode(response.body)}\n${response.finalUrl}`;
        return detectProviderClearanceChallenge(clearance, {
          status: response.status,
          bodyText,
        });
      };
      let response = await fetchAttempt(Date.now() + timeoutMs);
      if (clearance !== undefined && clearanceChallenge(response)) {
        const solver = deps.clearanceSolver;
        if (solver === undefined) {
          throw new NetworkFetchError(
            'network.clearance-failed',
            'This source needs browser verification, but clearance is unavailable.',
            { url: authorized.value.url.toString() },
          );
        }
        const solved = await solver.solve({
          providerId: entry.providerId,
          url: authorized.value.url.toString(),
          domains: entry.domains,
          clearance,
        });
        if (!solved.ok) {
          throw new NetworkFetchError(
            'network.clearance-failed',
            'This source needs browser verification, but clearance could not be completed.',
            { url: authorized.value.url.toString() },
          );
        }
        await sessions.storeClearanceCookies(partition, solved.cookies, entry.domains);
        await sessions.setClearanceUserAgent(partition, solved.userAgent);
        headers['user-agent'] = solved.userAgent;
        // The retry gets a fresh bounded deadline; it is allowed once and never loops.
        response = await fetchAttempt(Date.now() + timeoutMs);
        if (clearanceChallenge(response)) {
          throw new NetworkFetchError(
            'network.clearance-failed',
            'This source needs browser verification, but clearance was not accepted.',
            { url: authorized.value.url.toString() },
          );
        }
      }
      return response;
    }).then(
      (response): AppResult<unknown> => {
        const value: PlatformProviderResponse = {
          status: response.status,
          headers: filterProviderResponseHeaders(response.headers),
          bodyText: new TextDecoder().decode(response.body),
          finalUrl: response.finalUrl,
        };
        return ok(value);
      },
      (e: unknown) => {
        const error = networkErrorToAppError(e);
        if (
          e instanceof NetworkFetchError &&
          e.code === 'network.dns-failed' &&
          e.url !== undefined
        ) {
          // A Cloudflare trial needs the host that failed (including after a redirect),
          // never the URL path, query, or provider-supplied error text.
          const dnsHostname = URL.parse(e.url)?.hostname.replace(/\.$/, '');
          if (dnsHostname !== undefined) {
            return err({ ...error, details: { ...error.details, dnsHostname } });
          }
        }
        return err(error);
      },
    );
  });

  handle(PLATFORM_IPC.PROVIDER_NETWORK_STORE, async ([request]) => {
    const deadline = Date.now() + REQUEST_TIMEOUT_MS;
    return withRefusalLog(deps.networkTransport, async () => {
      const entry = deps.allowlist.registrationFor(request.providerId);
      const referer = authorizePageReferer(entry, request.referer);
      if (!referer.ok) {
        throw new NetworkFetchError('network.request-denied', referer.error.message, {
          url: request.url,
        });
      }
      return fetchMainProcessBytes(
        request.url,
        async (url) => deps.allowlist.allowsUrl(request.providerId, url),
        deps.networkTransport,
        deadline,
        referer.value !== undefined ? { headers: { referer: referer.value } } : {},
      );
    }).then(
      (fetched) => storeFetched(fetched, request.key),
      (e: unknown) => err(networkErrorToAppError(e)),
    );
  });

  // Custom covers are user-supplied: there is no manifest to authorize the host.
  // The inverse rule applies instead: no hop, first or redirected, may land on a
  // host a registered provider declares, so this channel cannot reach provider
  // APIs outside that provider's own allowlisted path. The URL, every resolved
  // address and every redirect are still validated, and size/time limits hold.
  handle(PLATFORM_IPC.PROVIDER_NETWORK_STORE_USER_INITIATED, async ([request]) => {
    const deadline = Date.now() + REQUEST_TIMEOUT_MS;
    return withRefusalLog(deps.networkTransport, async () => {
      if (deps.allowlist.claimedByAnyProvider(request.url)) {
        throw new NetworkFetchError(
          'network.blocked-url',
          'A custom cover may not come from a provider host.',
          { url: request.url },
        );
      }
      return fetchMainProcessBytes(
        request.url,
        async (url) => !deps.allowlist.claimedByAnyProvider(url),
        deps.networkTransport,
        deadline,
      );
    }).then(
      (fetched) => storeFetched(fetched, request.key),
      (e: unknown) => err(networkErrorToAppError(e)),
    );
  });

  async function storeFetched(
    fetched: { readonly data: ArrayBuffer; readonly mimeType: string },
    key: string,
  ): Promise<AppResult<unknown>> {
    const bytes = new Uint8Array(fetched.data);
    // Gate on the actual bytes before anything reaches the page store or a
    // decoder: a lying Content-Type or unsupported JXL/AVIF is refused typed.
    const gate = pageImageGate(fetched.mimeType, bytes);
    if (!gate.ok) return err(imageGateError(gate.failure));
    // Main writes the page; the renderer only learns the URL and size.
    const url = await deps.pageStore.put(key, bytes, gate.mimeType);
    return ok({
      url,
      mimeType: gate.mimeType,
      byteSize: bytes.byteLength,
    });
  }
}
