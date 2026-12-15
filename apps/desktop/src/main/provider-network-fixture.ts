import type { HopReply, NetworkTransportDeps } from './main-process-fetch.js';
import { nodeRequestHop } from './main-process-fetch.js';

/**
 * Test-only transport used by the unpackaged Electron E2E: it answers the recorded
 * MangaDex hosts from a local fixture server while the real allowlist, redirect, address,
 * size and deadline checks still run. Main enables it only in an unpackaged run, from its
 * own environment (`MANGAVERSE_E2E_PROVIDER_FIXTURE`) — never from renderer input and never
 * in a packaged production build — and every other host still uses the production hop.
 */
// `example.com` is the neutral connection-check control; answering it locally
// keeps the check E2E deterministic and offline.
const FIXTURE_HOSTS: ReadonlySet<string> = new Set([
  'api.mangadex.org',
  'uploads.mangadex.org',
  'example.com',
]);

function isFixtureHost(hostname: string): boolean {
  return FIXTURE_HOSTS.has(hostname) || hostname.endsWith('.mangadex.network');
}

async function fixtureHop(
  origin: URL,
  request: Parameters<typeof nodeRequestHop>[0],
): Promise<HopReply> {
  const target = new URL(`${request.url.pathname}${request.url.search}`, origin);
  // react-doctor-disable-next-line react-doctor/no-fetch-response-used-without-status-check -- ruling: provider-network-fixture-status: the fixture proxy deliberately returns the status and short body it got; the transport, not this test proxy, decides what a non-2xx means.
  const response = await fetch(target, {
    method: request.method ?? 'GET',
    headers: {
      ...(request.headers ?? {}),
      // The local server sees one origin, so name the host the probe meant.
      'x-fixture-host': request.url.hostname,
    },
    ...(request.body !== undefined ? { body: request.body } : {}),
    redirect: 'manual',
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  if (response.status >= 300 && response.status < 400) {
    const location = headers.location;
    if (location !== undefined) {
      return { kind: 'redirect', location, status: response.status, headers };
    }
  }
  const body = Buffer.from(await response.arrayBuffer());
  return {
    kind: 'response',
    status: response.status,
    headers,
    body,
    finalUrl: request.url.toString(),
  };
}

export function createFixtureTransport(
  fixtureOrigin: string,
  fallback: NetworkTransportDeps,
): NetworkTransportDeps {
  const origin = new URL(fixtureOrigin);
  return {
    resolveHostAddresses: async (hostname) =>
      isFixtureHost(hostname) ? ['93.184.216.34'] : fallback.resolveHostAddresses(hostname),
    ...(fallback.log !== undefined ? { log: fallback.log } : {}),
    requestHop: async (request) =>
      isFixtureHost(request.url.hostname)
        ? fixtureHop(origin, request)
        : (fallback.requestHop ?? nodeRequestHop)(request),
  };
}
